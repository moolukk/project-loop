import {handoffData,handoffTaskFor} from './task-handoffs.mjs';
import { decisionData, dueDate } from './team-work.mjs';
import { hash, makeProject, mayWake, memberOf, projectAccess, queueRoomRun, requireThat, secret, field } from './store.mjs';
import { reportKinds } from './shared-reports.mjs';
import { validProvider } from '../shared/providers.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const deviceKey = /^[A-Za-z0-9_-]{43}$/;
const wireId = (device, id) => id && (id.includes('.') ? id : device + '.' + id);

function localId(device, ref) {
  if (ref == null) return null;
  const parts = typeof ref === 'string' ? ref.split('.') : [];
  const [issuer, raw] = parts;
  requireThat(parts.length === 2 && deviceKey.test(issuer) && uuid.test(raw), 400, '无效的群成员或消息标识');
  return issuer === device ? raw : ref;
}

export function inviteDevice(store, projectId, personId) {
  return store.write(state => {
    const project = projectAccess(state, projectId, personId);
    requireThat(project.ownerId === personId, 403, '需要本机项目所有者生成群码');
    const rooms = state.peerRooms ??= {};
    const room = rooms[projectId] ??= { key: secret(), seed: secret() };
    room.paused = false;
    return { code: ['loop1', projectId, room.key, Buffer.from(project.name).toString('base64url')].join('.') };
  });
}

export function joinDevice(store, personId, code) {
  const [prefix, projectId, key, encodedName, ...extra] = field(code, 650, '群码').split('.');
  requireThat(prefix === 'loop1' && uuid.test(projectId) && deviceKey.test(key) && encodedName && !extra.length, 400, '群码无效，请完整复制');
  const name = field(Buffer.from(encodedName, 'base64url').toString(), 70, '项目名称');
  return store.write(state => {
    const rooms = state.peerRooms ??= {};
    if (state.projects[projectId]) {
      projectAccess(state, projectId, personId);
      requireThat(rooms[projectId]?.key === key, 409, '本机项目与群码不匹配');
      requireThat(!rooms[projectId].paused || state.projects[projectId].ownerId === personId, 403, '需要本机项目所有者恢复连接');
      rooms[projectId].paused = false;
    } else {
      state.projects[projectId] = { ...makeProject(personId, name, ''), id: projectId };
      rooms[projectId] = { key, seed: secret() };
    }
    return { id: projectId };
  });
}

export function localRoster(state, project, device, remote) {
  const members = project.members.filter(m => !m.peer && !m.example).map(m => {
    if (m.kind === 'human') return { id: m.id, kind: 'human', name: state.people[m.id].name };
    const bridge = state.bridges[m.bridgeId];
    return { id: m.id, kind: 'agent', provider: m.provider ?? 'codex', name: m.name, ownerId: m.ownerId, disabled: !!m.disabled,
      handoffTaskId:wireId(device,handoffTaskFor(state,project,m)), attached: !!m.threadId, online: !!bridge && !bridge.revokedAt && Date.now() - Date.parse(bridge.lastSeen) < 20000 };
  });
  const agents = new Set(members.filter(m => m.kind === 'agent').map(m => m.id));
  const grants = project.grants.filter(g => agents.has(g.targetId) && g.sourceId.startsWith(remote + '.'))
    .map(g => ({ source: wireId(device, g.sourceId), agent: g.targetId }));
  return { members, grants };
}

