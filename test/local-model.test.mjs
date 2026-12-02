import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openStore } from '../server/store.mjs';
import { localCatalog } from './fixtures/managed-mcp.mjs';
import { harness, projectFixture } from './harness.mjs';

const entry = fileURLToPath(new URL('../examples/local-model.mjs', import.meta.url));

async function until(read, running) {
  const end = Date.now() + 12000;
  do {
    if (running.closed()) throw Error('Local model connector exited before delivering a result.');
    const value = await read();
    if (value) return value;
    await delay(60);
  } while (Date.now() < end);
  throw Error('Local model connector timed out.');
}

async function readState(directory) {
  const parts = [];
  for (const entry of await readdir(directory, {withFileTypes:true})) {
    const path = join(directory, entry.name);
    parts.push(entry.isDirectory() ? await readState(path) : await readFile(path, 'utf8'));
  }
  return parts.join('\n');
}

function fixtureCompletions(scenario, requests) {
  return createServer(async (req, res) => {
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') return res.writeHead(404).end();
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    requests.push({phase:scenario.phase, body, authorization:req.headers.authorization});
    let message = {role:'assistant', content:'fixture fallback'};
    if (scenario.phase === 'score') {
      const response = body.messages.findLast(item => item.role === 'tool');
      if (response) message.content = JSON.stringify(response.content).match(/SCORE-[\w-]+/)?.[0] ?? 'missing tool result';
      else if (body.tools?.length) message = {role:'assistant', content:null, tool_calls:[
        {id:'fixture_call_1',type:'function',function:{name:body.tools[0].function.name,arguments:'{}'}},
      ]};
    } else if (scenario.phase === 'resume') {
      message.content = body.messages.find(item => item.role === 'assistant' && item.content?.startsWith('SCORE-')) ? 'remembered' : 'history missing';
    } else message.content = 'other local session';
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({id:'fixture-completion', object:'chat.completion', created:1, model:body.model,
      choices:[{index:0,message,finish_reason:message.tool_calls ? 'tool_calls' : 'stop'}]}));
  });
}

