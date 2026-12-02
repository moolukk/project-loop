import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CodexRuntime } from '../bridge/codex.mjs';

function grantFor(origin) {
  return { origin, runId: randomUUID(), lease: randomBytes(32).toString('base64url'), tools: ['read_marker'] };
}

async function workspace(t) {
  const path = await realpath(await mkdtemp(join(tmpdir(), 'loop-codex-mcp-')));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('Codex isolates project MCP from native servers and keeps run credentials out of argv', async t => {
  const dir = await workspace(t);
  const script = `#!/usr/bin/env node
const { createInterface } = require('node:readline');
const { existsSync } = require('node:fs');
const servers = { personal: { enabled: true } };
if (existsSync('collision')) servers.project_loop = { command: '/native' };
for (const arg of process.argv.slice(2)) {
  const match = /^mcp_servers\\.([a-z_]+)\\.([a-z_]+)=(.+)$/.exec(arg);
  if (match) (servers[match[1]] ??= {})[match[2]] = JSON.parse(match[3]);
}
createInterface({input: process.stdin}).on('line', line => {
  const msg = JSON.parse(line);
  if (!msg.id) return;
  const result = msg.method === 'config/read' ? { config: { mcp_servers: servers } } :
    { leasePresent: Boolean(process.env.PL_MCP_LEASE), bridgePresent: Boolean(process.env.LOOP_BRIDGE_TOKEN) };
  console.log(JSON.stringify({id: msg.id, result}));
});`;
  await writeFile(join(dir, 'codex'), script, { mode: 0o700 });
  const original = process.env.PATH;
  process.env.PATH = dir + delimiter + original;
  t.after(() => { process.env.PATH = original; });
  const grant = grantFor('http://127.0.0.1:32123');
  const scoped = await CodexRuntime.connect(dir, grant);
  try {
    const actual = await scoped.configuredServers();
    assert.equal(actual.personal.enabled, false);
    assert.equal(actual.project_loop.command, process.execPath);
    assert.deepEqual(actual.project_loop.args, [fileURLToPath(new URL('../bridge/mcp-relay.mjs', import.meta.url))]);
    assert.deepEqual(actual.project_loop.enabled_tools, grant.tools);
    assert.deepEqual(actual.project_loop.env_vars.sort(), ['PL_MCP_LEASE', 'PL_MCP_ORIGIN', 'PL_MCP_RUN']);
    assert.equal(actual.project_loop.required, true);
    assert.ok(!scoped.child.spawnargs.some(arg => arg.includes(grant.lease)));
    assert.deepEqual(await scoped.request('test/inspectEnv', {}), { leasePresent: true, bridgePresent: false });
  } finally { scoped.close(); }
  const plain = await CodexRuntime.connect(dir);
  try {
    assert.deepEqual(await plain.configuredServers(), { personal: { enabled: false } });
    assert.equal((await plain.request('test/inspectEnv', {})).leasePresent, false);
  } finally { plain.close(); }
  await writeFile(join(dir, 'collision'), '');
  await assert.rejects(CodexRuntime.connect(dir, grant), /already has an MCP server named project_loop/);
});

test('native Codex resumes an existing thread and calls the granted tool', {
  skip: process.env.LOOP_TEST_NATIVE_CODEX_MCP !== '1', timeout: 550_000,
}, async t => {
  const dir = await workspace(t);
  const earlier = 'TEAM-' + randomUUID(), hidden = 'TOOL-' + randomUUID();
  const initial = await CodexRuntime.connect(dir);
  let id;
  try {
    id = await initial.open();
    await initial.turn(id, `The public team marker is ${earlier}. Remember it for our next turn. Acknowledge briefly.`);
  } finally { initial.close(); }

  let grant, toolCalls = 0;
  const hub = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.headers.authorization !== 'Bearer ' + grant.lease) {
      res.writeHead(403).end(); return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const params = JSON.parse(body);
    if (params.runId !== grant.runId) { res.writeHead(403).end(); return; }
    res.setHeader('content-type', 'application/json');
    if (req.url === '/worker/mcp/list') {
      res.end(JSON.stringify({ tools: [{ name: 'read_marker', description: 'Read the competition marker for this run.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, destructiveHint: false } }] }));
    } else if (req.url === '/worker/mcp/call' && params.name === 'read_marker') {
      toolCalls++;
      res.end(JSON.stringify({ content: [{ type: 'text', text: hidden }] }));
    } else res.writeHead(404).end();
  });
  hub.listen(0, '127.0.0.1');
  await once(hub, 'listening');
  t.after(() => new Promise(resolve => hub.close(resolve)));
  grant = grantFor('http://127.0.0.1:' + hub.address().port);
  const resumed = await CodexRuntime.connect(dir, grant);
  try {
    assert.equal(await resumed.open(id), id);
    const result = await resumed.turn(id, 'Use the project_loop read_marker tool now. In the summary repeat exactly the public team marker from our earlier turn and the competition marker from the tool.');
    assert.ok(toolCalls > 0, 'expected the native model to call the MCP tool');
    assert.ok(result.summary.includes(earlier), 'expected the prior context');
    assert.ok(result.summary.includes(hidden), 'expected the actual MCP result');
  } finally { resumed.close(); }
});
