import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { callSelectedTool, discoverTools } from '../server/mcp-client.mjs';

const script = fileURLToPath(new URL('../scripts/share-mcp.mjs', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/stdio-tools.mjs', import.meta.url));

function status(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, {method:'POST',headers}, res => {res.resume(); resolve(res.statusCode);});
    req.on('error', reject);
    req.end();
  });
}

function startProcess(t, args, env) {
  const proc = spawn(process.execPath, [script, ...args], {stdio:['ignore','pipe','pipe'], env:{...process.env, ...env}});
  const exited = once(proc, 'exit');
  t.after(async () => {if (proc.exitCode === null && proc.signalCode === null) proc.kill(); await exited;});
  let logs = '';
  proc.stderr.on('data', chunk => {logs += chunk;});
  const output = createInterface({input:proc.stdout});
  return {proc, exited, logs:() => logs, ready: () => Promise.race([
    once(output, 'line').then(([line]) => line), exited.then(() => {throw Error('Share failed: ' + logs);}),
  ])};
}

test('owner-started stdio sharing requires a loopback capability, only forwards read-only tools and stops the child', {timeout:30000}, async t => {
  const marker = 'literal $HOME; punctuation';
  const {proc, exited, ready: readUrl, logs} = startProcess(t, ['--env','LOOP_SHARE_TEST_ALLOWED','--',process.execPath,fixture,marker],
    {LOOP_SHARE_TEST_ALLOWED:'allowed', LOOP_SHARE_TEST_WITHHELD:'withheld'});
  const ready = await readUrl();
  const url = new URL(ready);
  assert.equal(url.hostname, '127.0.0.1');
  assert.match(url.pathname, /^\/mcp\/[\w-]{43}$/);
  assert.equal(await status(url.origin + '/mcp'), 404);
  for (const headers of [{Origin:url.origin}, {Origin:'https://elsewhere.invalid'}, {Host:'elsewhere.invalid'}, {'X-Forwarded-Host':'elsewhere.invalid'}]) {
    assert.equal(await status(url, headers), 403);
  }
  assert.deepEqual((await discoverTools(ready)).map(tool => [tool.name,tool.readOnly]), [['read_score',true]]);
  const unfiltered = new Client({name:'raw-fixture',version:'1'});
  await unfiltered.connect(new StreamableHTTPClientTransport(url));
  try {
    await assert.rejects(unfiltered.callTool({name:'write_score',arguments:{}}), /unavailable for read-only sharing/);
  } finally { await unfiltered.close(); }
  const result = await callSelectedTool(ready, 'read_score', {}, () => {});
  const read = JSON.parse(result.content[0].text);
  assert.deepEqual(read, {pid:read.pid, marker, allowed:'allowed', writes:0});
  assert.ok(Number.isSafeInteger(read.pid) && read.pid > 0);
  proc.kill('SIGTERM');
  await exited;
  assert.ok(!logs().includes(marker));
  await assert.rejects(status(url));
  assert.throws(() => process.kill(read.pid, 0), {code:'ESRCH'});
});

test('a named stdio endpoint survives a restart and only one process can own it', {timeout:30000}, async t => {
  const home = mkdtempSync(join(tmpdir(), 'loop-share-test-'));
  t.after(() => rmSync(home, {recursive:true, force:true}));
  const directory = join(home, '.project-loop', 'shared-mcp');
  const name = 'tournament-score', filename = name + '.json';
  const args = ['--name',name,'--env','LOOP_SHARE_TEST_ALLOWED','--',process.execPath,fixture,'private-command-marker'];
  const env = {HOME:home, USERPROFILE:home, LOOP_SHARE_TEST_ALLOWED:'private-env-marker'};
  const first = startProcess(t, args, env), url = await first.ready();
  const concurrent = startProcess(t, args, env);
  const [code] = await concurrent.exited;
  assert.equal(code, 1);
  assert.match(concurrent.logs(), /already in use/);
  assert.ok(!concurrent.logs().includes(new URL(url).pathname));
  const file = join(directory, filename);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved, {port:Number(new URL(url).port), path:new URL(url).pathname});
  assert.deepEqual(readdirSync(directory), [filename]);
  if (process.getuid) {
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(directory).mode & 0o777, 0o700);
  }
  first.proc.kill();
  await first.exited;
  const restarted = startProcess(t, args, env);
  assert.equal(await restarted.ready(), url);
  assert.equal((await discoverTools(url))[0].name, 'read_score');
  restarted.proc.kill();
  await restarted.exited;
});
