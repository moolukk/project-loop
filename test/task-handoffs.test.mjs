import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {harness,projectFixture} from './harness.mjs';
import {localMessage,importMessage} from '../server/peer-room.mjs';
import {sharedWork} from '../server/shared-reports.mjs';
import {teamSnapshot} from '../server/team-work.mjs';

test('an offer preserves ownership, recipient can decline or take, explicit replanning retires pending offers',async t=>{
  const h=await harness();t.after(h.close);
  const {owner,teammate,outsider,person,teammatePerson,base,task}=await projectFixture(h);
  const {messageId}=await owner.json(base+'/share-task/'+task.id,{});
  const stored=()=>owner.json(base).then(p=>p.sharedWork[0]);
  const send=(client,body,status=200)=>client.json(base+'/handoffs',{requestId:randomUUID(),...body},status);
  const offer=(w,to)=>({kind:'offer',base:w.handoffBase,revision:w.handoffRevision,taskId:w.id,to,text:'The colors are reviewed.',next:'Check the other viewport.',sourceId:messageId});
  const answer=(w,kind)=>({kind,base:w.handoffBase,revision:w.handoffRevision,taskId:w.id,text:'My reply'});
  const plan=await owner.json(base+'/task-plan',{taskId:task.id,revision:messageId,assigneeId:person.id,due:'2027-01-09',requestId:randomUUID()});
  let w=await stored();await send(outsider,offer(w,teammatePerson.id),404);await send(owner,offer(w,person.id),400);
  await send(teammate,offer(w,person.id),403);
  await send(owner,offer(w,teammatePerson.id));w=await stored();
  const withdrawn=answer(w,'withdraw');await send(teammate,withdrawn,403);await send(owner,withdrawn);
  w=await stored();assert.equal(w.assigneeId,person.id);assert.equal(w.handoffs.at(-1).state,'withdrawn');
  assert.equal(w.pendingHandoff,null);
  const firstBody={...offer(w,teammatePerson.id),requestId:randomUUID()};
  const first=await send(owner,firstBody);assert.deepEqual(await send(owner,firstBody),first);
  await send(owner,{...firstBody,text:'Another version'},409);
  w=await stored();assert.equal(w.assigneeId,person.id);assert.equal(w.pendingHandoff.sourceId,messageId);
  await send(owner,answer(w,'take'),403);await send(owner,offer(w,teammatePerson.id),409);
  await send(teammate,answer(w,'pass'));await send(teammate,answer(w,'take'),409);
  w=await stored();assert.equal(w.assigneeId,person.id);assert.equal(w.pendingHandoff,null);
  await send(owner,offer(w,teammatePerson.id));w=await stored();
  await send(teammate,answer(w,'take'));w=await stored();
  assert.equal(w.assigneeId,teammatePerson.id);assert.equal(w.due,'2027-01-09');assert.deepEqual(w.handoffs.map(h=>h.state),['withdrawn','passed','taken']);
  const p=await owner.json(base);assert.equal(p.tasks.find(r=>r.id===w.id).assigneeId,teammatePerson.id);
  await send(teammate,offer(w,person.id));const prior=await stored();
  await owner.json(base+'/task-plan',{taskId:w.id,revision:plan.id,assigneeId:null,due:'',requestId:randomUUID()});
  w=await stored();assert.equal(w.assigneeId,null);assert.equal(w.pendingHandoff,null);assert.equal(w.handoffs.at(-1).state,'expired');
  await send(owner,answer(prior,'take'),409);
});

test('handoff chain and original discussion converge when a third machine sees other peers in reverse order',()=>{
  const devices=[0,1,2].map(()=>randomBytes(32).toString('base64url')), actors=devices.map(()=>randomUUID());
  const wire=(n,id)=>devices[n]+'.'+id,task=randomUUID(),share=randomUUID(),offer=randomUUID(),take=randomUUID(),second=randomUUID(),passed=randomUUID();
  const shareRef=wire(0,share),taskRef=wire(0,task), f=(kind,revision,more={})=>({kind,shareMessageId:shareRef,taskId:taskRef,base:shareRef,revision,...more});
  const items=[
    [0,{id:share,taskShare:{title:'Paint test',taskId:task}}],
    [0,{id:offer,taskHandoff:f('offer',shareRef,{to:wire(1,actors[1]),sourceId:shareRef,next:'Review daylight'})}],
    [1,{id:take,taskHandoff:f('take',wire(0,offer))}],
    [1,{id:second,taskHandoff:f('offer',wire(1,take),{to:wire(2,actors[2]),sourceId:wire(0,offer),next:'Review dusk'})}],
    [2,{id:passed,taskHandoff:f('pass',wire(1,second))}],
    [0,{id:randomUUID(),taskHandoff:f('withdraw',wire(0,offer))}],
  ].map(([n,m])=>[n,{...m,actorId:actors[n],at:'2026-12-07T06:00:00.000Z',text:'Original wording '+m.id}]);
  for(const order of [[0,1,2,3,4,5],[5,4,2,3,0,1],[2,4,0,3,5,1]]){
    const device=randomBytes(32).toString('base64url'),p={roomMessages:[],members:devices.map((k,i)=>({kind:'human',peer:k,id:wire(i,actors[i])}))};
    for(const j of order){const [n,m]=items[j];const data=localMessage(m,devices[n]);importMessage(p,device,devices[n],data);importMessage(p,device,devices[n],data);}
    const w=sharedWork(p)[0];assert.equal(w.assigneeId,wire(1,actors[1]));assert.deepEqual(w.handoffs.map(h=>h.state),['taken','passed']);assert.equal(w.handoffs[1].sourceId,wire(0,offer));
    assert.equal(teamSnapshot(p,wire(0,actors[0])).updates.filter(u=>u.kind==='offered').length,2);
  }
});

