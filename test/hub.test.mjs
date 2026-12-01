import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { harness, projectFixture } from './harness.mjs';

test('invitation is single use and project data is scoped to signed-in members', async t => {
  const hub = await harness();
  t.after(hub.close);
  const { person, teammatePerson, teammate, outsider, owner, id, base, invite, task } = await projectFixture(hub);
  assert.notEqual(person.id, teammatePerson.id);
  assert.equal((await teammate.json(base)).members.length, 2);
  await outsider.json(base, undefined, 404);
  await outsider.json(`${base}/notes`, { taskId: task.id, text: 'outside' }, 404);
  await outsider.json('/api/join', invite, 404);
  await teammate.json(`${base}/invite`, {}, 403);
  await hub.browser().json(base, undefined, 401);
  await owner.json('/api/projects', { name: 'cross-origin' }, 403, { Origin: 'https://invalid.example' });
  assert.equal((await owner.json('/api/projects'))[0].id, id);
  await owner.json('/auth/logout', {});
  await owner.json(base, undefined, 401);
});

test('person → agent → agent and agent → person preserve permissions, provenance and results', async t => {
  const hub = await harness();
  t.after(hub.close);
  const { owner, person, teammate, teammatePerson, base, task } = await projectFixture(hub);
  const bridgeA = await owner.json(`${base}/bridges`, { name: 'Lin’s Mac' });
  const bridgeB = await teammate.json(`${base}/bridges`, { name: 'Chris’s Mac' });
  const workerA = (op, body, status) => hub.worker(bridgeA.token, op, body, status);
  const workerB = (op, body, status) => hub.worker(bridgeB.token, op, body, status);
  await workerA('heartbeat', { candidates: [{ id: 'session-alpha', title: 'Private session title' }] });
  await workerB('heartbeat');
  const agentA = await owner.json(`${base}/agents`, { name: 'Scout', bridgeId: bridgeA.id, threadId: 'session-alpha' });
  const agentB = await teammate.json(`${base}/agents`, { name: 'Reviewer', bridgeId: bridgeB.id });
  await owner.json(`${base}/agents`, { name: 'Duplicate', bridgeId: bridgeA.id, threadId: 'session-alpha' }, 409);
  await owner.json(`${base}/agents`, { name: 'Invalid', bridgeId: bridgeA.id, threadId: 'foreign-session' }, 400);
  await teammate.json(`${base}/agents`, { name: 'Stolen bridge', bridgeId: bridgeA.id }, 404);
  assert.equal((await teammate.json(base)).bridges.some(bridge => bridge.id === bridgeA.id), false);
  assert.equal(JSON.stringify(await teammate.json(base)).includes('Private session title'), false);

  const wake = { targetId: agentA.id, taskId: task.id, prompt: 'Check the flow and ask Reviewer if needed' };
  const grant = (user, sourceId, targetId, allowed, status) => user.json(`${base}/grants`, { sourceId, targetId, allowed }, status);
  await teammate.json(`${base}/wake`, wake, 403);
  await grant(teammate, teammatePerson.id, agentA.id, true, 403);
  await grant(owner, teammatePerson.id, agentA.id, true);
  const queued = (await teammate.json(`${base}/wake`, wake)).run;
  await grant(owner, teammatePerson.id, agentA.id, false);
  assert.equal((await workerA('claim')).runId, undefined);
  assert.equal((await owner.json(base)).runs.find(run => run.id === queued.id).status, 'cancelled');
  await teammate.json(`${base}/wake`, wake, 403);
  await grant(owner, teammatePerson.id, agentA.id, true);
  await grant(teammate, agentA.id, agentB.id, true);
  await grant(owner, agentA.id, person.id, true);

  const primary = (await teammate.json(`${base}/wake`, wake)).run;
  await teammate.json(`${base}/tasks/${task.id}`, { status: 'done' }, 409);
  assert.deepEqual(await workerB('claim'), {});
  const claims = await Promise.all([workerA('claim'), workerA('claim')]);
  const claimed = claims.find(claim => claim.runId);
  assert.equal(claims.filter(claim => claim.runId).length, 1);
  assert.equal(claimed.runId, primary.id);
  assert.equal(claimed.threadId, 'session-alpha');
  assert.equal(claimed.requester, 'Chris');
  assert.ok(claimed.handoffTargets.some(item => item.id === agentB.id));
  const completion = { runId: primary.id, lease: claimed.lease, title: 'First pass', content: 'Verification notes', summary: 'Looks good',
    handoff: { targetId: agentB.id, prompt: 'Review the checklist' } };
  await workerB('finish', completion, 404);
  await workerA('finish', completion);
  await workerA('finish', completion);
  const handed = await workerB('claim');
  assert.deepEqual(handed.handoffTargets, []);
  assert.equal(handed.requester, 'Scout');
  await workerB('bind', { runId: handed.runId, lease: handed.lease, threadId: 'session-beta' });
  await workerB('finish', { runId: handed.runId, lease: handed.lease, summary: 'Reviewed', handoff: { targetId: person.id, prompt: 'Blocked at one hop' } });

  const attentionRun = (await owner.json(`${base}/wake`, { ...wake, prompt: 'Ask Lin to verify the note' })).run;
  const attentionClaim = await workerA('claim');
  assert.equal(attentionClaim.runId, attentionRun.id);
  await workerA('finish', { runId: attentionRun.id, lease: attentionClaim.lease, summary: 'Ready',
    handoff: { targetId: person.id, prompt: 'Please verify the note' } });
  let project = await owner.json(base);
  assert.equal(project.artifacts.length, 1);
  assert.equal(project.artifacts[0].actorId, agentA.id);
  assert.equal(project.runs.find(run => run.id === handed.runId).parentRunId, primary.id);
  assert.equal(project.requests.length, 1);
  const [attention] = project.requests;
  assert.equal(attention.actorId, agentA.id);
  await teammate.json(`${base}/requests/${attention.id}`, {}, 404);
  await owner.json(`${base}/requests/${attention.id}`, {});
  await grant(owner, teammatePerson.id, person.id, true);
  await teammate.json(`${base}/wake`, { targetId: person.id, taskId: task.id, prompt: 'Human QA' });
  await owner.json(`${base}/tasks/${task.id}`, { status: 'done' });
  await teammate.json(`${base}/wake`, wake, 409);
  project = await owner.json(base);
  assert.ok(project.requests.find(request => request.id === attention.id).acknowledgedAt);
  assert.ok(!JSON.stringify(project).includes(claimed.lease));
  assert.ok(project.events.some(event => event.type === 'accepted' && event.actorId === person.id));
});

