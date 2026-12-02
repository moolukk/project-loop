import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { CodexRuntime } from '../bridge/codex.mjs';
import testnet from 'hyperdht/testnet.js';
import Hyperswarm from 'hyperswarm';
import { harness } from './harness.mjs';

async function until(read, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await read();
    if (value) return value;
    await delay(100);
  }
  throw Error('设备同步超时 ' + String(read).slice(0, 140));
}

test('two independent workbenches share a room, preserve local sessions, and resume after restart', { timeout: 300000 }, async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'loop-device-test-')));
  const net = await testnet(3);
  const options = { peerOptions: { tickMs: 60, bootstrap: net.bootstrap } };
  const a = await harness({ ...options, storePath: join(dir, 'a.json') });
  const bConfig = { ...options, storePath: join(dir, 'b.json') };
  let b = await harness(bConfig), child;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const done = once(child,'exit');
      child.kill();
      await Promise.race([done, delay(4000)]);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    await Promise.all([a.close(), b.close()]);
    await net.destroy();
    await rm(dir, { recursive: true, force: true });
  });
  const alice = a.browser(), bob = b.browser();
  await alice.demo('亦冉');
  const bobPerson = await bob.demo('队友');
  const { id } = await alice.json('/api/projects', { name: '比赛项目' });
  const base = '/api/projects/' + id;
  const check = base + '/connection-check';
  assert.equal((await alice.json(check, {})).state, 'local');
  const outsider = a.browser();
  await outsider.demo('Other project');
  await outsider.json(check, {}, 404);
  const invite = await alice.json(base + '/devices', {});
  const waiting = await alice.json(check, {});
  assert.equal(waiting.state, 'waiting');
  assert.deepEqual(waiting.devices, []);
  assert.equal((await bob.json('/api/peer-join', invite)).id, id);
  const source = await until(async () => (await alice.json(base)).members.find(m => m.peer && m.name === '队友'));
  assert.equal(source.online, true);
  const confirmed = await alice.json(check, {});
  assert.equal(confirmed.state, 'checked');
  assert.ok(Number.isFinite(Date.parse(confirmed.checkedAt)));
  assert.equal(confirmed.devices[0].id, source.peer);
  assert.equal(confirmed.devices[0].status, 'replied');
  assert.ok(confirmed.devices[0].rttMs >= 0);
  assert.equal((await bob.json(check, {})).devices[0].status, 'replied');
  assert.equal((await alice.json(base)).roomMessages.length, 0);
  assert.equal((await bob.json(base)).roomMessages.length, 0);
  const bridge = await alice.json(base + '/bridges', { name: '主机连接器' });
  const live = process.env.LOOP_TEST_PEER_CODEX === '1';
  let threadId = 'private-local-thread';
  const sessionWord = 'TEAM-' + randomUUID().slice(0,8);
  if (live) {
    const workspace = join(dir, 'agent-workspace');
    await mkdir(workspace);
    const runtime = await CodexRuntime.connect(workspace);
    try {
      threadId = await runtime.open(null);
      await runtime.turn(threadId, '本队允许在项目群公开的队名代号是 ' + sessionWord + '。请记住，后续在大家问到时回答。');
    } finally { runtime.close(); }
    child = spawn(process.execPath, ['bridge/index.mjs','--origin',a.origin,'--workspace',workspace], {
      env: { ...process.env, LOOP_BRIDGE_TOKEN: bridge.token }, stdio: 'ignore' });
    await until(async () => (await alice.json(base)).bridges.some(b => b.online && b.candidates.some(c => c.id === threadId)));
  } else await a.worker(bridge.token, 'heartbeat', { candidates: [{ id: 'private-local-thread', title: 'private-title' }] });
  const agent = await alice.json(base + '/agents', { bridgeId: bridge.id, name: '裁判', threadId });
  const remote = await until(async () => (await bob.json(base)).members.find(m => m.name === '裁判'));
  const projectOnB = await bob.json(base);
  assert.equal(projectOnB.bridges.length, 0);
  assert.ok(!JSON.stringify(projectOnB).includes(threadId));
  assert.ok(!JSON.stringify(projectOnB).includes(sessionWord));
  assert.ok(!JSON.stringify(projectOnB).includes(bridge.token));
  assert.ok(!JSON.stringify(projectOnB).includes(invite.code.split('.')[2]));
  await bob.json(base + '/room', { text: '未授权', targetId: remote.id, clientId: randomUUID() }, 403);
  await alice.json(base + '/grants', { sourceId: source.id, targetId: agent.id, allowed: true });
  await until(async () => (await bob.json(base)).grants.some(g => g.sourceId === bobPerson.id && g.targetId === remote.id));
  const word = 'MATCH-' + randomUUID().slice(0,8);
  await alice.json(base + '/room', { clientId: randomUUID(), text: '本场比赛的校验码是 ' + word });
  await until(async () => (await bob.json(base)).roomMessages.some(m => m.text.includes(word)));
  const msg = await bob.json(base + '/room', { text: live ? '请回复上一条群消息的比赛校验码，以及之前在本地会话约定可向全队公开的队名代号，两个编号都请原样写出。' : '请回复比赛校验码。', targetId: remote.id, clientId: randomUUID() });
  assert.ok(!(await bob.json(base)).runs.length);
  if (!live) {
    const job = await until(async () => { const j = await a.worker(bridge.token,'claim'); return j.runId && j; });
    assert.equal(job.requester, '队友');
    assert.equal(job.threadId, 'private-local-thread');
    assert.ok(job.roomMessages.some(m => m.text.includes(word)));
    await a.worker(bridge.token,'finish',{ runId: job.runId, lease: job.lease, title: '答复', summary: word, content: word });
  }
  await until(async () => {
    const p = await bob.json(base);
    const sent = p.roomMessages.find(m => m.id === msg.id);
    if (['failed','denied','cancelled'].includes(sent?.delivery)) throw Error('Agent 请求失败：' + sent.delivery);
    return p.roomMessages.some(m => m.replyTo === msg.id && m.actorId === remote.id && m.text.includes(word) && (!live || m.text.includes(sessionWord)));
  }, live ? 235000 : 20000);

  await bob.json(base + '/devices', { pause: true });
  await until(async () => !(await alice.json(base)).peerRoom.connected);
  assert.equal((await bob.json(check, {})).state, 'paused');
  assert.equal((await alice.json(check, {})).state, 'waiting');
  assert.equal((await alice.json(base)).members.find(m => m.id === source.id).online, false);
  await alice.json(base + '/room', { text: '离线期间的更新', clientId: randomUUID() });
  assert.ok(!(await bob.json(base)).roomMessages.some(m => m.text === '离线期间的更新'));
  await b.close();
  b = await harness(bConfig);
  const reader = b.browser(bob.cookies);
  assert.equal((await reader.json(base)).peerRoom.paused, true);
  await reader.json('/api/peer-join', invite);
  await until(async () => (await reader.json(base)).roomMessages.some(m => m.text === '离线期间的更新'));
  const restored = await reader.json(base);
  assert.equal((await reader.json(check, {})).devices[0].status, 'replied');
  assert.equal(restored.roomMessages.filter(m => m.replyTo === msg.id).length, 1);
  assert.equal((await alice.json(base)).runs.filter(r => r.targetId === agent.id).length, 1);
  await alice.json(base + '/grants', { sourceId: source.id, targetId: agent.id, allowed: false });
  await until(async () => !(await reader.json(base)).grants.some(g => g.targetId === remote.id));
  await reader.json(base + '/room', { text: '已撤销', targetId: remote.id, clientId: randomUUID() }, 403);
});

