import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { harness, projectFixture } from './harness.mjs';
import { projectDecisions, teamSnapshot } from '../server/team-work.mjs';
import { importMessage, localMessage } from '../server/peer-room.mjs';

const key = () => randomUUID();
test('a team resolves one revision at a time, preserves disagreements, scopes unread state and agent proposals',async t => {
  const h = await harness(); t.after(h.close);
  const {owner,teammate,outsider,person,teammatePerson,base,task} = await projectFixture(h);
  const url = base+'/decisions', read = who => who.json(base);
  const propose = {kind:'propose', requestId:key(),title:'Demo mode',text:'Use recorded clips',scope:'Saturday',ownerId:teammatePerson.id,taskIds:[task.id]};
  await outsider.json(url,propose,404);
  await owner.json(url,propose,400);
  const shared = await owner.json(base+'/share-task/'+task.id,{});
  const draft = await owner.json(url,propose);
  assert.deepEqual(await owner.json(url,propose),draft);
  await owner.json(url,{...propose,text:'Different'},409);
  const respond = (who,kind,revision = draft.id,status = 200) => who.json(url,{kind,revision,decisionId:draft.id,requestId:key(),text:kind+' evidence'},status);
  await respond(owner,'confirm',draft.id,403);
  await respond(owner,'concern');
  const pending = (await read(teammate)).team.updates.filter(u=>u.unread).map(u=>u.id);
  const confirmed = await respond(teammate,'confirm');
  await respond(owner,'comment',draft.id,409);
  const reopened = await respond(teammate,'reopen',confirmed.id);
  await respond(teammate,'confirm',draft.id,409);
  await respond(teammate,'decline',reopened.id);
  const decision = (await read(owner)).team.decisions[0];
  assert.deepEqual([decision.state,decision.scope,decision.taskIds],['declined','Saturday',[task.id]]);
  assert.deepEqual(decision.history.map(e=>e.kind),['concern','confirm','reopen','decline']);
  await teammate.json(base+'/team-read',{ids:pending});
  assert.ok((await read(owner)).team.unread > 0);
  const update = {requestId:key(),kind:'blocked',taskId:task.id,cycleId:shared.messageId,text:'Need approval',mentionIds:[teammatePerson.id]};
  const sent = await owner.json(base+'/team-updates',update);
  assert.deepEqual(await owner.json(base+'/team-updates',update),sent);
  assert.equal((await read(teammate)).team.unread,1);
  await owner.json(base+'/team-updates',{...update,requestId:key(),cycleId:key()},409);
  const bridge = await owner.json(base+'/bridges',{name:'Meeting notes',provider:'codex'});
  const threadId = key();
  await h.worker(bridge.token,'heartbeat',{provider:'codex',candidates:[{id:threadId,title:'Planning'}]});
  const agent = await owner.json(base+'/agents',{bridgeId:bridge.id,threadId,name:'Planner'});
  const grant = await owner.json(base+'/reporters/'+agent.id,{enabled:true,taskId:task.id});
  const suggestion = {eventId:key(),kind:'proposal',text:'Compare both modes',ownerId:person.id,title:'Recording',scope:'Demo'};
  const receipt = await h.worker(grant.token,'report/publish',suggestion);
  assert.deepEqual(await h.worker(grant.token,'report/publish',suggestion),receipt);
  await h.worker(grant.token,'report/publish',{...suggestion,kind:'confirm'},400);
  await h.worker(grant.token,'report/publish',{...suggestion,eventId:key(),taskId:key()},403);
  assert.equal((await read(teammate)).team.decisions.find(d=>d.id===receipt.messageId).state,'open');
  assert.deepEqual((await h.worker(grant.token,'report/context',{})).decisions,[]);
  await owner.json(url,{kind:'confirm',revision:receipt.messageId,decisionId:receipt.messageId,requestId:key(),text:'Use recorded input.'});
  assert.deepEqual((await h.worker(grant.token,'report/context',{})).decisions,[{title:'Recording',scope:'Demo',outcome:'Use recorded input.'}]);
});

test('the publisher coordinates shared ownership and dates, and stale edits keep the newer plan',async t=>{
  const h = await harness(); t.after(h.close);
  const {owner,teammate,teammatePerson,base,task} = await projectFixture(h);
  const {messageId} = await owner.json(base+'/share-task/'+task.id,{});
  const plan = {taskId:task.id,revision:messageId,assigneeId:teammatePerson.id,due:'2026-12-05',requestId:key()};
  await teammate.json(base+'/task-plan',plan,403);
  await owner.json(base+'/task-plan',{...plan,due:'2026-02-30'},400);
  const created = await owner.json(base+'/task-plan',plan);
  assert.deepEqual(await owner.json(base+'/task-plan',plan),created);
  await owner.json(base+'/task-plan',{...plan,requestId:key()},409);
  await teammate.json(base+'/tasks/'+task.id,{claim:false},409);
  const view = await teammate.json(base);
  assert.equal(view.sharedWork[0].assigneeId,teammatePerson.id);
  assert.equal(view.sharedWork[0].due,'2026-12-05');
  await owner.json(base+'/task-plan',{...plan,revision:created.id,requestId:key(),assigneeId:null,due:''});
  assert.equal((await teammate.json(base)).sharedWork[0].assigneeId,null);
});

test('late proposal, reviewer feedback and owner changes converge regardless of inter-device arrival order',()=>{
  const devices = [0,1,2].map(()=>randomBytes(32).toString('base64url'));
  const ids = devices.map(key);
  const at = new Date().toISOString();
  const record = (n,text,decision) => ({id:key(),at,actorId:ids[n],text,decision});
  const proposal = record(0,'Use local data',{kind:'propose',title:'Inputs',scope:'Demo',ownerId:devices[1]+'.'+ids[1],taskIds:[],sourceId:null});
  const ref = devices[0]+'.'+proposal.id;
  const final = record(1,'Synthetic inputs',{kind:'confirm',revision:ref,decisionId:ref});
  const objection = record(2,'Need enough fixtures',{kind:'concern',revision:ref,decisionId:ref});
  const unauthorized = record(2,'Other final',{kind:'confirm',revision:ref,decisionId:ref});
  for (const order of [[[0,proposal],[1,final],[2,objection],[2,unauthorized]],[[2,objection],[2,unauthorized],[1,final],[0,proposal]]]) {
    const device = randomBytes(32).toString('base64url');
    const project = {members:devices.map((p,i)=>({id:p+'.'+ids[i],peer:p,kind:'human'})),roomMessages:[]};
    for (const [i,m] of order) {
      const wire = localMessage(m,devices[i]);
      importMessage(project,device,devices[i],wire); importMessage(project,device,devices[i],wire);
    }
    const d = projectDecisions(project).items[0];
    assert.equal(d.outcome,final.text); assert.equal(d.history.length,2);
    assert.equal(teamSnapshot(project,'self').updates.length,3);
  }
});
