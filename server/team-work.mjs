import { field, hash, id, memberOf, now, requireThat } from './store.mjs';
import {handoffData,handoffRecipient} from './task-handoffs.mjs';
import { reportKinds, sharedWork } from './shared-reports.mjs';

const phases = { confirm:'confirmed', decline:'declined', reopen:'open' };
const feedback = ['support', 'concern', 'comment'];
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function refs(values, convert) {
  requireThat(Array.isArray(values) && values.length <= 8, 400, 'Invalid references');
  const result = values.map(convert);
  requireThat(result.every(Boolean) && new Set(result).size === result.length, 400, 'Invalid references');
  return result;
}

// Keep only explicitly shared fields, whether this event originated in HTTP or on a peer.
export function decisionData(data, ref) {
  if (data.kind === 'propose') {
    const ownerId = ref(data.ownerId);
    requireThat(ownerId, 400, 'Select a decision owner');
    return {kind:'propose', title:field(data.title,120,'Title'), ownerId,
      scope:field(data.scope,300,'Scope',true), sourceId:ref(data.sourceId) || null, taskIds:refs(data.taskIds,ref)};
  }
  requireThat(feedback.includes(data.kind) || Object.hasOwn(phases,data.kind), 400, 'Invalid decision action');
  const decisionId = ref(data.decisionId), revision = ref(data.revision);
  requireThat(decisionId && revision, 400, 'Invalid decision reference');
  return {kind:data.kind, decisionId, revision};
}

export function projectDecisions(project) {
  const messages = project.roomMessages || [];
  const proposals = new Map();
  const acceptedEvents = new Set();
  const linkedReplies = new Map();
  for (const m of messages) {
    const d = m.decision;
    if (d?.kind !== 'propose' || memberOf(project,d.ownerId)?.kind !== 'human') continue;
    proposals.set(m.id,{id:m.id, title:d.title, ownerId:d.ownerId, scope:d.scope, taskIds:d.taskIds, sourceId:d.sourceId,
      authorId:m.actorId, proposal:m.text, at:m.at, revision:m.id, state:'open', outcome:null, history:[]});
    acceptedEvents.add(m.id);
  }
  // Only the designated person's device can advance a revision. Its events retain issuing order across peers.
  const revisionsByDecision = new Map([...proposals.keys()].map(key => [key,key]));
  const positions = new Map([...proposals.keys()].map(key => [key,0]));
  for (const m of messages) {
    const d = m.decision;
    if (!d || !Object.hasOwn(phases,d.kind)) continue;
    const item = proposals.get(d.decisionId);
    if (!item || item.ownerId !== m.actorId || d.revision !== item.revision || (d.kind === 'reopen') !== (item.state !== 'open')) continue;
    positions.set(m.id,positions.get(item.revision)+1);
    item.state = phases[d.kind];
    item.revision = m.id;
    item.outcome = d.kind === 'reopen' ? null : m.text;
    if (d.kind === 'reopen') revisionsByDecision.set(m.id,item.id);
    acceptedEvents.add(m.id);
  }
  // A third device can receive someone's reply before it sees the proposal or its reopening.

  for (const m of messages) {
    const d = m.decision;
    if (!d && m.replyTo && !m.targetId && memberOf(project,m.actorId)?.kind === 'agent') {
      const decisionId = revisionsByDecision.get(m.replyTo);
      const item = proposals.get(decisionId);
      if (item) {
        item.history.push({id:m.id,actorId:m.actorId,at:m.at,kind:'comment',text:m.text,revision:m.replyTo});
        linkedReplies.set(m.id,decisionId);
        acceptedEvents.add(m.id);
      }
      continue;
    }
    if (!d || d.kind === 'propose') continue;
    const item = proposals.get(d.decisionId);
    if (!item) continue;
    if (feedback.includes(d.kind) && revisionsByDecision.get(d.revision) === item.id) acceptedEvents.add(m.id);
    if (acceptedEvents.has(m.id)) item.history.push({id:m.id, actorId:m.actorId, at:m.at, kind:d.kind, text:m.text, revision:d.revision});
  }
  for (const item of proposals.values()) {
    item.history.sort((a,b)=>positions.get(a.revision)-positions.get(b.revision) ||
      Number(!feedback.includes(a.kind))-Number(!feedback.includes(b.kind)) ||
      a.at.localeCompare(b.at) || a.id.slice(-36).localeCompare(b.id.slice(-36)));
  }
  return {items:[...proposals.values()], acceptedEvents, linkedReplies};
}