test('two scoped IDE profiles take ownership in sequence and return it to a human through their reporting MCP',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js'),{StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
  const {saveProfile,nativeReporter}=await import('../bridge/reporter-profile.mjs');
  const h=await harness();t.after(h.close);const dir=await mkdtemp(join(tmpdir(),'handoff-ide-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const {owner,teammate,person,teammatePerson,base,task}=await projectFixture(h);
  await owner.json(base+'/share-task/'+task.id,{});
  const agents=[];
  for(const provider of ['codex','antigravity']){
    const sessionId=randomUUID(),creator=provider==='codex'?owner:teammate;
    const bridge=await creator.json(base+'/bridges',{name:provider,provider});
    await h.worker(bridge.token,'heartbeat',{provider,candidates:[{id:sessionId,title:'Isolated session'}]});
    const agent=await creator.json(base+'/agents',{bridgeId:bridge.id,threadId:sessionId,name:provider});
    const url=base+'/reporters/'+agent.id;
    const old=await creator.json(url,{enabled:true,taskId:task.id});
    if(provider==='codex'){
      const w=(await owner.json(base)).sharedWork[0];
      await owner.json(base+'/handoffs',{kind:'offer',requestId:randomUUID(),taskId:task.id,base:w.handoffBase,revision:w.handoffRevision,to:agent.id,text:'Ready.',next:'Check local frame.'},400);
      await h.worker(old.token,'report/publish',{kind:'take_handoff',taskId:task.id,eventId:randomUUID(),text:'Ready'},403);
    }
    const grant=await creator.json(url,{enabled:true,taskId:task.id,allowHandoff:true});
    assert.equal((await creator.json(url)).allowHandoff,true);
    await saveProfile(provider,h.origin,grant.token,dir);
    const server=nativeReporter(provider,dir),mcp=new Client({name:'isolated-session',version:'1'});
    await mcp.connect(new StdioClientTransport({command:server.command,args:[...server.args,'--require-session-meta']}));t.after(()=>mcp.close());
    const sessionKey=provider==='codex'?'threadId':'antigravity.google/conversation_id';
    const call=async(name,args)=>{const r=await mcp.callTool({name,arguments:args,_meta:{[sessionKey]:sessionId}});assert.ok(!r.isError,r.content[0].text);return JSON.parse(r.content[0].text);};
    agents.push({id:agent.id,ctx:()=>call('project_context',{}),send:(kind,text,handoff,extra)=>call('report_progress',{kind,text,taskId:task.id,base:handoff.base,revision:handoff.revision,...extra})});
  }
  const work=()=>owner.json(base).then(p=>p.sharedWork[0]),w=await work();
  await owner.json(base+'/handoffs',{kind:'offer',requestId:randomUUID(),taskId:task.id,base:w.handoffBase,revision:w.handoffRevision,to:agents[0].id,text:'Frames are ready.',next:'Check the first viewport.',sourceId:w.shareMessageId});
  const a=agents[0],b=agents[1],toA=(await a.ctx()).handoff;
  assert.equal(toA.source,task.title);assert.equal((await b.ctx()).handoff,undefined);
  await a.send('take_handoff','I have the desktop view.',toA);
  assert.equal((await work()).assigneeId,a.id);
  const fromA=(await a.ctx()).handoff;assert.ok(fromA.recipients.some(m=>m.id===b.id));
  await a.send('offer_handoff','Desktop passed.',fromA,{to:b.id,next:'Review the phone.'});
  await b.send('take_handoff','Checking the phone.',(await b.ctx()).handoff);
  await b.send('offer_handoff','The phone layout is ready.',(await b.ctx()).handoff,{to:teammatePerson.id,next:'Approve the result.'});
  const final=await work();
  assert.equal(final.pendingHandoff.sourceId,w.shareMessageId);
  assert.ok(final.handoffs.every(row=>row.sourceId===w.shareMessageId));
  await teammate.json(base+'/handoffs',{kind:'take',requestId:randomUUID(),base:final.handoffBase,revision:final.handoffRevision,taskId:task.id,text:'I will review.'});
  assert.equal((await work()).assigneeId,teammatePerson.id);
  assert.deepEqual((await work()).handoffs.map(row=>[row.from,row.to]),[[person.id,a.id],[a.id,b.id],[b.id,teammatePerson.id]]);
});
