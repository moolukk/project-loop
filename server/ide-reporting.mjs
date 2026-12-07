import {handoffRecipient} from './task-handoffs.mjs';
import { postTeamUpdate, projectDecisions } from './team-work.mjs';
import { fileURLToPath } from 'node:url';
import { field, hash, id, memberOf, now, projectAccess, requireThat, secret, taskOf } from './store.mjs';
import { reportKinds, sharedWork } from './shared-reports.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const installerPath = fileURLToPath(new URL('../scripts/install-reporter.mjs', import.meta.url));

function shellArgument(value) {
  const escaped = process.platform === 'win32'
    ? value.replace(/['\u2018\u2019\u201a\u201b]/gu, match => match + match)
    : value.replaceAll("'", "'\\''");
  return "'" + escaped + "'";
}

function checkFields(body, keys) {
  requireThat(Object.keys(body).every(key => keys.includes(key)), 400, 'Unexpected reporting field.');
}

function agentBinding(state, project, agentId, ownerId) {
  const agent = memberOf(project, agentId);
  const bridge = agent && state.bridges[agent.bridgeId];
  requireThat(agent?.kind === 'agent' && agent.ownerId === ownerId && !agent.peer && !agent.example
    && !agent.disabled && agent.threadId && bridge && !bridge.revokedAt && bridge.ownerId === ownerId
    && bridge.projectId === project.id, 403, 'An active pairing to your own local agent session is required.');
  return agent;
}

export function reporterSettings({req, store, projectId, origin, agentId, ownerId, body}) {
  const mutate = req.method === 'POST';
  requireThat(mutate || req.method === 'GET', 405, 'Unsupported reporting operation.');
  return store[mutate ? 'write' : 'read'](state => {
    const project = projectAccess(state, projectId, ownerId);
    const agent = agentBinding(state, project, agentId, ownerId);
    const grants = state.ideReporters;
    const existing = grants?.[agent.id];
    const current = existing?.sessionId === agent.threadId && existing.projectId === projectId ? existing : null;
    if (!mutate) return {enabled: !!current, taskId: current?.taskId ?? null,...(current?.allowHandoff?{allowHandoff:true}:{}),...(current?.allowDiscussion?{allowDiscussion:true}:{})};
    requireThat(typeof body.enabled === 'boolean', 400, 'Choose whether to enable reporting.');
    checkFields(body, body.enabled ? ['enabled','taskId','allowHandoff','allowDiscussion'] : ['enabled']);
    if (!body.enabled) {
      if (grants) delete grants[agent.id];
      return {enabled:false, taskId:null};
    }
    const taskId = body.taskId ?? null;
    requireThat(body.allowHandoff==null||typeof body.allowHandoff==='boolean',400,'Invalid handoff permission');
    requireThat(!body.allowHandoff||taskId,400,'Choose a shared task for handoffs');
    requireThat(body.allowDiscussion==null||typeof body.allowDiscussion==='boolean',400,'Invalid discussion permission');
    requireThat(!body.allowDiscussion||taskId,400,'Choose a shared task for discussions');
    if (taskId !== null) {
      const task = sharedWork(project).find(item => item.id === taskId);
      requireThat(task, 400, 'Choose a task shared with this project room.');
      requireThat(!task.accepted, 409, 'Reopen the shared task before assigning a reporter.');
    }
    const token = secret();
    (state.ideReporters ??= {})[agent.id] = {agentId:agent.id, projectId, ownerId, taskId,
      sessionId:agent.threadId,allowHandoff:body.allowHandoff===true,allowDiscussion:body.allowDiscussion===true,keyHash:hash(token)};
    const installerInvocation = `node ${shellArgument(installerPath)} --workspace . --profile ${shellArgument(agent.id)} --origin ${shellArgument(origin)}`;
    return {enabled:true, taskId, ...(body.allowHandoff?{allowHandoff:true}:{}), ...(body.allowDiscussion?{allowDiscussion:true}:{}), token, provider:agent.provider || 'codex', sessionId:agent.threadId, installerInvocation};
  });
}

export function shareTask(project, actorId, taskId) {
  const task = taskOf(project, taskId);
  const messages = project.roomMessages ??= [];
  const existing = messages.find(m => !m.peer && m.taskShare?.taskId === taskId);
  if (existing) return {messageId:existing.id, taskId};
  requireThat(task.status !== 'done', 409, 'Reopen the task before sharing it.');
  const message = {id:id(), at:now(), actorId, text:task.title, taskShare:{taskId, title:task.title}};
  messages.push(message);
  return {messageId:message.id, taskId};
}

export function shareReview(project, actorId, task) {
  const share = project.roomMessages?.find(m => !m.peer && m.taskShare?.taskId === task.id);
  if (share) project.roomMessages.push({id:id(), at:now(), actorId, text:task.title,
    taskReview:{taskId:task.id, shareMessageId:share.id, accepted:task.status === 'done',
      ...(task.status === 'done' ? {} : {resumeOwner:sharedWork(project).find(w=>w.id===task.id)?.assigneeId ?? null})}});
}

function discussionPage(project, state, item, afterId) {
  const lastIndex = afterId == null ? -1 : item.history.findIndex(view => view.id === afterId);
  requireThat(afterId == null || lastIndex >= 0, 400, 'Unknown discussion position.');
  const pageSize = 12;
  const views = item.history.slice(lastIndex + 1, lastIndex + 1 + pageSize);
  const authorName = id => state.people[id]?.name || memberOf(project,id)?.name || '—';
  const source = project.roomMessages.find(message => message.id === item.sourceId);
  return {
    id:item.id, revision:item.revision, state:item.state, title:item.title, scope:item.scope, proposal:item.proposal,
    author:authorName(item.authorId), owner:authorName(item.ownerId),
    source:source ? {author:authorName(source.actorId),text:source.text} : null,
    views:views.map(view => ({id:view.id,author:authorName(view.actorId),kind:view.kind,text:view.text})),
    after:lastIndex + 1 + views.length < item.history.length ? views.at(-1).id : null,
  };
}

function replyToDecision(project, agent, item, body) {
  requireThat(typeof body.eventId === 'string' && uuid.test(body.eventId), 400, 'A stable event UUID is required.');
  const text = field(body.text,2000,'Reply');
  const previous = project.roomMessages.find(message => !message.peer && message.actorId === agent.id && message.clientId === body.eventId);
  if (previous) {
    requireThat(previous.replyTo === body.revision && previous.text === text && item.history.some(view=>view.id===previous.id), 409, 'Request ID already used');
    return {messageId:previous.id};
  }
  requireThat(item.state === 'open' && item.revision === body.revision, 409, 'Decision changed. Review the current version.');
  const reply = {id:id(),actorId:agent.id,at:now(),text,clientId:body.eventId,replyTo:item.revision};
  project.roomMessages.push(reply);
  return {messageId:reply.id};
}

export function handleIdeReport({req, path, body, store}) {
  const context = path === '/worker/report/context';
  const discussion = path === '/worker/report/discussion';
  requireThat(req.method === 'POST' && (context || discussion || path === '/worker/report/publish'), 404, 'Unknown reporting operation.');
  const token = req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
  requireThat(token, 401, 'A reporter credential is required.');
  const digest = hash(token);
  return store[context || discussion ? 'read' : 'write'](state => {
    const grant = Object.values(state.ideReporters || {}).find(row => row.keyHash === digest);
    requireThat(grant, 401, 'Reporting permission has been revoked or rotated.');
    const project = projectAccess(state, grant.projectId, grant.ownerId);
    const agent = agentBinding(state, project, grant.agentId, grant.ownerId);
    requireThat(agent.threadId === grant.sessionId, 403, 'The paired agent session has changed.');
    const task = grant.taskId && sharedWork(project).find(item => item.id === grant.taskId);
    const humans = project.members.filter(member => member.kind === 'human' && !member.example && !member.disabled);
    const mayDiscuss = !!(grant.allowDiscussion && task && !task.accepted);
    const taskDecisions = () => task ? projectDecisions(project).items.filter(d=>d.taskIds.includes(task.id)) : [];
    if (discussion || (!context && body.kind === 'decision_reply')) {
      requireThat(mayDiscuss,403,'Decision discussion is not enabled for this task.');
      checkFields(body, discussion ? ['decisionId','after'] : ['decisionId','eventId','kind','revision','text']);
      const item=taskDecisions().find(d=>d.id===body.decisionId);
      requireThat(item,404,'Decision not found for this task.');
      return discussion ? discussionPage(project,state,item,body.after) : replyToDecision(project,agent,item,body);
    }
    if (context) {
      checkFields(body, []);
      const pending=task?.pendingHandoff,canWithdraw=pending?.from===agent.id,canOffer=task?.assigneeId===agent.id&&!pending;
      const handoff=grant.allowHandoff&&task&&!task.accepted&&(pending?.to===agent.id||canOffer||canWithdraw)?{
        base:task.handoffBase,revision:task.handoffRevision,
        ...(canOffer?{recipients:project.members.filter(m=>m.id!==agent.id&&handoffRecipient(state,project,m,task.id))
          .map(m=>({id:m.id,name:state.people[m.id]?.name??m.name}))}:canWithdraw?{withdraw:true,to:pending.to}:{
          from:pending.from,done:pending.done,next:pending.next,
          source:pending.sourceId?(project.roomMessages.find(m=>m.id===pending.sourceId)?.text||'').slice(0,1500):null})
      }:null;
      const decisions=taskDecisions();
      return {...(handoff?{handoff}:{}),...(mayDiscuss?{discussions:decisions.filter(d=>d.state==='open').map(({id,title,revision})=>({id,title,revision}))}:{}),project:{id:project.id, name:project.name}, agent:{id:agent.id, name:agent.name, provider:agent.provider || 'codex', sessionId:agent.threadId},
        taskId:grant.taskId, decisions:decisions.filter(d=>d.state==='confirmed')
          .map(({title,scope,outcome})=>({title,scope,outcome})), tasks:task ? [{id:task.id, title:task.title, kind:task.kind, accepted:task.accepted}] : [],
        teammates:humans.map(m => ({id:m.id, name:state.people[m.id]?.name ?? m.name}))};
    }
    if(['offer_handoff','take_handoff','decline_handoff','withdraw_handoff'].includes(body.kind)){
      checkFields(body,['eventId','kind','taskId','text','base','revision','to','next','sourceId']);
      requireThat(grant.allowHandoff && grant.taskId && body.taskId===grant.taskId,403,'Task handoff permission is required for this session.');
      const kind={offer_handoff:'offer',take_handoff:'take',decline_handoff:'pass',withdraw_handoff:'withdraw'}[body.kind];
      const result=postTeamUpdate(project,agent.id,'handoffs',{...body,kind,requestId:body.eventId},state);
      return {messageId:result.id};
    }
    if (body.kind === 'proposal') {
      checkFields(body,['eventId','kind','text','taskId','title','scope','ownerId']);
      requireThat(body.taskId === undefined || body.taskId === grant.taskId,403,'This task is outside the reporting grant.');
      const result = postTeamUpdate(project,agent.id,'decisions',{kind:'propose',requestId:body.eventId,title:body.title,
        text:body.text,scope:body.scope || '',ownerId:body.ownerId,taskIds:grant.taskId ? [grant.taskId] : []});
      return {messageId:result.id};
    }
    checkFields(body, ['eventId','kind','text','taskId','mentionIds']);
    requireThat(typeof body.eventId === 'string' && uuid.test(body.eventId), 400, 'A stable event UUID is required.');
    requireThat(reportKinds.includes(body.kind), 400, 'Unknown progress state.');
    const taskId = Object.hasOwn(body, 'taskId') ? body.taskId : grant.taskId;
    requireThat(taskId === grant.taskId, 403, 'This task is outside the reporting grant.');
    requireThat(taskId || body.kind === 'progress', 400, 'Choose a shared task before changing its state.');
    const text = field(body.text, 2000, '进度内容');
    const mentionIds = body.mentionIds ?? [];
    requireThat(Array.isArray(mentionIds) && mentionIds.length <= 12 && new Set(mentionIds).size === mentionIds.length
      && mentionIds.every(value => humans.some(m => m.id === value)), 400, 'Choose people in this project room.');
    const messages = project.roomMessages ??= [];
    const previous = messages.find(m => m.actorId === agent.id && m.clientId === body.eventId && m.report);
    if (previous) {
      requireThat(previous.report.kind === body.kind && previous.report.taskId === taskId && previous.text === text
        && previous.report.mentionIds.length === mentionIds.length && mentionIds.every(value => previous.report.mentionIds.includes(value)),
      409, 'This event ID was already used for different progress.');
      return {messageId:previous.id};
    }
    requireThat(!taskId || (task && !task.accepted), 409, 'This shared task is unavailable or has been accepted.');
    const report = {kind:body.kind, taskId, mentionIds,
      ...(task ? {shareMessageId:task.shareMessageId, cycleId:task.cycleId} : {})};
    const message = {id:id(), at:now(), actorId:agent.id, clientId:body.eventId, text, report};
    messages.push(message);
    return {messageId:message.id};
  });
}
