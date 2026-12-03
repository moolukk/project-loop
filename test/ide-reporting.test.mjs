import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import test from 'node:test';
import {saveProfile} from '../bridge/reporter-profile.mjs';
import {harness, projectFixture} from './harness.mjs';
import {openStore} from '../server/store.mjs';

async function pairSession(hub, owner, base, provider, sessionId) {
  const bridge = await owner.json(base + '/bridges', {name:'Local IDE', provider});
  await hub.worker(bridge.token, 'heartbeat', {provider, candidates:[{id:sessionId, title:'Local conversation'}]});
  const {id} = await owner.json(base + '/agents', {bridgeId:bridge.id, threadId:sessionId, name:provider});
  return {id, bridge};
}

test('the paired IDE can speak without a run, report a blocker, request human help, and submit for review', async t => {
  const state = openStore(), hub = await harness({}, state);
  t.after(() => hub.close());
  const {owner, teammate, outsider, teammatePerson, base, task, id} = await projectFixture(hub);
  const {id:agentId, bridge} = await pairSession(hub, owner, base, 'codex', randomUUID());
  const settings = base + '/reporters/' + agentId, share = base + '/share-task/' + task.id;
  const grant = () => owner.json(settings, {enabled:true,taskId:task.id});
  await owner.json(settings, {enabled:true,taskId:task.id}, 400);
  assert.deepEqual((await teammate.json(base)).sharedWork, []);
  await outsider.json(share, {}, 404);
  const shared = await owner.json(share, {});
  assert.deepEqual(await owner.json(share, {}), shared);
  await teammate.json(settings, {enabled:true,taskId:task.id}, 403);
  await owner.json(settings, undefined, 403, {'X-Forwarded-Host':'other'});
  await owner.json(settings, {enabled:true}, 403, {Origin:'https://other.test'});
  const {token} = await grant();
  assert.deepEqual(await owner.json(settings), {enabled:true,taskId:task.id});
  assert.ok(!JSON.stringify(state.read(s=>s)).includes(token));
  for (const extraHeaders of [{Origin:hub.origin}, {'X-Forwarded-Host':'proxy.local'}]) {
    const response = await hub.raw('/worker/report/context', {method:'POST', body:'{}',
      headers:{'Content-Type':'application/json', Authorization:'Bearer '+token, ...extraHeaders}});
    assert.equal(response.status,403);
  }
  const watch = () => hub.worker(token, 'report/context', {});
  const publish = (data, status = 200) => hub.worker(token, 'report/publish', data, status);
  assert.equal((await watch()).agent.id, agentId);
  assert.deepEqual((await watch()).tasks.map(task=>task.id), [task.id]);
  const outside = await owner.json('/api/projects', {name:'Other room'});
  const privateTask = await owner.json('/api/projects/'+outside.id+'/tasks',{title:'Other task',brief:'private'});
  const event = {eventId:randomUUID(), kind:'blocked', text:'Need the bracket seed.', mentionIds:[teammatePerson.id]};
  await publish({...event, taskId:privateTask.id}, 403);
  await publish({...event, actorId:teammatePerson.id}, 400);
  await publish({...event, mentionIds:[agentId]}, 400);
  await publish({...event, mentionIds:[randomUUID()]}, 400);
  await publish({...event, kind:'accepted'}, 400);
  const report = await publish(event);
  await publish({...event, text:'Different'}, 409);
  assert.deepEqual(await publish(event), report);
  let p = await teammate.json(base);
  assert.equal(p.runs.length,0);
  assert.equal(p.sharedWork[0].kind,'blocked');
  assert.equal(p.roomMessages.length,2);
  assert.deepEqual(p.sharedWork[0].reports[0].mentionIds,[teammatePerson.id]);
  assert.equal(p.roomMessages.at(-1).actorId,agentId);
  await publish({eventId:randomUUID(),kind:'progress',text:'Seed received, resuming.'});
  await publish({eventId:randomUUID(),kind:'ready',text:'The bracket is ready.'});
  p = await teammate.json(base);
  assert.equal(p.sharedWork[0].kind,'ready');
  assert.equal(p.sharedWork[0].accepted,false);
  assert.equal(p.tasks[0].status,'open');
  await owner.json(base+'/tasks/'+task.id,{status:'done'});
  assert.equal((await watch()).tasks[0].accepted,true);
  await publish({...event,eventId:randomUUID()},409);
  assert.deepEqual(await publish(event),report);
  await owner.json(base+'/tasks/'+task.id,{status:'open'});
  assert.equal((await watch()).tasks[0].kind,'open');
  assert.notEqual((await grant()).token, token);
  await hub.worker(token,'report/context',{},401);
  const {token:general} = await owner.json(settings,{enabled:true,taskId:null});
  const generalEvent = {eventId:randomUUID(),kind:'progress',text:'Environment ready.'};
  await hub.worker(general,'report/publish',{...generalEvent,kind:'blocked'},400);
  await hub.worker(general,'report/publish',{...generalEvent,taskId:task.id},403);
  await hub.worker(general,'report/publish',generalEvent);
  assert.equal((await teammate.json(base)).roomMessages.at(-1).report.taskId,null);
  await owner.json(settings,{enabled:false});
  await hub.worker(general,'report/publish',generalEvent,401);
  const last = await grant();
  await owner.json(base+'/bridges/'+bridge.id,{});
  await hub.worker(last.token,'report/context',{},401);
  await hub.worker(bridge.token,'report/context',{},401);
  assert.equal((await owner.json(base)).runs.length,0);
  assert.ok(!JSON.stringify((await teammate.json(base))).includes(last.sessionId));
  assert.equal(state.read(s=>s.projects[id].tasks[0].status),'open');
});

