import {handoffTaskFor} from './task-handoffs.mjs';
import { postTeamUpdate, teamSnapshot } from './team-work.mjs';
import { shareTask, shareReview } from './ide-reporting.mjs';
import { sharedWork } from './shared-reports.mjs';
import {
  activity, expireRuns, field, hash, id, makeProject, makeTask, mayWake, memberOf, now,
  postRoomMessage, projectAccess, requireThat, runIsOverdue, secret, taskOf, wake,
} from './store.mjs';
import { publicPerson } from './auth.mjs';
import { sessionCapabilities, validProvider } from '../shared/providers.mjs';

export const ONLINE_MS = 20_000;
export const isOnline = bridge => Boolean(bridge && !bridge.revokedAt && Date.now() - Date.parse(bridge.lastSeen) < ONLINE_MS);

function bridgeFor(state, project, actorId, bridgeId) {
  const bridge = Object.hasOwn(state.bridges, bridgeId) ? state.bridges[bridgeId] : null;
  requireThat(bridge?.ownerId === actorId && bridge.projectId === project.id && !bridge.revokedAt, 404, '找不到这个连接器');
  return bridge;
}

function publicProject(state, project, actorId, peerStatus, gitOnline, localRequest) {
  const room = state.peerRooms?.[project.id];
  const work = sharedWork(project);
  const team = teamSnapshot(project,actorId,state.teamRead?.[project.id]?.[actorId] || [],work);
  const validTransfers = new Set(team.updates.filter(u=>['offered','passed','taken','withdrawn'].includes(u.kind)).map(u=>u.id));
  const plans = new Map(work.filter(w=>w.planRevision||w.handoffs.length).map(w=>[w.id,w]));
  const visibleDecisions = new Set(team.updates.filter(u=>u.decisionId).map(u=>u.id));
  return {
    ...project,
    sharedWork: work,
    tasks:project.tasks.map(task=>plans.has(task.id)?{...task,assigneeId:plans.get(task.id).assigneeId??null}:task),
    team,
    peerRoom: room ? { paused: !!room.paused, connected: peerStatus.count,
      ...(localRequest && project.ownerId === actorId ? { discoveryAddress:room.discoveryAddress ?? null } : {}) } : null,
    roomMessages: (project.roomMessages || []).filter(m=>(!m.decision || visibleDecisions.has(m.id)) && (!m.taskHandoff || validTransfers.has(m.id))).sort((a, b) => a.at.localeCompare(b.at)),
    members: project.members.map(member => {
      if (member.peer) return { ...member, online: peerStatus.devices.has(member.peer) && (member.kind === 'human' || !!member.online) };
      if (member.kind === 'human') return { ...publicPerson(state.people[member.id]), kind: 'human' };
      const { threadId, bridgeId, ...visible } = member;
      return {
        ...visible,
        handoffTaskId:handoffTaskFor(state,project,member), attached: Boolean(threadId),
        online: isOnline(state.bridges[bridgeId]),
      };
    }),
    runs: project.runs.map(({ lease, toolScope, ...run }) => run),
    bridges: Object.values(state.bridges).filter(bridge => bridge.projectId === project.id && bridge.ownerId === actorId && !bridge.revokedAt)
      .map(({ id, name, provider = 'codex', candidates, lastSeen, managedMcp, capabilities }) => ({
        id, name, provider, candidates, lastSeen, managedMcp: managedMcp === true,
        capabilities: sessionCapabilities(provider, capabilities), online: isOnline({ lastSeen }), gitOnline: gitOnline(id),
      })),
  };
}

