import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import testnet from 'hyperdht/testnet.js';
import { harness, projectFixture } from './harness.mjs';

async function until(read) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await delay(60);
  }
  assert.fail('Peer did not reconnect.');
}

test('room owners can replace an unreachable discovery service locally and retain their group on restart', { timeout: 40000 }, async t => {
  const network = await testnet(3);
  const first = network.bootstrap[0];
  const address = first.host + ':' + first.port;
  const silent = createSocket('udp4');
  silent.bind(0, '127.0.0.1');
  await once(silent, 'listening');
  const options = { peerOptions:{ bootstrap:['127.0.0.1:' + silent.address().port], tickMs:50 } };
  const a = await harness(options);
  const dir = await mkdtemp(join(tmpdir(), 'loop-discovery-room-'));
  const config = { ...options, storePath:join(dir, 'workbench.json') };
  let b = await harness(config);
  t.after(async () => {
    await Promise.all([a.close(), b.close()]);
    await network.destroy();
    silent.close();
    await rm(dir, { recursive:true, force:true });
  });
  const { owner, teammate, teammatePerson, outsider, base, id } = await projectFixture(a);
  const route = base + '/discovery';
  const visitor = b.browser();
  await visitor.demo('Remote owner');
  const bridge = await owner.json(base + '/bridges', { name:'Code' });
  await a.worker(bridge.token,'heartbeat');
  const agent = await owner.json(base + '/agents', { bridgeId:bridge.id, name:'Atlas' });
  await owner.json(base + '/grants', { sourceId:teammatePerson.id, targetId:agent.id, allowed:true });
  await owner.json(route, { address }, 409);
  const invite = await owner.json(base + '/devices', {});
  await visitor.json('/api/peer-join', invite);
  const original = JSON.parse(await readFile(config.storePath)).peerRooms[id];
  await owner.json(base + '/room', { text:'Stored during the outage', clientId:crypto.randomUUID() });
  await outsider.json(route, { address }, 404);
  await teammate.json(route, { address }, 403);
  await a.browser().json(route, { address }, 401);
  await owner.json(route, { address }, 403, { 'X-Forwarded-For':'203.0.113.1' });
  assert.equal((await owner.json(base, undefined, 200, { 'X-Forwarded-For':'203.0.113.1' })).peerRoom.discoveryAddress, undefined);
  assert.equal((await teammate.json(base)).peerRoom.discoveryAddress, undefined);
  assert.equal((await owner.json(base)).peerRoom.discoveryAddress, null);
  for (const bad of [{}, { address:'0.0.0.0:9' }, { address:'example.test:9' }, { address:'8.8.8.8:9' },
    { address:'10.0.0.1:65536' }, { address:'10.0.0.1:0' }, { address:'127.0.0.1:9,10.0.0.1:9' },
    { address:['127.0.0.1:49751'] }, { address, projectId:id }]) await owner.json(route, bad, 400);
  assert.equal((await owner.json(base + '/connection-check', {})).state,'waiting');
  await Promise.all([owner.json(route, { address }), visitor.json(route, { address })]);
  await until(async () => (await visitor.json(base)).roomMessages.some(m => m.text === 'Stored during the outage'));
  assert.equal((await visitor.json(base + '/connection-check', {})).devices[0].status, 'replied');
  assert.equal((await teammate.json(base)).peerRoom.discoveryAddress, undefined);
  assert.equal((await owner.json(base)).peerRoom.discoveryAddress, address);
  const data = await owner.json(base);
  assert.ok(data.grants.some(g => g.targetId === agent.id && g.sourceId === teammatePerson.id));
  const remoteMember = data.members.find(m => m.name === 'Remote owner');
  await b.close(); b = await harness(config);
  const reopened = b.browser(visitor.cookies);
  await until(async () => (await reopened.json(base)).peerRoom.connected === 1);
  assert.deepEqual((await reopened.json(base + '/devices', {})), invite);
  assert.equal((await owner.json(base)).members.find(m => m.name === 'Remote owner').id, remoteMember.id);
  const persisted = JSON.parse(await readFile(config.storePath)).peerRooms[id];
  assert.equal(persisted.seed, original.seed);
  assert.equal(persisted.key, original.key);
  assert.equal((await reopened.json(base)).peerRoom.discoveryAddress, address);
  await reopened.json(base + '/devices', { pause:true });
  await reopened.json(route, { address:null });
  const reset = await reopened.json(base);
  assert.deepEqual(reset.peerRoom, { paused:true, connected:0, discoveryAddress:null });
  assert.equal(reset.roomMessages.filter(m => m.text === 'Stored during the outage').length, 1);
  assert.equal((await owner.json(base)).peerRoom.discoveryAddress, address);
});