test('native shell reports require the bound provider conversation and expose only public context', async t => {
  const hub = await harness();
  t.after(() => hub.close());
  const {owner, teammate, teammatePerson, base} = await projectFixture(hub);
  const directory = await mkdtemp(join(tmpdir(),'loop-report-shell-'));
  t.after(() => rm(directory,{recursive:true, force:true}));
  const exec = promisify(execFile);
  const script = fileURLToPath(new URL('../scripts/report-from-ide.mjs',import.meta.url));
  const baseEnv = {...process.env};
  delete baseEnv.CODEX_THREAD_ID;
  delete baseEnv.ANTIGRAVITY_CONVERSATION_ID;
  for (const [provider,key,otherKey] of [
    ['codex','CODEX_THREAD_ID','ANTIGRAVITY_CONVERSATION_ID'],
    ['antigravity','ANTIGRAVITY_CONVERSATION_ID','CODEX_THREAD_ID'],
  ]) {
    const sessionId = randomUUID();
    const {id} = await pairSession(hub,owner,base,provider,sessionId);
    const {token} = await owner.json(base+'/reporters/'+id,{enabled:true,taskId:null});
    await saveProfile(provider,hub.origin,token,directory);
    const call = (env,args) => exec(process.execPath,[script,'--profile',provider,'--profiles-dir',directory,...args], {env:{...baseEnv,...env}});
    const post = ['--kind','progress','--text','Waiting for the shared fixture.','--mention',teammatePerson.id];
    for (const env of [{},{[key]:randomUUID()},{[otherKey]:sessionId}]) {
      await assert.rejects(call(env,['--context']),/does not belong/);
      await assert.rejects(call(env,post),/does not belong/);
    }
    assert.equal((await teammate.json(base)).roomMessages.filter(m=>m.actorId===id).length,0);
    const env = {[key]:sessionId};
    const {stdout} = await call(env,['--context']);
    const context = JSON.parse(stdout);
    assert.deepEqual(context.agent,{id,name:provider});
    assert.deepEqual(context.tasks,[]);
    assert.ok(context.teammates.some(person=>person.id===teammatePerson.id));
    for (const privateValue of [sessionId,token,directory,'Produce the project verification note']) assert.ok(!stdout.includes(privateValue));
    assert.ok(JSON.parse((await call(env,post)).stdout).delivered);
    const [message] = (await teammate.json(base)).roomMessages.filter(m=>m.actorId===id);
    assert.equal(message.text,'Waiting for the shared fixture.');
    assert.deepEqual(message.report.mentionIds,[teammatePerson.id]);
  }
});