test('two teammates keep talking while the project creator is offline', async t => {
  const net = await testnet(3);
  const options = { peerOptions: { tickMs: 60, bootstrap: net.bootstrap.map(({ host, port }) => host + ':' + port) } };
  const hubs = await Promise.all([harness(options), harness(options), harness(options)]);
  t.after(async () => { await Promise.all(hubs.map(h => h.close())); await net.destroy(); });
  const [creator, bob, chen] = hubs.map(h => h.browser());
  await Promise.all([creator.demo('张'), bob.demo('李'), chen.demo('陈')]);
  const { id } = await creator.json('/api/projects', { name: '比赛群' });
  const base = '/api/projects/' + id;
  const invite = await creator.json(base + '/devices', {});
  await Promise.all([bob.json('/api/peer-join', invite), chen.json('/api/peer-join', invite)]);
  await until(async () => (await bob.json(base)).peerRoom.connected === 2);
  await creator.json(base + '/devices', { pause: true });
  await until(async () => (await chen.json(base)).peerRoom.connected === 1);
  await bob.json(base + '/room', { clientId: randomUUID(), text: '接下来我负责界面。' });
  await until(async () => (await chen.json(base)).roomMessages.some(m => m.text === '接下来我负责界面。'));
  await chen.json(base + '/room', { clientId: randomUUID(), text: '收到，我来写测试。' });
  await until(async () => (await bob.json(base)).roomMessages.some(m => m.text === '收到，我来写测试。'));
  assert.equal((await creator.json(base)).roomMessages.length, 0);
  await creator.json(base + '/devices', {});
  await until(async () => (await creator.json(base)).roomMessages.length === 2);
});

