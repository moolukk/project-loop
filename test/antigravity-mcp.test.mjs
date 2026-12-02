import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { AntigravityRuntime } from '../bridge/antigravity.mjs';

test('Antigravity resumes with a run-scoped MCP and grants only the observed, assigned tool once', async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'loop-acp-mcp-')));
  const home = process.env.HOME, path = process.env.PATH;
  t.after(() => { process.env.HOME = home; process.env.PATH = path; rmSync(dir, {recursive: true, force: true}); });
  process.env.HOME = dir;
  process.env.PATH = dir + ':' + path;
  const id = randomUUID();
  const profile = join(dir, '.gemini', 'antigravity');
  mkdirSync(profile, {recursive: true});
  const db = new DatabaseSync(join(profile, 'conversation_summaries.db'));
  db.exec('CREATE TABLE conversation_summaries (app_data_dir, conversation_id, title, workspace_uris, status, not_fully_idle, last_modified_time)');
  db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?,?,?,?,?)').run('antigravity', id, 'Test',
    JSON.stringify([pathToFileURL(dir).href]), '', 0, new Date().toISOString());
  db.close();

  writeFileSync(join(dir, 'agy'), '#!' + process.execPath + '\n' + String.raw`
const fs = require('node:fs');
const send = data => process.stdout.write(JSON.stringify({jsonrpc:'2.0', ...data})+'\n');
const tool = 'mcp_project_loop_read_marker';
let sessionId, promptId;
const request = (id, session, name, toolCallId, options) => send({
  method:'session/request_permission', id, params:{ sessionId:session,
    toolCall:{name, toolCallId, title:'Run '+tool}, options:options || [{kind:'allow_once',optionId:'once'},{kind:'allow_always',optionId:'always'}] }
});
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({id:m.id,result:{agentCapabilities:{sessionCapabilities:{resume:{}}}}});
  if (m.method === 'session/resume') {
    sessionId = m.params.sessionId;
    fs.writeFileSync('resume.json', JSON.stringify({mcp:m.params.mcpServers,
      policy:JSON.parse(process.argv[process.argv.indexOf('--settings')+1])}));
    send({id:m.id,result:{sessionId}});
  }
  if (m.method === 'session/prompt') {
    promptId = m.id;
    send({method:'session/update', params:{sessionId, update:{sessionUpdate:'tool_call',name:tool,toolCallId:'known'}}});
    request(91, sessionId, tool, 'known');
    request(92, sessionId, 'mcp_unrelated_read_marker', 'known');
    request(93, 'another-session', tool, 'known');
    request(94, sessionId, tool, 'unseen');
    request(95, sessionId, tool, 'known', [{kind:'allow_always',optionId:'always'}]);
  }
  if (m.id >= 91 && m.result) {
    fs.appendFileSync('outcomes.jsonl', JSON.stringify(m.result.outcome)+'\n');
    if (m.id === 95) {
      send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Complete'}}}});
      send({id:promptId,result:{stopReason:'end_turn'}});
    }
  }
});
`, {mode:0o700});
  const grant = {origin:'http://127.0.0.1:3131', runId:randomUUID(), lease:randomUUID(), tools:['read_marker']};
  const runtime = new AntigravityRuntime(dir, id, grant);
  const result = await runtime.turn(id, 'Read marker', {room: true});
  assert.equal(result.summary, 'Complete');
  const {mcp,policy} = JSON.parse(readFileSync(join(dir,'resume.json'),'utf8'));
  assert.equal(policy.toolPermission,'strict');
  assert.ok(policy.permissions.deny.includes('command(*)'));
  assert.deepEqual(policy.permissions.allow,['mcp(project_loop/read_marker)']);
  assert.deepEqual(mcp.map(server => server.name), ['project_loop']);
  assert.equal(mcp[0].command, process.execPath);
  const credentials = Object.fromEntries(mcp[0].env.map(({name,value})=>[name,value]));
  assert.equal(credentials.PL_MCP_LEASE, grant.lease);
  const outcomes = readFileSync(join(dir,'outcomes.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(outcomes, [
    {outcome:'selected',optionId:'once'}, ...Array(4).fill({outcome:'cancelled'})
  ]);

  const textOnly = new AntigravityRuntime(dir, id);
  await assert.rejects(textOnly.turn(id, 'Read marker', {room: true}), /未授权/);
  const unavailable = JSON.parse(readFileSync(join(dir,'resume.json'),'utf8'));
  assert.deepEqual(unavailable.mcp, []);
  assert.ok(unavailable.policy.permissions.deny.includes('mcp(*)'));
});
