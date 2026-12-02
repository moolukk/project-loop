import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { localCatalog } from './fixtures/managed-mcp.mjs';
import { localRoster } from '../server/peer-room.mjs';
import { openStore } from '../server/store.mjs';
import { harness, projectFixture } from './harness.mjs';

test('owner-only project tool selection is local, explicit, scoped and revocable with an offline endpoint', async t => {
  const store = openStore(), hub = await harness({}, store);
  t.after(() => hub.close());
  const endpointServer = localCatalog();
  await once(endpointServer, 'listening');
  t.after(() => {if (endpointServer.listening) endpointServer.close();});
  const endpoint = 'http://127.0.0.1:' + endpointServer.address().port + '/mcp';
  const {owner, teammate, outsider, base, id} = await projectFixture(hub);
  const url = base + '/tools';
  async function attach(browser, name, managedMcp) {
    const bridge = await browser.json(base + '/bridges', {name});
    await hub.worker(bridge.token, 'heartbeat', {provider: 'codex', candidates: [], managedMcp});
    return browser.json(base + '/agents', {name, bridgeId: bridge.id});
  }
  const mine = await attach(owner, 'Scorer', true);
  const old = await attach(owner, 'Old bridge', false);
  const theirs = await attach(teammate, 'Their scorer', true);
  const params = {name: 'Private score service', endpoint, tools: ['get_score'], agentIds: [mine.id]};

  await hub.browser().json(url, undefined, 401);
  await outsider.json(url + '/discover', {endpoint}, 404);
  for (const headers of [{'X-Forwarded-For': '127.0.0.1'}, {'X-Forwarded-Host': 'foreign.test'}, {Origin: 'https://foreign.test'}, {'Sec-Fetch-Site': 'cross-site'}])
    await owner.json(url, undefined, 403, headers);
  await owner.json(url + '/discover', {endpoint}, 403, {Origin: 'https://foreign.test'});
  for (const value of ['https://remote.example/mcp', endpoint + '?token=secret', endpoint + '#frag', 'http://me:pw@127.0.0.1/mcp'])
    await owner.json(url + '/discover', {endpoint: value}, 400);
  await owner.json(url, {...params, headers: {Authorization: 'secret'}}, 400);
  await owner.json(url + '/discover', {endpoint, command: 'untrusted'}, 400);
  const catalog = await owner.json(url + '/discover', {endpoint});
  assert.deepEqual(catalog.tools.filter(item => item.readOnly).map(item => item.name).sort(), ['get_score','other_score']);
  for (const tools of [[], ['unknown'], ['delete_score'], ['get_score', 'get_score'], ['invented']])
    await owner.json(url, {...params, tools}, 400);
  for (const agentIds of [[theirs.id], [old.id], [mine.id, mine.id]])
    await owner.json(url, {...params, agentIds}, 400);
  const {server} = await owner.json(url, params);
  assert.ok(!Object.hasOwn(server, 'agentVersions') && !Object.hasOwn(server, 'toolVersions'));
  await owner.json(url, params, 409);
  const list = await owner.json(url);
  assert.deepEqual(list.servers, [server]);
  assert.deepEqual(list.agents.map(a => [a.name,a.supported]), [['Scorer',true],['Old bridge',false]]);
  assert.deepEqual((await teammate.json(url)).servers, []);
  assert.deepEqual((await teammate.json(url)).agents.map(a => a.id), [theirs.id]);
  const editUrl = url + '/' + server.id;
  assert.deepEqual((await owner.json(editUrl, {revision: server.revision, name: server.name})).server, server);
  store.write(state => {
    const current = state.projectTools[id][0];
    state.projectTools[id].push({...current, id: 'other-grants', endpoint: endpoint + '/other',
      tools: Array.from({length: 127}, (_, index) => 'tool_' + index)});
  });
  const limit = await owner.json(editUrl, {revision: server.revision, tools: ['get_score','other_score']}, 400);
  assert.equal(limit.error, 'tools_agent_limit');
  store.write(state => { state.projectTools[id] = state.projectTools[id].filter(item => item.id !== 'other-grants'); });
  await teammate.json(editUrl, {revision: server.revision, remove: true}, 404);
  for (const info of [await owner.json(base), await teammate.json(base),
    store.read(state => localRoster(state, state.projects[id], 'fixture-local', 'fixture-peer'))]) {
    for (const secret of [endpoint, 'get_score', 'Private score service']) assert.ok(!JSON.stringify(info).includes(secret));
  }

  const copy = await teammate.json(url, {...params, agentIds: [theirs.id]});
  assert.notEqual(copy.server.id, server.id);
  const other = await owner.json('/api/projects', {name: 'Second room', description: ''});
  const otherUrl = '/api/projects/' + other.id + '/tools';
  await owner.json(otherUrl, params, 400);
  await owner.json(otherUrl + '/' + server.id, {revision: server.revision, remove: true}, 404);
  await new Promise(resolve => endpointServer.close(resolve));
  const disabled = await owner.json(editUrl, {revision: server.revision, agentIds: []});
  assert.deepEqual(disabled.server.agentIds, []);
  await owner.json(editUrl, {revision: server.revision, agentIds: [mine.id]}, 409);
  await owner.json(editUrl, {revision: disabled.server.revision, agentIds: [mine.id]}, 422);
  await owner.json(editUrl, {remove: true, revision: disabled.server.revision});
  assert.deepEqual((await owner.json(url)).servers, []);
  assert.deepEqual((await teammate.json(url)).servers, [copy.server]);
});

test('selective grant versions preserve unaffected tools and agents across edits, including legacy records', async t => {
  const store = openStore(), hub = await harness({}, store), endpointServer = localCatalog();
  await once(endpointServer, 'listening');
  t.after(async () => {await hub.close(); await new Promise(resolve => endpointServer.close(resolve));});
  const {owner, id, base} = await projectFixture(hub);
  const bridge = await owner.json(base + '/bridges', {name: 'Local'});
  await hub.worker(bridge.token, 'heartbeat', {provider: 'codex', candidates: [], managedMcp: true});
  const agents = [];
  for (const name of ['First', 'Second']) agents.push((await owner.json(base + '/agents', {name, bridgeId: bridge.id})).id);
  const endpoint = 'http://127.0.0.1:' + endpointServer.address().port + '/mcp';
  const {server} = await owner.json(base + '/tools', {name: 'Scores', endpoint, tools: ['get_score','other_score'], agentIds: agents});
  const url = base + '/tools/' + server.id;
  store.write(state => {
    const legacy = state.projectTools[id][0];
    delete legacy.toolVersions; delete legacy.agentVersions;
  });
  const renamed = await owner.json(url, {revision: 1, name: 'New score sheet'});
  assert.equal(renamed.server.revision, 2);
  const read = () => store.read(state => state.projectTools[id][0]);
  assert.deepEqual(read().agentVersions, {[agents[0]]:1,[agents[1]]:1});
  assert.deepEqual(read().toolVersions, {get_score:1,other_score:1});
  await owner.json(url, {revision: 2, tools: ['get_score'], agentIds: agents.slice(1)});
  assert.deepEqual(read().agentVersions, {[agents[1]]:1});
  assert.deepEqual(read().toolVersions, {get_score:1});
  await owner.json(url, {revision: 3, tools: ['get_score','other_score'], agentIds: agents});
  assert.deepEqual(read().agentVersions, {[agents[0]]:4,[agents[1]]:1});
  assert.deepEqual(read().toolVersions, {get_score:1,other_score:4});
});
