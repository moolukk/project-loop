import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { managedMcpServer } from '../bridge/managed-mcp.mjs';
import { catalogFor, validateEndpoint } from '../server/mcp-client.mjs';
import { openStore } from '../server/store.mjs';
import { harness, projectFixture } from './harness.mjs';
import { localCatalog } from './fixtures/managed-mcp.mjs';

test('a run relay enforces assignment at claim and call, including revocation and completion', async t => {
  const store = openStore(), hub = await harness({}, store);
  t.after(() => hub.close());
  const upstreamCalls = [];
  const answer = randomUUID();
  const service = localCatalog({responseText: answer, onCall: name => upstreamCalls.push(name)});
  await once(service, 'listening');
  t.after(() => new Promise(resolve => service.close(resolve)));
  const endpoint = 'http://127.0.0.1:' + service.address().port + '/mcp';
  const {owner, teammate, teammatePerson, base, id} = await projectFixture(hub);
  const pair = await owner.json(base + '/bridges', {name: 'Test'});
  const heartbeat = managedMcp => hub.worker(pair.token, 'heartbeat', {candidates: [], managedMcp});
  await heartbeat(true);
  const agent = await owner.json(base + '/agents', {bridgeId: pair.id, name: 'Rook'});
  const grant = allowed => owner.json(base + '/grants', {sourceId: teammatePerson.id, targetId: agent.id, allowed});
  await grant(true);
  async function mention() {
    await teammate.json(base + '/room', {text: 'Look up the score', clientId: randomUUID(), targetId: agent.id});
    return hub.worker(pair.token, 'claim');
  }
  const {server} = await owner.json(base + '/tools', {name: 'Match', endpoint, tools: ['get_score'], agentIds: [agent.id]});
  const edit = (revision, values) => owner.json(base + '/tools/' + server.id, {revision, ...values});
  const job = await mention();
  const [alias] = job.managedTools;
  const config = managedMcpServer({origin: hub.origin, runId: job.runId, lease: job.lease, tools: job.managedTools});
  const relay = new Client({name: 'gateway-test', version: '1'});
  t.after(() => relay.close());
  await relay.connect(new StdioClientTransport({command:config.command, args:config.args, env:config.env}));
  const {tools} = await relay.listTools();
  assert.deepEqual(tools.map(tool => tool.name), [alias]);
  const verified = await relay.callTool({name: alias, arguments: {}});
  assert.equal(verified.content[0].text, answer);
  assert.deepEqual(upstreamCalls, ['get_score']);
  const project = await teammate.json(base);
  assert.deepEqual(project.runs[0].toolCalls.map(c => [c.name,c.status]), [['get_score','ok']]);
  for (const privateValue of [job.lease, answer, alias, endpoint]) assert.ok(!JSON.stringify(project).includes(privateValue));
  const payload = {runId: job.runId, name: alias, arguments: {}};
  await hub.worker(pair.token, 'mcp/call', payload, 403);
  await hub.worker(job.lease, 'mcp/call', {...payload, name:'other_score'}, 403);
  await hub.worker(job.lease, 'mcp/list', {runId: 'another-run'}, 403);
  await grant(false);
  await hub.worker(job.lease, 'mcp/call', payload, 403);
  await grant(true);
  const rename = await edit(1, {name: 'New label', tools: ['get_score','other_score']});
  assert.deepEqual((await relay.listTools()).tools.map(t => t.name), [alias]);
  const removed = await edit(rename.server.revision, {agentIds: []});
  assert.deepEqual((await relay.listTools()).tools, []);
  await hub.worker(job.lease, 'mcp/call', payload, 403);
  await edit(removed.server.revision, {agentIds: [agent.id], tools: ['get_score','other_score']});
  assert.deepEqual((await relay.listTools()).tools, []);
  await hub.worker(pair.token,'finish',{runId: job.runId, lease: job.lease, summary: 'Done'});
  await hub.worker(job.lease, 'mcp/list', {runId:job.runId}, 403);
  const next = await mention();
  assert.equal(next.managedTools.length, 2);
  await hub.worker(job.lease, 'mcp/list', {runId:next.runId}, 403);
  store.write(state => {state.projects[id].runs.find(r => r.id === next.runId).startedAt = new Date(Date.now()-310000).toISOString();});
  await hub.worker(next.lease, 'mcp/call', {...payload, runId:next.runId}, 403);
  await heartbeat(false);
  const empty = await mention();
  assert.deepEqual(empty, {});
  assert.equal((await owner.json(base)).runs.at(-1).status, 'failed');
  assert.equal(upstreamCalls.length, 1);
});

test('local discovery rejects unsupported destinations and never follows a redirect', async t => {
  for (const bad of ['http://localhost/mcp', 'http://2130706433/mcp', 'http://example.com/mcp', 'file:///tmp/a',
    'http://127.0.0.1/#','http://127.0.0.1/?','http://127.0.0.1@other.host','http://127.0.0.1/mcp?secret=aa'])
    assert.throws(() => validateEndpoint(bad));
  assert.equal(validateEndpoint('http://[::1]:3410/mcp'), 'http://[::1]:3410/mcp');
  let requests = 0;
  const server = createServer((req,res) => { requests++; res.writeHead(307, {Location:'/private'}).end(); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await assert.rejects(catalogFor('http://127.0.0.1:' + server.address().port + '/mcp'));
  assert.equal(requests, 1);
});

test('an offline tool service does not hide another service assigned to the same agent', async t => {
  const hub = await harness();
  t.after(() => hub.close());
  const {owner, base} = await projectFixture(hub);
  const pair = await owner.json(base + '/bridges', {name:'Workstation'});
  await hub.worker(pair.token,'heartbeat',{candidates:[], managedMcp:true});
  const agent = await owner.json(base + '/agents', {bridgeId:pair.id, name:'Scorekeeper'});
  const upstreams = [localCatalog(), localCatalog()];
  await Promise.all(upstreams.map(server => once(server,'listening')));
  t.after(() => new Promise(resolve => upstreams[0].close(resolve)));
  for (const server of upstreams) {
    const endpoint = 'http://127.0.0.1:' + server.address().port + '/mcp';
    await owner.json(base + '/tools', {name:'Score service', endpoint, tools:['get_score'], agentIds:[agent.id]});
  }
  await new Promise(resolve => upstreams[1].close(resolve));
  await owner.json(base + '/room', {clientId:randomUUID(), text:'Score?', targetId:agent.id});
  const job = await hub.worker(pair.token,'claim');
  const catalog = await hub.worker(job.lease,'mcp/list',{runId:job.runId});
  assert.deepEqual(catalog.tools.map(t => t.name), [job.managedTools[0]]);
});