test('disconnecting a bridge invalidates it and cancels active jobs', async t => {
  const hub = await harness();
  t.after(hub.close);
  const { owner, teammate, base, task } = await projectFixture(hub);
  const bridge = await owner.json(`${base}/bridges`, { name: 'Codex' });
  await hub.worker(bridge.token, 'heartbeat');
  const agent = await owner.json(`${base}/agents`, { name: 'Reviewer', bridgeId: bridge.id });
  const wake = { targetId: agent.id, taskId: task.id, prompt: 'Begin' };
  const pending = (await owner.json(`${base}/wake`, wake)).run;
  await teammate.json(`${base}/runs/${pending.id}`, {}, 403);
  await owner.json(`${base}/runs/${pending.id}`, {});
  assert.deepEqual(await hub.worker(bridge.token, 'claim'), {});
  await owner.json(`${base}/wake`, wake);
  const job = await hub.worker(bridge.token, 'claim');
  await owner.json(`${base}/runs/${job.runId}`, {}, 409);
  await teammate.json(`${base}/bridges/${bridge.id}`, {}, 404);
  await owner.json(`${base}/bridges/${bridge.id}`, {});
  await hub.worker(bridge.token, 'finish', { runId: job.runId, lease: job.lease, summary: 'late result' }, 401);
  const project = await owner.json(base);
  assert.equal(project.runs.find(run => run.id === job.runId).status, 'cancelled');
  assert.equal(project.members.find(item => item.id === agent.id).online, false);
  await owner.json(`${base}/wake`, wake, 409);
});