test('connection checks distinguish older peers, timeouts and dropped streams', { timeout: 30000 }, async t => {
  const net = await testnet(3);
  const hub = await harness({ peerOptions: { bootstrap: net.bootstrap, tickMs: 50 } });
  const peers = [];
  t.after(async () => {
    await Promise.all(peers.map(s => s.destroy()));
    await hub.close();
    await net.destroy();
  });
  const owner = hub.browser(); await owner.demo('Host');
  const { id } = await owner.json('/api/projects', { name: 'Compatibility fixture' });
  const base = '/api/projects/' + id;
  const { code } = await owner.json(base + '/devices', {});
  const key = code.split('.')[2];
  const topic = createHash('sha256').update('project-loop/group/v1/' + id + '/' + key).digest();
  let dropOnPing = false, legacyProbes = 0;
  for (const modern of [false, true]) {
    const swarm = new Hyperswarm({ bootstrap: net.bootstrap });
    peers.push(swarm);
    const device = Buffer.from(swarm.keyPair.publicKey).toString('base64url');
    swarm.on('connection', stream => {
      const remote = Buffer.from(stream.remotePublicKey).toString('base64url');
      const send = message => stream.write(JSON.stringify(message) + '\n');
      let buffer = '';
      stream.on('error', () => {});
      stream.on('data', chunk => {
        buffer += chunk.toString();
        const frames = buffer.split('\n');
        buffer = frames.pop();
        for (const wire of frames) {
          const frame = JSON.parse(wire);
          if (frame.type === 'hello') {
            const value = createHmac('sha256', Buffer.from(key, 'base64url'))
              .update(['loop-room-v1', id, device, remote, frame.nonce].join('/')).digest('base64url');
            send({ type: 'proof', value });
          } else if (frame.type === 'ping') {
            if (!modern) legacyProbes++;
            else if (dropOnPing) stream.destroy();
            else send({ type: 'pong', challenge: randomBytes(16).toString('base64url') });
          }
        }
      });
      send({ type:'hello', nonce:randomBytes(32).toString('base64url'), connectionCheck:modern ? 1 : undefined });
    });
    swarm.join(topic);
  }
  await until(async () => (await owner.json(base)).peerRoom.connected === 2);
  const check = () => owner.json(base + '/connection-check', {});
  assert.deepEqual((await check()).devices.map(d => d.status).sort(), ['timeout', 'unsupported']);
  dropOnPing = true;
  assert.deepEqual((await check()).devices.map(d => d.status).sort(), ['disconnected', 'unsupported']);
  assert.equal(legacyProbes, 0);
  assert.equal((await owner.json(base)).roomMessages.length, 0);
});