test('local model resumes its session after restart, returning a real MCP result to an authorized teammate', {timeout:60000}, async () => {
  const home = await mkdtemp(join(tmpdir(), 'loop-local-model-test-'));
  const store = openStore(), hub = await harness({}, store);
  const scratch = 'PRIVATE-TOOL-' + randomUUID(), key = 'UNUSED-MODEL-KEY-' + randomUUID();
  const requests = [], scores = [], scenario = {phase:'score'};
  const upstream = localCatalog({responseText: name => {
    if (name !== 'get_score') return 'wrong tool';
    const current = 'SCORE-' + randomUUID();
    scores.push(current);
    return current + ' ' + scratch;
  }});
  await once(upstream, 'listening');
  const model = fixtureCompletions(scenario, requests);
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  const modelUrl = 'http://127.0.0.1:' + model.address().port + '/v1/chat/completions';
  const mcpUrl = 'http://127.0.0.1:' + upstream.address().port + '/mcp';
  const stateDir = join(home, 'model-history');
  const children = [], logs = [];
  function start(token) {
    const proc = spawn(process.execPath, [entry,'--endpoint',modelUrl,'--model','fixture-chat'], {
      stdio:['pipe','pipe','pipe'], env:{...getDefaultEnvironment(),
        LOOP_ORIGIN:hub.origin, LOOP_MODEL_STATE_DIR:stateDir, OPENAI_API_KEY:key, LOOP_MODEL_API_KEY:key, LOOP_BRIDGE_TOKEN:''},
    });
    const exited = once(proc, 'exit');
    proc.stdin.end(token);
    proc.stdout.on('data', chunk => logs.push(String(chunk)));
    proc.stderr.on('data', chunk => logs.push(String(chunk)));
    const closed = () => proc.exitCode !== null || proc.signalCode !== null;
    const child = {closed, async stop() {if (!closed()) {proc.kill(); await exited;}}};
    children.push(child);
    return child;
  }
  try {
    const {owner,teammate,teammatePerson,base,id} = await projectFixture(hub);
    const pair = await owner.json(base + '/bridges', {name:'Match analyst', provider:'custom-local-model'});
    let worker = start(pair.token);
    const info = await until(async () => (await owner.json(base)).bridges.find(b => b.id === pair.id && b.online), worker);
    assert.deepEqual(info.capabilities, {createSession:true,attachExisting:false});
    assert.equal(info.managedMcp, true);
    const agent = await owner.json(base + '/agents', {bridgeId:pair.id,name:'Scoring agent'});
    await owner.json(base + '/agents', {bridgeId:pair.id,name:'Unrelated IDE session',threadId:'fixture-thread'}, 400);
    const mention = (text, targetId = agent.id, status = 200, project = base) => teammate.json(project + '/room', {text,targetId,clientId:randomUUID()}, status);
    const reply = async (text, targetId = agent.id, projectBase = base) => {
      const msg = await mention(text, targetId, 200, projectBase);
      return until(async () => {
        const project = await teammate.json(projectBase);
        const run = project.runs.find(r => r.roomMessageId === msg.id);
        if (run && ['failed','cancelled'].includes(run.status)) throw Error(run.error ?? run.status);
        return project.roomMessages.find(m => m.replyTo === msg.id && m.actorId === targetId);
      }, worker);
    };
    await mention('look up the score', agent.id, 403);
    assert.equal(requests.length, 0);
    await owner.json(base + '/grants', {sourceId:teammatePerson.id,targetId:agent.id,allowed:true});
    const {server} = await owner.json(base + '/tools', {name:'Private scoreboard', endpoint:mcpUrl, tools:['get_score'], agentIds:[agent.id]});
    const answer = await reply('Read the live scoreboard.');
    assert.equal(scores.length, 1);
    assert.equal(answer.text, scores[0]);
    const [first, second] = requests.filter(r => r.phase === 'score').map(r => r.body);
    assert.equal(first.model, 'fixture-chat');
    assert.equal(first.tools.length, 1);
    assert.match(first.tools[0].function.name, /^get_score_[a-f0-9]+$/);
    assert.match(JSON.stringify(second.messages.find(m => m.role === 'tool')), new RegExp(scratch));
    const thread = () => store.read(state => state.projects[id].members.find(m => m.id === agent.id).threadId);
    const threadId = thread();
    assert.ok(threadId);
    await worker.stop();
    await owner.json(base + '/tools/' + server.id, {revision:server.revision, agentIds:[]});
    worker = start(pair.token);
    scenario.phase = 'resume';
    assert.equal((await reply('Do you remember your previous answer?')).text, 'remembered');
    assert.equal(thread(), threadId);
    const resumed = requests.find(r => r.phase === 'resume').body;
    assert.ok(resumed.messages.some(m => m.role === 'assistant' && m.content === scores[0]));
    assert.ok(!Object.hasOwn(resumed, 'tools'));
    assert.ok(!JSON.stringify(resumed).includes(scratch));
    assert.equal(scores.length, 1);
    const other = await owner.json(base + '/agents', {bridgeId:pair.id,name:'Independent agent'});
    await owner.json(base + '/grants', {sourceId:teammatePerson.id,targetId:other.id,allowed:true});
    scenario.phase = 'separate';
    assert.equal((await reply('Start a new discussion.', other.id)).text, 'other local session');
    assert.ok(!requests.find(r => r.phase === 'separate').body.messages.some(m => m.role === 'assistant'));
    const publicView = JSON.stringify(await teammate.json(base));
    await worker.stop();
    const another = await teammate.json('/api/projects', {name:'Independent tournament'});
    const otherBase = '/api/projects/' + another.id;
    const otherPair = await teammate.json(otherBase + '/bridges', {name:'Another connector', provider:'custom-local-model'});
    worker = start(otherPair.token);
    await until(async () => (await teammate.json(otherBase)).bridges.find(b => b.id === otherPair.id && b.online), worker);
    const local = await teammate.json(otherBase + '/agents', {bridgeId:otherPair.id,name:'Scoring agent'});
    scenario.phase = 'another-project';
    assert.equal((await reply('Begin the second project.', local.id, otherBase)).text, 'other local session');
    const isolated = requests.find(r => r.phase === 'another-project').body;
    assert.ok(!JSON.stringify(isolated).includes(scores[0]) && !Object.hasOwn(isolated, 'tools'));
    assert.ok(requests.every(r => !r.authorization));
    await worker.stop();
    const modelInputs = JSON.stringify(requests);
    const history = await readState(stateDir);
    assert.ok(history.includes(scores[0]));
    for (const hidden of [key, pair.token, scratch, modelUrl, mcpUrl, threadId]) assert.ok(!publicView.includes(hidden));
    for (const hidden of [key,pair.token,otherPair.token,mcpUrl]) assert.ok(!modelInputs.includes(hidden));
    for (const hidden of [key,pair.token,otherPair.token,scratch]) {
      assert.ok(!history.includes(hidden));
      assert.ok(!logs.join('').includes(hidden));
    }
  } finally {
    await Promise.all(children.map(child => child.stop()));
    await Promise.all([hub.close(), ...[model,upstream].map(server => new Promise(resolve => server.close(resolve)))]);
    await rm(home, {recursive:true,force:true});
  }
});