export function teamSnapshot(project, actorId, readIds = [], work = sharedWork(project)) {
  const read = new Set(readIds);
  const {items, acceptedEvents, linkedReplies} = projectDecisions(project);
  const handoffEvents = new Map();
  for(const w of work)for(const h of w.handoffs){
    handoffEvents.set(h.id,{kind:'offered',taskId:w.id,to:h.to});
    if(h.receipt)handoffEvents.set(h.receipt,{kind:h.state,taskId:w.id,to:h.state==='withdrawn'?h.to:h.from});
  }
  const updates = [];
  for (const m of project.roomMessages || []) {
    const report = m.report || m.humanUpdate;
    const transfer=handoffEvents.get(m.id);
    const kind = m.taskHandoff ? transfer?.kind : m.decision ? (acceptedEvents.has(m.id) && m.decision.kind) :
      (linkedReplies.has(m.id) && 'comment') || report?.kind || (m.taskPlan ? 'scheduled' : m.taskReview ? (m.taskReview.accepted ? 'accepted' : 'reopened') : m.taskShare && 'shared');
    if (!kind) continue;
    const decisionId = m.decision ? (m.decision.decisionId || m.id) : linkedReplies.get(m.id);
    updates.push({id:m.id, unread:m.actorId !== actorId && !read.has(m.id), kind, actorId:m.actorId, at:m.at, text:m.text,
      decisionId, due:m.taskPlan?.due, taskId:transfer?.taskId || report?.taskId || m.taskShare?.taskId || m.taskReview?.taskId || m.taskPlan?.taskId,
      mentionIds:transfer ? [transfer.to] : report?.mentionIds || (m.taskPlan?.assigneeId ? [m.taskPlan.assigneeId] : [])});
  }
  return {decisions:items, updates:updates.reverse(), unread:updates.filter(u => u.unread).length};
}

export function dueDate(value) {
  if (value == null || value === '') return '';
  requireThat(typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value),400,'Invalid due date');
  const d = new Date(value+'T00:00:00Z');
  requireThat(Number.isFinite(d.valueOf()) && d.toISOString().slice(0,10) === value,400,'Invalid due date');
  return value;
}