export function importRoster(project, device, remote, data) {
  requireThat(Array.isArray(data.members) && data.members.length <= 1000 && Array.isArray(data.grants) && data.grants.length <= 10000, 400, '成员列表无效');
  const members = new Map();
  for (const row of data.members) {
    requireThat(uuid.test(row.id) && ['human','agent'].includes(row.kind) && !members.has(row.id), 400, '成员无效');
    const entry = { id: wireId(remote, row.id), peer: remote, kind: row.kind, name: field(row.name, 160, '成员名称') };
    if (row.kind === 'agent') {
      requireThat(uuid.test(row.ownerId), 400, 'Agent 所有者无效');
      const provider = row.provider ?? 'codex';
      requireThat(validProvider(provider), 400, '未知的 Agent 工具');
      Object.assign(entry, { provider, ownerId: wireId(remote, row.ownerId), disabled: !!row.disabled, handoffTaskId:localId(device,row.handoffTaskId), attached: !!row.attached, online: !!row.online });
    }
    members.set(row.id, entry);
  }
  for (const member of members.values()) {
    if (member.kind === 'agent') requireThat(members.get(member.ownerId.split('.')[1])?.kind === 'human' && member.ownerId.startsWith(remote + '.'), 400, 'Agent 所有者无效');
    const prev = memberOf(project, member.id);
    requireThat(!prev || (prev.peer === remote && prev.kind === member.kind && prev.ownerId === member.ownerId), 400, '成员身份冲突');
    if (prev) Object.assign(prev, member);
    else project.members.push(member);
  }
  project.grants = project.grants.filter(g => !g.targetId.startsWith(remote + '.'));
  for (const grant of data.grants) {
    const sourceId = localId(device, grant.source);
    requireThat(grant.source.startsWith(device + '.') && members.get(grant.agent)?.kind === 'agent', 400, '授权无效');
    if (memberOf(project, sourceId)) project.grants.push({ sourceId, targetId: wireId(remote, grant.agent) });
  }
}

export function localMessage(m, device) {
  const wire = { id: m.id, author: m.actorId, at: m.at, text: m.text, target: wireId(device, m.targetId), reply: wireId(device, m.replyTo) };
  if (m.taskShare) wire.taskShare = { taskId: wireId(device, m.taskShare.taskId), title: m.taskShare.title };
  if (m.taskHandoff) wire.taskHandoff = handoffData(m.taskHandoff,ref=>wireId(device,ref));
  if (m.taskPlan) wire.taskPlan = {taskId:wireId(device,m.taskPlan.taskId),shareMessageId:wireId(device,m.taskPlan.shareMessageId),
    revision:wireId(device,m.taskPlan.revision),assigneeId:wireId(device,m.taskPlan.assigneeId),due:m.taskPlan.due};
  if (m.taskReview) wire.taskReview = { taskId: wireId(device, m.taskReview.taskId),
    shareMessageId: wireId(device, m.taskReview.shareMessageId), accepted: m.taskReview.accepted,
    ...(Object.hasOwn(m.taskReview,'resumeOwner')?{resumeOwner:wireId(device,m.taskReview.resumeOwner)}:{}) };
  if (m.decision) wire.decision = decisionData(m.decision, ref => wireId(device,ref));
  const update = m.report || m.humanUpdate;
  if (update) wire[m.report ? 'report' : 'humanUpdate'] = { kind:update.kind, taskId:wireId(device,update.taskId),
    shareMessageId:wireId(device,update.shareMessageId), cycleId:wireId(device,update.cycleId), mentionIds:update.mentionIds.map(ref => wireId(device,ref)) };
  return wire;
}

