import { openStore } from '../server/store.mjs';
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

test('an agent receives the cited task artifact and discussion as they stood when woken', async t => {
  const hub = await harness();
  t.after(hub.close);
  const { owner, teammate, task, base } = await projectFixture(hub);
  const pair = await owner.json(base + '/bridges', {name: 'Laptop'});
  await hub.worker(pair.token, 'heartbeat');
  const agent = await owner.json(base + '/agents', {bridgeId: pair.id, name: 'Editor'});
  const reviewer = await owner.json(base + '/agents', {bridgeId: pair.id, name: 'Reviewer'});
  await owner.json(base + '/grants', {sourceId: agent.id, targetId: reviewer.id, allowed: true});
  const other = await owner.json(base + '/tasks', {title: 'Other', brief: 'Other task'});
  const deliver = (taskId, content) => teammate.json(base + '/artifacts', {taskId, title: 'Brief', content});
  const unrelated = await deliver(other.id, 'Outside the task');
  const original = await deliver(task.id, 'Original offline interview');
  await deliver(task.id, 'Second draft');
  const request = {targetId: agent.id, taskId: task.id, prompt: 'Review the interview'};
  await owner.json(base + '/wake', {...request, artifactId: unrelated.id}, 400);
  await teammate.json(base + '/notes', {taskId: task.id, text: 'Offline first'});
  await owner.json(base + '/wake', {...request, artifactId: original.id});
  await teammate.json(base + '/notes', {taskId: task.id, text: 'Added after wake'});
  const job = await hub.worker(pair.token, 'claim');
  assert.equal(job.materials.artifact.content, 'Original offline interview');
  assert.deepEqual(job.materials.notes.map(note => note.text), ['Offline first']);
  await hub.worker(pair.token, 'finish', {runId: job.runId, lease: job.lease, title: 'Review', content: 'Exact revised artifact', summary: 'Needs human review',
    handoff: {targetId: reviewer.id, prompt: 'Check this version'}});
  await deliver(task.id, 'Another concurrent draft');
  const handoff = await hub.worker(pair.token, 'claim');
  assert.equal(handoff.materials.artifact.content, 'Exact revised artifact');
  assert.equal(handoff.materials.handoffSummary, 'Needs human review');
});

test('an abandoned execution settles without another heartbeat or duplicate artifact', async t => {
  const store = openStore();
  const hub = await harness({}, store);
  t.after(hub.close);
  const { owner, task, base, id } = await projectFixture(hub);
  const pair = await owner.json(base + '/bridges', { name: 'Disconnected laptop' });
  await hub.worker(pair.token, 'heartbeat');
  const agent = await owner.json(base + '/agents', { name: 'Editor', bridgeId: pair.id });
  await owner.json(base + '/wake', { taskId: task.id, targetId: agent.id, prompt: 'Review' });
  const job = await hub.worker(pair.token, 'claim');
  store.write(state => {
    state.projects[id].runs.find(run => run.id === job.runId).startedAt = new Date(Date.now() - 310_000).toISOString();
  });
  const late = { runId: job.runId, lease: job.lease, summary: 'Late', title: 'Result', content: 'Late artifact' };
  await hub.worker(pair.token, 'finish', late, 409);
  assert.equal((await owner.json(base)).runs.find(run => run.id === job.runId).status, 'failed');
  await hub.worker(pair.token, 'finish', late, 409);
  assert.equal((await owner.json(base)).artifacts.length, 0);
  await owner.json(base + '/tasks/' + task.id, {status: 'done'});
});

test('a room post stays in its project; a granted mention gets one attributed room reply', async t => {
  const store = openStore();
  const hub = await harness({}, store);
  t.after(hub.close);
  const {id, base, owner, teammate, teammatePerson, outsider, task} = await projectFixture(hub);
  store.write(s => { delete s.projects[id].roomMessages; });
  assert.deepEqual((await owner.json(base)).roomMessages, []);
  const url = base + '/room';
  const first = {clientId:'first', text:'Shared constraint'};
  await outsider.json(url, first, 404);
  await owner.json(url, { ...first, actorId:teammatePerson.id });
  const pair = await owner.json(base + '/bridges', {name:'Local'});
  await hub.worker(pair.token, 'heartbeat');
  const agent = await owner.json(base + '/agents',{name:'Reviewer',bridgeId:pair.id});
  const mention = {clientId:'mention',text:'Please check',targetId:agent.id};
  await teammate.json(url, mention, 403);
  await owner.json(base + '/grants',{sourceId:teammatePerson.id,targetId:agent.id,allowed:true});
  const [request,retry] = await Promise.all([teammate.json(url,mention),teammate.json(url,mention)]);
  assert.equal(request.id, retry.id);
  await teammate.json(url,{...mention,text:'A different request'},409);
  await owner.json(url,{clientId:'later',text:'After mention'});
  const job = await hub.worker(pair.token, 'claim');
  assert.deepEqual(job.roomMessages.map(m=>m.text),['Shared constraint']);
  assert.notEqual(job.roomMessages[0].author,teammatePerson.name);
  assert.equal(job.task,undefined);
  const reply={runId:job.runId,lease:job.lease,summary:'Reply to the room'};
  await hub.worker(pair.token,'finish',reply);
  await hub.worker(pair.token,'finish',reply);
  const result=await teammate.json(base);
  const posted=result.roomMessages.filter(m=>m.replyTo===request.id);
  assert.equal(posted.length,1);
  assert.equal(posted[0].actorId,agent.id);
  assert.equal(posted[0].text,reply.summary);
  assert.equal(result.tasks.length,1);
  assert.equal(result.tasks[0].id,task.id);
  assert.equal(result.notes.length,0);
  assert.equal(result.artifacts.length,0);
  await teammate.json(url,{...mention,clientId:'before-revocation'});
  await owner.json(base + '/grants',{sourceId:teammatePerson.id,targetId:agent.id,allowed:false});
  assert.deepEqual(await hub.worker(pair.token,'claim'),{});
});

test('new demo seeds use the selected language and existing project copy stays intact', async t => {
  const hub = await harness(); t.after(hub.close);
  for (const [locale, expectedTask] of [[undefined, 'Design the first collaboration flow'], ['zh', '设计首次协作流程']]) {
    const owner = hub.browser();
    await owner.json('/auth/demo', {name:'Demo',sample:true,locale});
    const [entry] = await owner.json('/api/projects');
    const seeded = await owner.json('/api/projects/' + entry.id);
    assert.equal(seeded.tasks[0].title, expectedTask);
    assert.equal(seeded.runs[0].artifactId, seeded.artifacts[0].id);
  }
});

test('a task can link back only to a message in the same project', async t => {
  const hub = await harness(); t.after(hub.close);
  const {owner, teammate, base} = await projectFixture(hub);
  const source = await teammate.json(base + '/room', {text:'Keep the original requirement',clientId:crypto.randomUUID()});
  const body = {title:'Implement the requirement',brief:'Review the project room message',sourceMessageId:source.id};
  const created = await owner.json(base + '/tasks',body);
  const current = await teammate.json(base);
  assert.ok(created.sourceMessageId);
  assert.equal(current.tasks.find(task => task.id === created.id).sourceMessageId,current.roomMessages[0].id);
  const another = await owner.json('/api/projects',{name:'Unrelated'});
  const otherBase = '/api/projects/' + another.id;
  await owner.json(otherBase + '/tasks',body,400);
  assert.equal((await owner.json(otherBase)).tasks.length,0);
});
