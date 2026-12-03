import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import testnet from 'hyperdht/testnet.js';
import { importMessage, localMessage } from '../server/peer-room.mjs';
import { sharedWork } from '../server/shared-reports.mjs';
import { openStore } from '../server/store.mjs';
import { harness } from './harness.mjs';

const deviceId = () => randomBytes(32).toString('base64url');
const message = (actorId, text, metadata) => ({ id: randomUUID(), at: new Date().toISOString(), actorId, text, ...metadata });
const publish = (actor, task) => message(actor, task.title, {taskShare: {taskId: task.id, title: task.title}});
const report = (actor, text, kind, taskId, shareMessageId, mentionIds, cycleId = shareMessageId) =>
  message(actor, text, {report: {kind, taskId, shareMessageId, mentionIds, cycleId}});
const stampReview = (who, accepted, taskId, shareMessageId) =>
  message(who, accepted ? 'Accepted' : 'Reopened', {taskReview:{taskId, shareMessageId, accepted}});

test('authenticated task origin, separate agent blockers, cross-peer ordering and human review cycles', () => {
  const team = [deviceId(), deviceId(), deviceId()];
  const owner = randomUUID(), codex = randomUUID(), gravity = randomUUID(), help = randomUUID();
  const people = [[0, owner, 'human'], [1, codex, 'agent'], [2, gravity, 'agent'], [2, help, 'human']];
  const workspaces = team.map((device, i) => ({
    members: people.map(([n, id, kind]) => n === i ? {id, kind} : {id: team[n]+'.'+id, peer:team[n], kind}),
    roomMessages: [], tasks: [{id:randomUUID(), title:'private', brief:'private draft'}],
  }));
  const task = {id:randomUUID(),title:'Check match protocol'};
  const share = publish(owner, task);
  function send(sender, m, dest) {
    if (sender === dest) workspaces[dest].roomMessages.push(m);
    else importMessage(workspaces[dest], team[dest], team[sender], localMessage(m, team[sender]));
  }
  const origin = team[0] + '.';
  const block = report(codex, 'Need fixture', 'blocked', origin+task.id, origin+share.id, [team[2]+'.'+help]);
  const other = report(gravity, 'Need reviewer', 'blocked', origin+task.id, origin+share.id, [help]);
  send(1, block, 2);
  assert.deepEqual(sharedWork(workspaces[2]), []);
  for (let i = 0; i < 3; i++) send(0, share, i);
  for (let i = 0; i < 3; i++) {
    send(1, block, i); send(2, other, i);
    const [summary] = sharedWork(workspaces[i]);
    assert.equal(summary.id, i === 0 ? task.id : origin+task.id);
    assert.equal(summary.kind, 'blocked'); assert.equal(summary.reports.length, 2);
    assert.equal(summary.reports.find(r => r.text === 'Need fixture').mentionIds[0], i === 2 ? help : team[2]+'.'+help);
    assert.ok(!JSON.stringify(summary).includes('private'));
  }
  const fixed = report(codex, 'Fixture available', 'ready', origin+task.id, origin+share.id, []);
  for (let i = 0; i < 3; i++) send(1, fixed, i);
  assert.ok(workspaces.every(p => sharedWork(p)[0].kind === 'blocked'));
  const close = stampReview(owner, true, task.id, share.id);
  const reopen = stampReview(owner, false, task.id, share.id);
  for (let i = 0; i < 3; i++) {
    send(0, close, i); assert.equal(sharedWork(workspaces[i])[0].accepted, true);
    send(0, reopen, i);
  }
  const stale = report(gravity, 'Offline prior-cycle block', 'blocked', origin+task.id, origin+share.id, [help]);
  for (let i = 0; i < 3; i++) {
    send(2, stale, i);
    const taskView = sharedWork(workspaces[i])[0];
    assert.equal(taskView.kind, 'open'); assert.equal(taskView.accepted, false); assert.equal(taskView.reports.length, 4);
  }
  const current = report(codex, 'Ready for another review', 'ready', origin+task.id, origin+share.id, [], origin+reopen.id);
  for (let i = 0; i < 3; i++) { send(1,current,i); assert.equal(sharedWork(workspaces[i])[0].kind, 'ready'); }

  const wrongShare = report(gravity, 'Unrelated', 'blocked', origin+task.id, origin+randomUUID(), [help]);
  send(2, wrongShare, 0);
  assert.equal(sharedWork(workspaces[0])[0].kind, 'ready');
  for (const fake of [publish(gravity,task), stampReview(help,true,origin+task.id,origin+share.id),
    report(help,'Fake report','blocked',origin+task.id,origin+share.id,[]),
    report(gravity,'Not a teammate','blocked',origin+task.id,origin+share.id,[team[1]+'.'+codex])]) {
    assert.throws(() => send(2, fake, 1));
  }
});

