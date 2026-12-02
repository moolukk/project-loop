import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { importRoster, localRoster } from '../server/peer-room.mjs';
import { openStore } from '../server/store.mjs';
import { harness, projectFixture } from './harness.mjs';
import { localCatalog } from './fixtures/managed-mcp.mjs';

async function until(read) {
  const end = Date.now() + 15_000;
  do {
    const value = await read();
    if (value) return value;
    await delay(100);
  } while (Date.now() < end);
  throw Error('Connector did not publish the expected result.');
}

test('a standalone third-party connector serves a teammate mention and invokes its assigned project MCP', async t => {
  const store = openStore(), hub = await harness({}, store);
  const marker = randomUUID(), calls = [];
  const service = localCatalog({responseText: marker, onCall: name => calls.push(name)});
  await once(service, 'listening');
  t.after(async () => { await hub.close(); await new Promise(resolve => service.close(resolve)); });
  const { owner, teammate, teammatePerson, base, id } = await projectFixture(hub);
  const pair = await owner.json(base + '/bridges', {provider: 'custom-echo', name: 'Example connector'});
  const child = spawn(process.execPath, [fileURLToPath(new URL('../examples/custom-echo.mjs', import.meta.url))],
    {env: {LOOP_ORIGIN: hub.origin}, stdio: ['pipe', 'ignore', 'ignore']});
  child.stdin.end(pair.token);
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit'); child.kill(); await exit;
    }
  });
  const info = await until(async () => (await owner.json(base)).bridges.find(b => b.id === pair.id && b.online));
  assert.deepEqual(info.capabilities, { createSession: false, attachExisting: true });
  await owner.json(base + '/agents', {bridgeId: pair.id, name: 'Echo'}, 400);
  const agent = await owner.json(base + '/agents', {bridgeId: pair.id, name: 'Echo', threadId: info.candidates[0].id});
  const mention = (text, status = 200) => teammate.json(base + '/room', {text, targetId: agent.id, clientId: randomUUID()}, status);
  const response = async msg => until(async () => (await teammate.json(base)).roomMessages.find(m => m.replyTo === msg.id && m.actorId === agent.id));
  await mention('before permission', 403);
  await owner.json(base + '/grants', { sourceId: teammatePerson.id, targetId: agent.id, allowed: true });
  assert.equal((await response(await mention('hello'))).text, 'Echo · hello');
  await owner.json(base + '/tools', {name: 'Scores', endpoint: 'http://127.0.0.1:' + service.address().port + '/mcp',
    tools: ['get_score'], agentIds: [agent.id]});
  const {text: alias} = await response(await mention('/tools'));
  assert.match(alias, /^get_score_[a-f0-9]+$/);
  assert.equal((await response(await mention('/call ' + alias))).text, marker);
  assert.deepEqual(calls, ['get_score']);
  const receiver = { members: [], grants: [] };
  const roster = store.read(state => localRoster(state, state.projects[id], 'owner', 'peer'));
  importRoster(receiver, 'peer', 'owner', roster);
  assert.equal(receiver.members.find(m => m.kind === 'agent').provider, 'custom-echo');
  assert.ok(!JSON.stringify(roster).includes('echo-inbox'));
});

test('custom connectors have no implicit session or tool capabilities', async t => {
  const hub = await harness(); t.after(() => hub.close());
  const {owner, base} = await projectFixture(hub);
  for (const provider of ['other', 'custom-', 'custom-__proto__', 'custom-' + 'a'.repeat(60)]) {
    await owner.json(base + '/bridges', {provider, name:'Bad provider'}, 400);
  }
  const provider = 'custom-match';
  const pair = await owner.json(base + '/bridges', {provider, name:'Match'});
  const report = (payload, status = 200) => hub.worker(pair.token, 'heartbeat', {provider, candidates: [], ...payload}, status);
  const add = (threadId, status = 200) => owner.json(base + '/agents', {bridgeId: pair.id, name:'Match', threadId}, status);
  await report({provider: 'custom-other'}, 409);
  await report({capabilities: {createSession: 1}}, 400);
  await report({managedMcp: true});
  const plain = (await owner.json(base)).bridges.find(b => b.id === pair.id);
  assert.equal(plain.managedMcp, false);
  await add(null, 400); await add('missing', 400);
  await report({capabilities:{createSession:true}});
  const agent = await add(null);
  await add('existing', 400);
  await owner.json(base + '/room', {text:'start', targetId:agent.id, clientId:randomUUID()});
  const job = await hub.worker(pair.token, 'claim');
  assert.equal(job.threadId, null);
  const receipt = {runId:job.runId, lease:job.lease};
  await hub.worker(pair.token, 'bind', {...receipt, threadId:'new-local-session'});
  await hub.worker(pair.token, 'finish', {...receipt, summary:'ready'});
  await owner.json(base + '/room', {text:'continue', targetId:agent.id, clientId:randomUUID()});
  assert.equal((await hub.worker(pair.token, 'claim')).threadId, 'new-local-session');
});
