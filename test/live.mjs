import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { CodexRuntime } from '../bridge/codex.mjs';
import { harness, projectFixture } from './harness.mjs';

const workspace = await realpath(await mkdtemp(join(tmpdir(), 'loop-live-')));
const key = randomBytes(32).toString('base64url');
const hub = await harness({ localKey: key });
let bridgeProcess, runtime, logs = '';

async function until(read, test, message, timeout = 150_000) {
  const since = Date.now();
  while (Date.now() - since < timeout) {
    const value = await read();
    if (test(value)) return value;
    if (bridgeProcess?.exitCode != null) throw new Error(`Bridge exited: ${logs}`);
    await wait(500);
  }
  throw new Error(`${message}\n${logs}`);
}

async function githubLogin(browser) {
  await browser.json('/auth/local/ticket', { key: 'wrong-key' }, 404);
  const { url } = await browser.json('/auth/local/ticket', { key });
  const ticket = new URLSearchParams(new URL(url).hash.slice(1)).get('ticket');
  const { person } = await browser.json('/auth/local/consume', { ticket });
  await browser.json('/auth/local/consume', { ticket }, 401);
  assert.equal(person.provider, 'github');
  assert.ok(person.login);
  return person;
}

try {
  const { owner, person, teammate, teammatePerson, base, task } = await projectFixture(hub, 'Live verification', githubLogin);
  console.log('✓ GitHub CLI issued a single-use login for an actual GitHub account');
  const marker = 'MINT-' + randomBytes(5).toString('hex');
  runtime = await CodexRuntime.connect(workspace);
  const existing = await runtime.open(null);
  await runtime.turn(existing, `Remember this project marker for a later request in this same session: ${marker}. Return a short confirmation and no handoff.`);
  runtime.close();
  runtime = null;

  const pairing = await owner.json(`${base}/bridges`, { name: 'Live Codex' });
  bridgeProcess = spawn(process.execPath, ['bridge/index.mjs', '--origin', hub.origin, '--workspace', workspace], {
    env: { ...process.env, LOOP_BRIDGE_TOKEN: pairing.token }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [bridgeProcess.stdout, bridgeProcess.stderr]) stream.on('data', data => { logs += data.toString(); });
  const project = () => owner.json(base);
  await until(project, state => state.bridges[0]?.online && state.bridges[0].candidates.some(item => item.id === existing),
    'Existing session was not published by the bridge', 30_000);
  const reviewer = await owner.json(`${base}/agents`, { name: 'Reviewer', bridgeId: pairing.id, threadId: existing });
  const scout = await owner.json(`${base}/agents`, { name: 'Scout', bridgeId: pairing.id });
  await owner.json(`${base}/grants`, { targetId: scout.id, sourceId: teammatePerson.id, allowed: true });
  await owner.json(`${base}/grants`, { targetId: reviewer.id, sourceId: scout.id, allowed: true });
  await owner.json(`${base}/grants`, { targetId: person.id, sourceId: scout.id, allowed: true });

  const primary = (await teammate.json(`${base}/wake`, { targetId: scout.id, taskId: task.id,
    prompt: 'Return a short verification note titled Loop proof, with the content "The requested run was received." Then hand off to Reviewer. Give Reviewer this exact request: Return the remembered project marker from your prior session in the summary and in the text deliverable. Do not invent it.' })).run;
  const state = await until(project, value => value.runs.some(run => run.parentRunId === primary.id && ['completed', 'failed'].includes(run.status)) ||
    value.runs.some(run => run.id === primary.id && run.status === 'failed'), 'Runs did not finish');
  const first = state.runs.find(run => run.id === primary.id);
  assert.equal(first.status, 'completed', logs);
  assert.equal(first.actorId, teammatePerson.id);
  assert.ok(state.artifacts.some(artifact => artifact.runId === first.id && artifact.actorId === scout.id));
  const second = state.runs.find(run => run.parentRunId === primary.id);
  assert.equal(second?.status, 'completed', logs);
  assert.equal(second.actorId, scout.id);
  assert.equal(second.targetId, reviewer.id);
  assert.ok(second.summary.includes(marker), JSON.stringify(second));
  assert.ok(state.artifacts.some(artifact => artifact.runId === second.id && artifact.content.includes(marker)));
  assert.ok(state.members.find(item => item.id === scout.id).attached);
  console.log('✓ Another human woke a fresh Codex session, which handed the task to an existing session; both returned attributed artifacts');
  console.log('✓ The resumed session returned a random marker stored before Loop was connected');

  const third = (await owner.json(`${base}/wake`, { targetId: scout.id, taskId: task.id,
    prompt: `Please request attention from the human member whose ID is ${person.id}. Use a handoff with the prompt "Please review the generated note." Then return a short summary.` })).run;
  const final = await until(project, value => value.runs.some(run => run.id === third.id && ['completed', 'failed'].includes(run.status)),
    'Human attention request did not complete');
  assert.equal(final.runs.find(run => run.id === third.id).status, 'completed', logs);
  const attention = final.requests.find(item => item.parentRunId === third.id);
  assert.equal(attention?.actorId, scout.id);
  assert.equal(attention.targetId, person.id);
  await owner.json(`${base}/requests/${attention.id}`, {});
  await owner.json(`${base}/tasks/${task.id}`, { status: 'done' });
  assert.equal((await project()).tasks.find(item => item.id === task.id).status, 'done');
  console.log('✓ Agent requested human attention and the human accepted the project task');
} finally {
  runtime?.close();
  if (bridgeProcess?.exitCode == null && bridgeProcess?.pid) {
    const closed = once(bridgeProcess, 'exit');
    bridgeProcess.kill('SIGTERM');
    let timer;
    await Promise.race([closed, new Promise(resolve => { timer = setTimeout(() => { bridgeProcess.kill('SIGKILL'); resolve(); }, 4500); })]);
    clearTimeout(timer);
  }
  await hub.close();
  await rm(workspace, { recursive: true, force: true });
}