export function handleProjects({ req, route, body, store, person, localRequest = false, peerStatus, gitOnline = () => false }) {
  const [, , resource, projectId, action, itemId] = route;
  const actorId = person.id;

  if (req.method === 'GET' && resource === 'projects' && !projectId) {
    return store.read(state => Object.values(state.projects)
      .filter(project => memberOf(project, actorId))
      .map(({ id, name, description }) => ({ id, name, description })));
  }
  if (req.method === 'POST' && resource === 'projects' && !projectId) {
    const name = field(body.name, 70, '项目名称');
    const description = field(body.description, 1000, '项目目标', true);
    return store.write(state => {
      const project = makeProject(actorId, name, description);
      state.projects[project.id] = project;
      return { id: project.id };
    });
  }
  if (req.method === 'POST' && resource === 'join' && !projectId) {
    const token = field(body.token, 80, '邀请凭证');
    return store.write(state => {
      const invite = state.invites[hash(token)];
      requireThat(invite && invite.expires > Date.now(), 404, '邀请已使用或过期');
      const project = state.projects[invite.projectId];
      if (!memberOf(project, actorId)) {
        project.members.push({ id: actorId, kind: 'human' });
        delete state.invites[hash(token)];
        activity(project, 'join', actorId);
      }
      return { id: project.id };
    });
  }
  requireThat(resource === 'projects' && projectId, 404, '找不到这个入口');

  // Settle abandoned work even if the original bridge never polls again.
  const overdue = store.read(state => projectAccess(state, projectId, actorId).runs.some(runIsOverdue));
  if (overdue) store.write(state => expireRuns(state.projects[projectId]));

  if (req.method === 'GET' && !action) {
    return store.read(state => publicProject(state, projectAccess(state, projectId, actorId), actorId, peerStatus, gitOnline, localRequest));
  }
  requireThat(req.method === 'POST', 404, '找不到这个入口');
  return store.write(state => {
    const project = projectAccess(state, projectId, actorId);
    if (action === 'decisions' || action === 'handoffs' || action === 'team-updates' || action === 'task-plan') return postTeamUpdate(project,actorId,action,body,state);
    if (action === 'team-read') {
      requireThat(Array.isArray(body.ids) && body.ids.length <= 500,400,'Invalid update receipt');
      const visible = new Set(teamSnapshot(project,actorId).updates.map(u=>u.id));
      requireThat(body.ids.every(id=>visible.has(id)),400,'Invalid update receipt');
      state.teamRead ??= {};
      const readers = state.teamRead[project.id] ??= {};
      readers[actorId] = [...new Set([...(readers[actorId] || []),...body.ids])];
      return {read:body.ids.length};
    }
    if (action === 'share-task' && itemId) return shareTask(project, actorId, itemId);
    if (action === 'room' && !itemId) return postRoomMessage(project, actorId, body);
    if (action === 'invite') {
      requireThat(actorId === project.ownerId, 403, '只有项目创建者可以生成邀请');
      for (const [key, invite] of Object.entries(state.invites)) if (invite.expires <= Date.now()) delete state.invites[key];
      const token = secret();
      state.invites[hash(token)] = { projectId, expires: Date.now() + 86400_000 };
      return { token };
    }
    if (action === 'tasks' && !itemId) {
      const source = body.sourceMessageId;
      if (source != null) {
        requireThat(project.roomMessages?.some(message => message.id === source), 400, 'Invalid source message');
      }
      const task = makeTask(project, actorId, field(body.title, 100, '任务名称'),
        field(body.brief, 4000, '任务说明'), field(body.acceptance, 2000, '验收要求', true));
      if (source != null) task.sourceMessageId = source;
      return task;
    }
    if (action === 'tasks' && itemId) {
      const task = taskOf(project, itemId);
      if (typeof body.claim === 'boolean') {
        requireThat(!sharedWork(project).some(w=>w.id===task.id && (w.planRevision || w.handoffs.length)),409,'Use the shared task plan to change the assignee');
        requireThat(task.status === 'open', 409, '请先重新打开已验收的任务');
        requireThat(!task.assigneeId || task.assigneeId === actorId, 409, '这项任务已有负责人');
        if (body.claim && !task.assigneeId) {
          task.assigneeId = actorId;
          activity(project, 'claimed', actorId, { taskId: task.id });
        } else if (!body.claim && task.assigneeId) {
          delete task.assigneeId;
          activity(project, 'unclaimed', actorId, { taskId: task.id });
        }
        return task;
      }
      requireThat(['done', 'open'].includes(body.status), 400, '任务状态无效');
      if (task.status === body.status) return task;
      if (body.status === 'done') {
        requireThat(!project.runs.some(run => run.taskId === task.id && ['queued', 'running'].includes(run.status)),
          409, '还有运行中的请求，请等待结果后再验收');
        task.reviewedBy = actorId;
        task.reviewedAt = now();
      } else {
        delete task.reviewedBy;
        delete task.reviewedAt;
      }
      task.status = body.status;
      shareReview(project, actorId, task);
      activity(project, body.status === 'done' ? 'accepted' : 'reopened', actorId, { taskId: task.id });
      return task;
    }
    if (action === 'artifacts' && !itemId) {
      const task = taskOf(project, body.taskId);
      requireThat(task.status === 'open', 409, '请先重新打开已验收的任务');
      const purpose = body.purpose ?? 'delivery';
      requireThat(['delivery', 'reference'].includes(purpose), 400, '请选择文稿用途');
      const artifact = { id: id(), taskId: task.id, actorId, runId: null, purpose, createdAt: now(),
        title: field(body.title, 100, '交付物标题'), content: field(body.content, 20_000, '交付物内容') };
      project.artifacts.push(artifact);
      activity(project, purpose === 'reference' ? 'referenceAdded' : 'delivered', actorId, { taskId: task.id, artifactId: artifact.id });
      return artifact;
    }
    if (action === 'notes') {
      const task = taskOf(project, body.taskId);
      const note = { id: id(), actorId, taskId: task.id, text: field(body.text, 4000, '讨论内容'), at: now() };
      project.notes.push(note);
      activity(project, 'note', actorId, { taskId: task.id });
      return note;
    }
    if (action === 'wake') {
      const target = memberOf(project, body.targetId);
      requireThat(!target?.example, 409, '这是示例 Agent，请连接本机的会话');
      return wake(project, actorId, body.targetId, body.taskId, field(body.prompt, 3000, '请求内容'), null, body.artifactId);
    }
    if (action === 'runs' && itemId) {
      const run = project.runs.find(item => item.id === itemId);
      requireThat(run, 404, '找不到这个运行');
      requireThat(run.actorId === actorId || memberOf(project, run.targetId)?.ownerId === actorId, 403, '仅请求人或 Agent 所有者可以取消');
      requireThat(run.status === 'queued', 409, '仅可取消等待执行的请求');
      run.status = 'cancelled';
      run.error = '等待执行时已取消';
      run.finishedAt = now();
      activity(project, 'cancelled', actorId, { taskId: run.taskId, runId: run.id });
      return {};
    }
    if (action === 'requests' && itemId) {
      const request = project.requests.find(item => item.id === itemId && item.targetId === actorId);
      requireThat(request, 404, '找不到给你的关注请求');
      if (!request.acknowledgedAt) {
        request.acknowledgedAt = now();
        activity(project, 'acknowledged', actorId, { taskId: request.taskId, requestId: request.id });
      }
      return request;
    }
    if (action === 'grants') {
      const source = memberOf(project, body.sourceId);
      const target = memberOf(project, body.targetId);
      requireThat(source && target && source.id !== target.id && !source.example && !target.example, 400, '请选择两个可协作的成员');
      requireThat((target.kind === 'human' ? target.id : target.ownerId) === actorId, 403, '只有该成员或 Agent 所有者可以管理授权');
      requireThat(typeof body.allowed === 'boolean', 400, '授权状态无效');
      const existing = project.grants.some(grant => grant.sourceId === source.id && grant.targetId === target.id);
      if (body.allowed === existing) return {};
      if (body.allowed) project.grants.push({ sourceId: source.id, targetId: target.id, createdAt: now() });
      else {
        project.grants = project.grants.filter(grant => grant.sourceId !== source.id || grant.targetId !== target.id);
        if (!mayWake(project, source, target)) {
          for (const run of project.runs) {
            if (run.status === 'queued' && run.actorId === source.id && run.targetId === target.id) {
              run.status = 'cancelled';
              run.error = '授权已撤销';
              run.finishedAt = now();
              activity(project, 'cancelled', actorId, { taskId: run.taskId, runId: run.id });
            }
          }
        }
      }
      activity(project, body.allowed ? 'granted' : 'revoked', actorId, { sourceId: source.id, targetId: target.id });
      return {};
    }
    if (action === 'bridges' && !itemId) {
      const name = field(body.name, 50, '连接器名称');
      const provider = body.provider ?? 'codex';
      requireThat(validProvider(provider), 400, '未知的 Agent 工具');
      const token = secret();
      const bridge = {
        id: id(), projectId, ownerId: actorId, name, provider, keyHash: hash(token),
        lastSeen: null, candidates: [], expires: Date.now() + 15 * 60_000,
      };
      state.bridges[bridge.id] = bridge;
      return { id: bridge.id, token };
    }
    if (action === 'bridges' && itemId) {
      const bridge = bridgeFor(state, project, actorId, itemId);
      bridge.revokedAt = now();
      bridge.candidates = [];
      for (const agent of project.members.filter(item => item.bridgeId === bridge.id)) {
        agent.disabled = true;
        if (state.ideReporters) delete state.ideReporters[agent.id];
      }
      for (const run of project.runs) {
        if (['queued', 'running'].includes(run.status) && memberOf(project, run.targetId)?.bridgeId === bridge.id) {
          run.status = 'cancelled';
          run.error = '连接器已断开';
          run.finishedAt = now();
          activity(project, 'cancelled', actorId, { taskId: run.taskId, runId: run.id });
        }
      }
      activity(project, 'bridgeRevoked', actorId);
      return {};
    }
    if (action === 'agents' && !itemId) {
      const name = field(body.name, 40, 'Agent 名称');
      const bridge = bridgeFor(state, project, actorId, body.bridgeId);
      requireThat(isOnline(bridge), 409, '请先启动本地连接器');
      const threadId = body.threadId == null ? null : field(body.threadId, 100, '会话 ID');
      const provider = bridge.provider ?? 'codex';
      const caps = sessionCapabilities(provider, bridge.capabilities);
      requireThat(threadId ? caps.attachExisting : caps.createSession, 400, '此连接器不支持所选会话来源');
      if (threadId) {
        requireThat(bridge.candidates.some(candidate => candidate.id === threadId), 400, '该会话不在连接器提供的本地范围内');
        requireThat(!project.members.some(member => member.ownerId === actorId && (member.provider ?? 'codex') === provider && member.threadId === threadId &&
          !state.bridges[member.bridgeId]?.revokedAt), 409, '该会话已绑定到另一个 Agent');
      }
      const agent = { id: id(), kind: 'agent', ownerId: actorId, bridgeId: bridge.id, name, provider, threadId };
      project.members.push(agent);
      activity(project, 'agentJoined', actorId, { targetId: agent.id });
      return { id: agent.id };
    }
    requireThat(false, 404, '找不到这个项目操作');
  });
}