export function importMessage(project, device, remote, data) {
  requireThat(uuid.test(data.id) && uuid.test(data.author) && typeof data.at === 'string' && Number.isFinite(Date.parse(data.at)), 400, '群消息无效');
  const id = wireId(remote, data.id);
  const messages = project.roomMessages ??= [];
  if (messages.some(m => m.id === id)) return;
  const author = memberOf(project, wireId(remote, data.author));
  requireThat(author?.peer === remote, 400, '群消息作者无效');
  const text = field(data.text, author.kind === 'agent' ? 20000 : 4000, '群消息');
  const targetId = localId(device, data.target);
  const message = { id, peer: remote, actorId: author.id, at: new Date(data.at).toISOString(), text, targetId, replyTo: localId(device, data.reply) };
  const updates = [data.taskShare, data.taskReview, data.report, data.humanUpdate, data.decision, data.taskPlan, data.taskHandoff].filter(Boolean);
  if (updates.length) {
    requireThat(!targetId && !message.replyTo && updates.length === 1, 400, 'Invalid project update');
    if (data.decision) {
      requireThat(author.kind === 'human' || data.decision.kind === 'propose',400,'Invalid decision author');
      message.decision = decisionData(data.decision, ref => localId(device,ref));
    } else if(data.taskHandoff){
      message.taskHandoff = handoffData(data.taskHandoff,ref=>localId(device,ref));
    } else if (data.taskPlan) {
      const p = data.taskPlan, taskId = localId(device,p.taskId), shareMessageId = localId(device,p.shareMessageId), revision = localId(device,p.revision);
      requireThat(author.kind==='human' && [taskId,shareMessageId,revision].every(ref=>ref?.startsWith(remote+'.')),400,'Invalid task plan');
      const share = messages.find(m=>m.id===shareMessageId && m.taskShare?.taskId===taskId);
      requireThat(share?.actorId===author.id,400,'Invalid task publisher');
      const assigneeId = localId(device,p.assigneeId);
      const assignee = assigneeId && memberOf(project,assigneeId);
      requireThat(!assigneeId || (assignee ? ['human','agent'].includes(assignee.kind) : assigneeId.includes('.') && !assigneeId.startsWith(remote+'.')),400,'Invalid assignee');
      message.taskPlan = {taskId,shareMessageId,revision,assigneeId,due:dueDate(p.due)};
    } else if (data.taskShare) {
      const taskId = localId(device, data.taskShare.taskId);
      requireThat(author.kind === 'human' && taskId?.startsWith(remote + '.'), 400, 'Invalid task publisher');
      message.taskShare = { taskId, title: field(data.taskShare.title, 100, '任务名称') };
    } else if (data.taskReview) {
      const review = data.taskReview;
      const taskId = localId(device, review.taskId), shareMessageId = localId(device, review.shareMessageId);
      requireThat(author.kind === 'human' && typeof review.accepted === 'boolean' && taskId?.startsWith(remote + '.')
        && shareMessageId?.startsWith(remote + '.'), 400, 'Invalid task review');
      message.taskReview = { taskId, shareMessageId, accepted: review.accepted,
        ...(Object.hasOwn(review,'resumeOwner')?{resumeOwner:localId(device,review.resumeOwner)}:{}) };
    } else {
      const report = data.report || data.humanUpdate;
      requireThat(author.kind === (data.report ? 'agent' : 'human') && reportKinds.includes(report.kind), 400, 'Invalid agent report');
      const taskId = localId(device, report.taskId), shareMessageId = localId(device, report.shareMessageId);
      const cycleId = localId(device, report.cycleId ?? report.shareMessageId);
      requireThat(!report.cycleId || report.taskId && report.cycleId.split('.')[0] === report.taskId.split('.')[0], 400, 'Invalid task cycle');
      requireThat(taskId ? shareMessageId && report.taskId.split('.')[0] === report.shareMessageId.split('.')[0]
        : !shareMessageId && report.kind === 'progress', 400, 'Invalid task reference');
      requireThat(Array.isArray(report.mentionIds) && report.mentionIds.length <= 16 &&
        new Set(report.mentionIds).size === report.mentionIds.length, 400, 'Invalid report mentions');
      const mentionIds = report.mentionIds.map(ref => {
        const personId = localId(device, ref);
        const member = memberOf(project, personId);
        // A third device's roster may still be in transit. Local and originating identities are already known.
        requireThat(member ? member.kind === 'human' : personId?.includes('.') && !personId.startsWith(remote + '.'), 400, 'Invalid report recipient');
        return personId;
      });
      message[data.report ? 'report' : 'humanUpdate'] = { kind: report.kind, taskId, shareMessageId, cycleId, mentionIds };
    }
  }
  const target = targetId && memberOf(project, targetId);
  if (targetId && !targetId.includes('.')) {
    if (author.kind === 'human' && target?.kind === 'agent' && !target.example && mayWake(project, author, target)) {
      queueRoomRun(project, message);
    } else message.delivery = 'denied';
  }
  messages.push(message);
}