export function postTeamUpdate(project, actorId, action, body, state) {
  const actor = memberOf(project,actorId);
  requireThat(actor?.kind === 'human' || (actor?.kind === 'agent' && (action === 'handoffs' || action === 'decisions' && body.kind === 'propose')),
    403,'Only project members can perform this action');
  const requestId = body.requestId;
  requireThat(typeof requestId === 'string' && uuid.test(requestId),400,'Invalid request ID');
  const messages = project.roomMessages ??= [];
  const previous = messages.find(m => !m.peer && m.actorId === actorId && m.teamRequestId === requestId);
  const fingerprint = hash(action + JSON.stringify(body,Object.keys(body).sort()));
  if (previous) {
    requireThat(previous.teamFingerprint === fingerprint,409,'Request ID already used');
    return {id:previous.id};
  }
  const m = {id:id(), actorId, at:now(), text:action==='task-plan' ? '' : field(body.text,2000,'Update'), teamRequestId:requestId, teamFingerprint:fingerprint};
  if (action === 'decisions') {
    const d = decisionData(body, value => {
      requireThat(value == null || typeof value === 'string' && value.length < 100,400,'Invalid reference');
      return value;
    });
    if (d.kind === 'propose') {
      requireThat(memberOf(project,d.ownerId)?.kind === 'human',400,'Select a decision owner');
      requireThat(!d.sourceId || messages.some(m => m.id === d.sourceId),400,'Unknown source message');
      const tasks = sharedWork(project);
      requireThat(d.taskIds.every(key => tasks.some(task => task.id === key)),400,'Select shared tasks');
    } else {
      const item = projectDecisions(project).items.find(item => item.id === d.decisionId);
      requireThat(item,404,'Decision not found');
      if (!feedback.includes(d.kind)) requireThat(item.ownerId === actorId,403,'Only the decision owner can resolve or reopen this proposal');
      requireThat(item.revision === d.revision && (d.kind === 'reopen') === (item.state !== 'open'),409,'Decision changed. Review the current version.');
    }
    m.decision = d;
  } else if(action==='handoffs'){
    const work=sharedWork(project).find(w=>w.id===body.taskId);
    requireThat(work,404,'Shared task not found');
    requireThat(!work.accepted && work.handoffRevision===body.revision && work.handoffBase===body.base,409,'Handoff changed. Reopen the task.');
    const h=handoffData({...body,shareMessageId:work.shareMessageId},v=>{
      requireThat(v==null||typeof v==='string'&&v.length<=100,400,'Invalid handoff reference');
      return v;
    });
    if(h.kind==='offer'){
      requireThat(!work.pendingHandoff,409,'A handoff is awaiting a response');
      requireThat(actorId===(work.assigneeId||work.publishedBy),403,'Only the current owner can offer a handoff');
      requireThat(h.to!==actorId && handoffRecipient(state,project,memberOf(project,h.to),work.id),400,'Choose another teammate');
      if(actor.kind==='agent' && !h.sourceId){
        const received=work.handoffs.findLast(row=>row.base===work.handoffBase && row.state==='taken' && row.to===actorId);
        h.sourceId=received?.sourceId||null;
      }
      requireThat(!h.sourceId || messages.some(r=>r.id===h.sourceId),400,'Unknown source message');
    }else if(h.kind==='withdraw'){
      requireThat(work.pendingHandoff?.from===actorId,403,'Only the sender can withdraw this handoff');
    }else{
      requireThat(work.pendingHandoff?.to===actorId,403,'Only the named recipient can answer this handoff');
    }
    m.taskHandoff=h;
  } else if (action === 'task-plan') {
    const work = sharedWork(project).find(w => w.id === body.taskId);
    requireThat(work && work.publishedBy === actorId && !work.id.includes('.'),403,'Only the task publisher can schedule it');
    requireThat(!work.accepted && body.revision === (work.planRevision || work.shareMessageId),409,'Task plan has changed');
    const assignee = body.assigneeId ? memberOf(project,body.assigneeId) : null;
    requireThat(!body.assigneeId || assignee?.kind==='human' || assignee?.kind==='agent' && work.assigneeId===assignee.id,400,'Invalid assignee');
    const task = project.tasks.find(t=>t.id===work.id);
    requireThat(task,404,'找不到这个任务');
    const due = dueDate(body.due);
    task.assigneeId = assignee?.id || null;
    m.text = task.title;
    m.taskPlan = {taskId:work.id,shareMessageId:work.shareMessageId,revision:body.revision,assigneeId:task.assigneeId,due};
  } else {
    const work = sharedWork(project).find(w => w.id === body.taskId);
    requireThat(work && !work.accepted && body.cycleId === work.cycleId,409,'Review the current shared task before posting');
    requireThat(reportKinds.includes(body.kind),400,'Invalid task status');
    const mentionIds = refs(body.mentionIds || [], value => memberOf(project,value)?.kind === 'human' && value);
    m.humanUpdate = {kind:body.kind, taskId:work.id, shareMessageId:work.shareMessageId, cycleId:work.cycleId, mentionIds};
  }
  messages.push(m);
  return {id:m.id};
}