test('OAuth state and PKCE are bound to the browser and stable GitHub identity', async t => {
  const calls = [];
  const oauth = { clientId: 'oauth-test', clientSecret: 'unused-in-test', authorize: 'https://github.example/auth',
    token: 'https://github.example/token', user: 'https://github.example/user' };
  const hub = await harness({ demo: false, oauth, fetcher: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(url === oauth.token ? { access_token: 'temporary-test-token' } : {
      id: 73, login: 'test-github', name: 'GitHub member',
    }), { headers: { 'Content-Type': 'application/json' } });
  } });
  t.after(hub.close);
  const browser = hub.browser();
  const start = async () => {
    const start = await browser.send('/auth/github');
    assert.equal(start.status, 303);
    return new URL(start.headers.get('Location'));
  };
  let authorize = await start();
  assert.equal(authorize.searchParams.get('client_id'), oauth.clientId);
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  const callback = '/auth/github/callback?code=abc&state=';
  const rejected = await hub.browser().send(callback + authorize.searchParams.get('state'));
  assert.equal(rejected.headers.get('Location'), '/?login=github-failed');
  assert.equal(calls.length, 0);
  const authenticated = await browser.send(callback + authorize.searchParams.get('state'));
  assert.equal(authenticated.headers.get('Location'), '/');
  const payload = JSON.parse(calls[0].options.body);
  assert.equal(authorize.searchParams.get('code_challenge'), createHash('sha256').update(payload.code_verifier).digest('base64url'));
  assert.equal(payload.redirect_uri, hub.origin + '/auth/github/callback');
  assert.equal(calls[1].options.headers.Authorization, 'Bearer temporary-test-token');
  const first = (await browser.json('/api/me')).person;
  assert.equal(first.provider, 'github');
  assert.equal(first.login, 'test-github');
  assert.equal(Object.values(first).includes('temporary-test-token'), false);
  await browser.json('/auth/logout', {});
  authorize = await start();
  await browser.send(callback + authorize.searchParams.get('state'));
  assert.equal((await browser.json('/api/me')).person.id, first.id);
  await browser.json('/auth/demo', { name: 'Blocked' }, 404);
});

test('saved projects are available after a Hub restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'loop-store-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const storePath = join(directory, 'data/state.json');
  const first = await harness({ storePath });
  const owner = first.browser();
  await owner.demo('Persistence');
  const project = await owner.json('/api/projects', { name: 'Persistent project' });
  const loginResponse = await first.browser().send('/auth/demo', { name: 'Second' });
  assert.ok(loginResponse.headers.getSetCookie().some(cookie => cookie.includes('HttpOnly')));
  const invite = await owner.json(`/api/projects/${project.id}/invite`, {});
  await first.close();
  const second = await harness({ storePath });
  t.after(second.close);
  const recipient = second.browser();
  await recipient.demo('New member');
  assert.equal((await recipient.json('/api/join', invite)).id, project.id);
  assert.equal((await recipient.json(`/api/projects/${project.id}`)).name, 'Persistent project');
});

test('humans claim a shared task and return an attributed deliverable', async t => {
  const hub = await harness();
  t.after(hub.close);
  const { owner, teammate, teammatePerson, task, base } = await projectFixture(hub);
  const taskPath = `${base}/tasks/${task.id}`;
  assert.equal((await teammate.json(taskPath, { claim: true })).assigneeId, teammatePerson.id);
  await owner.json(taskPath, { claim: true }, 409);
  await owner.json(taskPath, { claim: false }, 409);
  const output = await teammate.json(`${base}/artifacts`, { taskId: task.id, title: 'Manual checks', content: 'Reviewed. Attribution verified.' });
  assert.equal(output.actorId, teammatePerson.id);
  assert.equal(output.runId, null);
  assert.ok((await owner.json(base)).artifacts.some(artifact => artifact.id === output.id));
  await teammate.json(taskPath, { claim: false });
  assert.equal((await owner.json(base)).tasks.find(item => item.id === task.id).assigneeId, undefined);
  await owner.json(taskPath, { status: 'done' });
  await teammate.json(`${base}/artifacts`, { taskId: task.id, title: 'Late result', content: 'Too late' }, 409);
});
