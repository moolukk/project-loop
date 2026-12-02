import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const id = () => randomUUID();
export const secret = () => randomBytes(32).toString('base64url');
export const hash = value => createHash('sha256').update(value).digest('hex');
export const now = () => new Date().toISOString();

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function requireThat(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}

export function field(value, max, label, optional = false) {
  if (optional && value == null) return '';
  requireThat(typeof value === 'string', 400, `请填写${label}`);
  const trimmed = value.trim();
  requireThat((trimmed.length || optional) && trimmed.length <= max, 400, `${label}最多 ${max} 字`);
  return trimmed;
}

const blank = () => ({ people: {}, projects: {}, sessions: {}, invites: {}, bridges: {}, tickets: {} });

export function openStore(path) {
  let data = path && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : blank();
  return {
    read(fn) { return fn(data); },
    write(fn) {
      const draft = structuredClone(data);
      const result = fn(draft);
      if (path) {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        writeFileSync(`${path}.next`, JSON.stringify(draft), { mode: 0o600 });
        renameSync(`${path}.next`, path);
      }
      data = draft;
      return result;
    },
  };
}

export function projectAccess(state, projectId, personId) {
  const project = Object.hasOwn(state.projects, projectId) ? state.projects[projectId] : null;
  requireThat(project?.members.some(member => member.id === personId), 404, '找不到这个项目');
  return project;
}

export function makeProject(ownerId, name, description) {
  return {
    id: id(), ownerId, name, description, createdAt: now(),
    members: [{ id: ownerId, kind: 'human' }], grants: [], tasks: [], runs: [], notes: [],
    artifacts: [], events: [], requests: [], roomMessages: [],
  };
}

export function activity(project, type, actorId, detail = {}) {
  project.events.push({ id: id(), type, actorId, at: now(), ...detail });
}

export function memberOf(project, memberId) {
  return project.members.find(member => member.id === memberId);
}

export function taskOf(project, taskId) {
  const task = project.tasks.find(item => item.id === taskId);
  requireThat(task, 404, '找不到这个任务');
  return task;
}

export function mayWake(project, source, target) {
  return !source.disabled && !target.disabled && source.id !== target.id && (
    (target.kind === 'agent' && target.ownerId === source.id) ||
    project.grants.some(grant => grant.sourceId === source.id && grant.targetId === target.id)
  );
}

export function wake(project, actorId, targetId, taskId, prompt, parentRunId = null, artifactId) {
  const source = memberOf(project, actorId);
  const target = memberOf(project, targetId);
  const task = taskOf(project, taskId);
  requireThat(!target?.peer, 409, '跨设备唤醒请在群会话中发起');
  requireThat(!target?.disabled, 409, '该 Agent 的连接器已断开，请重新接入');
  requireThat(source && target && mayWake(project, source, target), 403, '该成员尚未授权这个身份发起请求');
  requireThat(task.status !== 'done', 409, '请先重新打开已验收的任务');
  if (target.kind === 'human') {
    const request = { id: id(), actorId, targetId, taskId, prompt, parentRunId, createdAt: now(), acknowledgedAt: null };
    project.requests.push(request);
    activity(project, 'attention', actorId, { targetId, taskId, requestId: request.id });
    return { request };
  }
  const taskArtifacts = project.artifacts.filter(item => item.taskId === taskId);
  const cited = artifactId === undefined ? taskArtifacts.at(-1) : taskArtifacts.find(item => item.id === artifactId);
  requireThat(artifactId == null || cited, 400, '引用的交付物必须属于当前任务');
  const sources = {
    artifactId: cited?.id || null,
    noteIds: project.notes.filter(note => note.taskId === taskId).slice(-6).map(note => note.id),
  };
  return { run: queueRun(project, { actorId, targetId, taskId, prompt, parentRunId, sources }) };
}

function queueRun(project, fields) {
  const run = { id: id(), ...fields, status: 'queued', createdAt: now() };
  project.runs.push(run);
  activity(project, 'wake', run.actorId, { targetId: run.targetId, taskId: run.taskId, runId: run.id });
  return run;
}

export function queueRoomRun(project, message) {
  const run = queueRun(project, { actorId: message.actorId, targetId: message.targetId, taskId: null,
    prompt: message.text, roomMessageId: message.id, sources: { roomIds: (project.roomMessages || []).slice(-12).map(m => m.id) } });
  message.runId = run.id;
}

export function postRoomMessage(project, actorId, body) {
  const text = field(body.text, 4000, '群消息');
  const clientId = field(body.clientId, 80, '消息标识');
  const targetId = body.targetId == null ? null : field(body.targetId, 100, 'Agent');
  const messages = project.roomMessages ??= [];
  const existing = messages.find(m => m.actorId === actorId && m.clientId === clientId);
  if (existing) {
    requireThat(existing.text === text && existing.targetId === targetId, 409, '该消息标识已经使用');
    return existing;
  }
  const message = { id: id(), actorId, text, at: now(), clientId, targetId };
  if (targetId) {
    const target = memberOf(project, targetId);
    requireThat(target?.kind === 'agent' && !target.disabled && !target.example, 409, '请选择已接入本项目的 Agent');
    requireThat(mayWake(project, memberOf(project, actorId), target), 403, '尚未获得唤醒这个 Agent 的授权');
    if (target.peer) message.delivery = 'pending';
    else queueRoomRun(project, message);
  }
  messages.push(message);
  return message;
}

