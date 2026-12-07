import {handoffProjection} from './task-handoffs.mjs';

export const reportKinds = ['progress', 'blocked', 'ready'];

export function sharedWork(project) {
  const messages = project.roomMessages ?? [];
  const tasks = new Map();
  const kindsByTask = new Map();
  for (const message of messages) {
    const share = message.taskShare;
    if (!share || tasks.has(share.taskId)) continue;
    tasks.set(share.taskId, { id: share.taskId, title: share.title, publishedBy: message.actorId,
      shareMessageId: message.id, cycleId: message.id, accepted: false, kind: 'open', reports: [] });
    kindsByTask.set(share.taskId, new Map());
  }
  for (const m of messages) {
    const plan = m.taskPlan, task = plan && tasks.get(plan.taskId);
    if (!task || m.actorId !== task.publishedBy || plan.shareMessageId !== task.shareMessageId ||
        plan.revision !== (task.planRevision || task.shareMessageId)) continue;
    Object.assign(task,{planRevision:m.id,assigneeId:plan.assigneeId,due:plan.due});
  }
  for (const message of messages) {
    const review = message.taskReview;
    const task = review && tasks.get(review.taskId);
    if (!task || review.shareMessageId !== task.shareMessageId || review.accepted === task.accepted) continue;
    task.accepted = review.accepted;
    task.reviewedBy = message.actorId;
    task.reviewedAt = message.at;
    if (!review.accepted) task.cycleId = message.id;
  }
  // Each device's messages arrive in issuing order. A different device can deliver its report before the share.
  for (const message of messages) {
    const report = message.report || message.humanUpdate;
    const task = report && tasks.get(report.taskId);
    if (!task || report.shareMessageId !== task.shareMessageId) continue;
    task.reports.push({ messageId: message.id, agentId: message.actorId, kind: report.kind,
      text: message.text, at: message.at, mentionIds: report.mentionIds, cycleId: report.cycleId || report.shareMessageId });
    if ((report.cycleId || report.shareMessageId) === task.cycleId) kindsByTask.get(task.id).set(message.actorId, task.reports.at(-1));
  }
  for (const task of tasks.values()) {
    task.activeReports = [...kindsByTask.get(task.id).values()];
    const kinds = new Set(task.activeReports.map(report => report.kind));
    if (kinds.size) task.kind = kinds.has('blocked') ? 'blocked' : kinds.has('progress') ? 'progress' : 'ready';
    task.reports.sort((a,b) => a.at.localeCompare(b.at) || a.messageId.slice(-36).localeCompare(b.messageId.slice(-36)));
  }
  handoffProjection(project,tasks);
  return [...tasks.values()].sort((a,b) => a.title.localeCompare(b.title) || a.id.slice(-36).localeCompare(b.id.slice(-36)));
}