async function until(read) {
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    const value = read(); if (value) return value;
    await delay(60);
  }
  assert.fail('Timed out waiting for workbench synchronization');
}

test('three workbenches publish only the shared task, deliver an offline human mention on reconnect and deduplicate after restart', {timeout:60000}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'loop-progress-'));
  const net = await testnet(3);
  const options = {peerOptions:{bootstrap:net.bootstrap, tickMs:55}};
  const files = ['a','b','c'].map(name => join(dir,name+'.json'));
  const stores = files.map(openStore);
  const hubs = await Promise.all(stores.map(store => harness(options,store)));
  t.after(async () => {await Promise.all(hubs.map(h => h.close())); await net.destroy(); await rm(dir,{recursive:true,force:true});});
  const browsers = hubs.map(h => h.browser());
  const [owner, , helper] = await Promise.all(browsers.map((b,i) => b.demo(['Owner','Coder','Helper'][i])));
  const {id} = await browsers[0].json('/api/projects',{name:'Competition'});
  const base = '/api/projects/'+id;
  const code = await browsers[0].json(base+'/devices', {});
  await Promise.all(browsers.slice(1).map(b=>b.json('/api/peer-join',code)));
  const pair = await browsers[1].json(base+'/bridges',{name:'IDE'});
  await hubs[1].worker(pair.token,'heartbeat',{candidates:[{id:'test-session', title:'A private conversation'}]});
  const agent = await browsers[1].json(base+'/agents',{name:'Local IDE',bridgeId:pair.id,threadId:'test-session'});
  const get = i => stores[i].read(s=>s.projects[id]);
  const append = (i, m) => stores[i].write(s=>s.projects[id].roomMessages.push(m));
  const helperOnB = await until(()=>get(1).members.find(m=>m.peer && m.name === 'Helper'));
  await until(()=>get(0).members.some(m=>m.peer && m.name==='Local IDE') && get(2).members.some(m=>m.peer && m.name==='Local IDE'));
  const sourceTask = await browsers[0].json(base+'/tasks',{title:'Test scoreboard',brief:'private specifications',acceptance:'private criteria'});
  await browsers[0].json(base+'/tasks',{title:'Secret task',brief:'Draft'});
  const shared = publish(owner.id, sourceTask); append(0, shared);
  const viewB = await until(()=>sharedWork(get(1))[0]);
  await until(()=>sharedWork(get(2)).length === 1);
  await browsers[2].json(base+'/devices',{pause:true});
  const handle = report(agent.id,'I need a scoreboard sample','blocked',viewB.id,viewB.shareMessageId,[helperOnB.id]);
  append(1, handle);
  const viewA = await until(()=>sharedWork(get(0)).find(task=>task.kind==='blocked'));
  assert.equal(viewA.id, sourceTask.id);
  assert.equal(sharedWork(get(2))[0].kind,'open');
  await hubs[2].close();
  stores[2] = openStore(files[2]); hubs[2] = await harness(options, stores[2]);
  const back = hubs[2].browser(browsers[2].cookies);
  await back.json('/api/peer-join',code);
  const viewC = await until(()=>sharedWork(get(2)).find(task=>task.kind==='blocked'));
  assert.equal(viewC.reports.length, 1);
  assert.deepEqual(viewC.reports[0].mentionIds,[helper.id]);
  const state = JSON.stringify(get(2));
  for (const hidden of ['private specifications','private criteria','Secret task','A private conversation',pair.token]) assert.ok(!state.includes(hidden));
  await back.json(base+'/devices',{pause:true});
  await back.json('/api/peer-join',code);
  const followup = report(agent.id,'Sample received','progress',viewB.id,viewB.shareMessageId,[]);
  append(1,followup);
  const latest = await until(()=>sharedWork(get(2)).find(task=>task.kind==='progress'));
  assert.equal(latest.reports.length, 2);
});