export function runIsOverdue(run) {
  return run.status === 'running' && Date.now() - Date.parse(run.startedAt) >= 5 * 60_000;
}

export function expireRuns(project) {
  for (const run of project.runs.filter(runIsOverdue)) {
    run.timedOut = true;
    finishRun(project, run, { error: '连接器未在时限内回传。请核对本地会话后再发起请求。' });
  }
}

export function makeTask(project, actorId, title, brief, acceptance) {
  const task = { id: id(), title, brief, acceptance, status: 'open', createdAt: now() };
  project.tasks.push(task);
  activity(project, 'task', actorId, { taskId: task.id });
  return task;
}

export function finishRun(project, run, result) {
  run.status = result.error ? 'failed' : 'completed';
  run.finishedAt = now();
  run.error = result.error;
  run.summary = result.summary;
  if (run.roomMessageId) {
    if (!result.error) project.roomMessages.push({ id: id(), actorId: run.targetId, text: result.content || result.summary,
      replyTo: run.roomMessageId, at: run.finishedAt });
    activity(project, run.status, run.targetId, { runId: run.id });
    return;
  }
  if (result.content) {
    const artifact = {
      id: id(), taskId: run.taskId, runId: run.id, actorId: run.targetId,
      title: result.title, content: result.content, createdAt: now(),
    };
    project.artifacts.push(artifact);
    run.artifactId = artifact.id;
  }
  activity(project, run.status, run.targetId, { taskId: run.taskId, runId: run.id });
  if (result.handoff && !run.parentRunId && !result.error) {
    try {
      wake(project, run.targetId, result.handoff.targetId, run.taskId, result.handoff.prompt, run.id, run.artifactId || run.sources?.artifactId);
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      run.handoffError = error.message;
    }
  }
}

export function demoWorkspace(state, person, withSample, locale = 'en') {
  if (!withSample) return;
  const copy = (en, zh) => locale === 'zh' ? zh : en;
  const project = makeProject(person.id, 'Launch Studio', copy('Build and test the experience from accepting an invite to delivering the first task.', '把产品邀请和首次协作做成一条可以交付的体验。'));
  state.projects[project.id] = project;
  const agent = {
    id: id(), kind: 'agent', name: 'Scout', ownerId: person.id, bridgeId: null,
    threadId: null, example: true,
  };
  project.members.push(agent);
  const welcome = makeTask(project, person.id, copy('Design the first collaboration flow', '设计首次协作流程'),
    copy('Help an invited teammate understand the project and find a task they can take in the first minute.', '让被邀请的成员看懂项目目标，并在第一分钟找到自己能接手的事。'),
    copy('Join from an invitation, claim a task and see an agent deliver its result to the same task.', '能从邀请进入项目、认领一个任务，并看到 Agent 的结果回到原任务。'));
  const run = wake(project, person.id, agent.id, welcome.id, copy('Map the first three actions after accepting an invitation.', '整理邀请后的三个关键动作。')).run;
  run.startedAt = now();
  finishRun(project, run, {
    summary: copy('Mapped the path from joining the project to taking on a first task. Ready for team review.', '整理了加入项目后进入第一项任务的路径，待项目成员审阅。'),
    title: copy('First collaboration flow', '首次协作流程草案'),
    content: copy('1. Show the goal, inviter and scope on entry.\n2. Open the first task with its brief, acceptance criteria and collaborators.\n3. Let the member claim the task or request an authorized agent and review the result in place.', '1. 欢迎页交代项目目标、邀请人和工作范围。\n2. 进项目后打开推荐任务，看到目标、验收和参与人。\n3. 成员可以接手任务，也可以请求已授权的 Agent，结果直接回到任务。'),
  });
  makeTask(project, person.id, copy('Define acceptance criteria for deliverables', '定义交付物的验收规则'),
    copy('Define when the team can accept an agent result as a deliverable.', '明确什么时候一个 Agent 结果可以作为项目交付物。'),
    copy('Trace each output back to its task, author and run.', '每个产物都能查到来源任务、作者和生成记录。'));
  const followUp = makeTask(project, person.id, copy('Prepare the release checklist', '整理发布前的检查项'),
    copy('Check sign-in, invitations and disconnect handling before release.', '确认登录、邀请和断线提示在发布前可独立验证。'), copy('Cover the main path and common failures.', '检查表覆盖主流程和常见失败。'));
  followUp.status = 'done';
  followUp.reviewedBy = person.id;
  followUp.reviewedAt = now();
}
