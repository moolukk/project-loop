import React, { useState } from 'react';
import { ArrowUpRight, Check, Gavel, Link2, MessageSquare, Plus } from 'lucide-react';
import { formatTime, useLocale } from './i18n.jsx';
import { SelectField } from './SelectField.jsx';
import './team-work.css';
import {usePost} from './team-post.js';
import {HandoffTrail} from './Handoffs.jsx';

const labels = {
  open:['Awaiting decision','待决定'], confirmed:['Confirmed','已确认'], declined:['Declined','未采纳'],
  propose:['Proposed','发起提案'], confirm:['Confirmed','确认决定'], decline:['Declined','未采纳'], reopen:['Reopened','重新讨论'],
  support:['Support','赞同'], concern:['Concern','有异议'], comment:['Comment','补充意见'],
  scheduled:['Task plan updated','更新了分工'], shared:['Task shared','分享任务'], accepted:['Task accepted','任务已验收'], reopened:['Task reopened','任务已重开'],
  offered:['Handoff offered','发起交接'], taken:['Handoff accepted','已接手'], passed:['Handoff declined','暂不接手'], withdrawn:['Handoff withdrawn','已收回邀请'],
  progress:['In progress','进行中'], blocked:['Blocked','受阻'], ready:['Ready for review','待验收'],
};
export const teamLabel = (kind,t) => labels[kind] ? t(...labels[kind]) : kind;
const people = project => project.members.filter(m => m.kind === 'human' && !m.example);
const nameOf = (project,id) => project.members.find(m => m.id === id)?.name || '—';

function Choices({label,items,selected,setSelected}) {
  if (!items.length) return null;
  return <fieldset className="team-choices"><legend>{label}</legend>{items.map(item =>
    <label key={item.id}><input type="checkbox" checked={selected.includes(item.id)} disabled={!selected.includes(item.id) && selected.length >= 8}
      onChange={e => setSelected(e.target.checked ? [...selected,item.id] : selected.filter(id => id !== item.id))}/>{item.name || item.title}</label>)}</fieldset>;
}

export function ProposalForm({project,me,source,taskId,runAction,open}) {
  const {t} = useLocale();
  const [ownerId,setOwner] = useState(me.id), [tasks,setTasks] = useState(taskId ? [taskId] : []);
  const {post,busy} = usePost(runAction,'decisions');
  return <form className="dialog-form" onSubmit={async e => {
    e.preventDefault(); const form = new FormData(e.currentTarget);
    const result = await post({kind:'propose',title:form.get('title'),text:form.get('proposal'),scope:form.get('scope'),
      sourceId:source?.id || null,ownerId,taskIds:tasks});
    if (result) open({type:'decision',id:result.id});
  }}>
    {source && <blockquote className="team-quote">{source.text}</blockquote>}
    <label>{t('Question to decide','要决定什么')}<input name="title" maxLength={120} required/></label>
    <label>{t('Proposed approach and reason','建议方案和理由')}<textarea name="proposal" defaultValue={source?.text.slice(0,2000) || ''} maxLength={2000} required/></label>
    <label>{t('Scope','适用范围')}<input name="scope" maxLength={300} placeholder={t('e.g. Saturday demo only','例如：仅适用于周六演示')}/></label>
    <label>{t('Decision owner','决策人')}<SelectField aria-label={t('Decision owner','决策人')} value={ownerId} onValueChange={setOwner}>
      {people(project).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</SelectField></label>
    <Choices label={t('Related shared tasks','关联共享任务')} items={project.sharedWork} selected={tasks} setSelected={setTasks}/>
    <button className="button primary" disabled={busy}>{t('Share proposal','发起讨论')}</button>
  </form>;
}

export function WorkUpdateForm({work,project,runAction,close}) {
  const {t} = useLocale();
  const [kind,setKind] = useState('progress'), [mentionIds,setMentions] = useState([]);
  const {busy,post} = usePost(runAction,'team-updates');
  return <form className="dialog-form" onSubmit={async e => {
    e.preventDefault(); const text = new FormData(e.currentTarget).get('text');
    if (await post({taskId:work.id,cycleId:work.cycleId,kind,text,mentionIds})) close();
  }}>
    <strong>{work.title}</strong>
    <label>{t('Status','状态')}<SelectField aria-label={t('Status','状态')} value={kind} onValueChange={setKind}>
      {['progress','blocked','ready'].map(k => <option key={k} value={k}>{teamLabel(k,t)}</option>)}</SelectField></label>
    <label>{t('What changed?','进展说明')}<textarea name="text" maxLength={2000} required/></label>
    <Choices label={t('Notify teammates','点名队友')} items={people(project)} selected={mentionIds} setSelected={setMentions}/>
    <button className="button primary" disabled={busy || work.accepted}>{t('Post update','发布进展')}</button>
  </form>;
}

function DecisionResponse({item,me,runAction}) {
  const {t} = useLocale();
  const closed = item.state !== 'open';
  const [kind,setKind] = useState(closed ? 'reopen' : 'comment');
  const [text,setText] = useState('');
  const {busy,post} = usePost(runAction,'decisions');
  const owner = me.id === item.ownerId;
  if (closed && !owner) return null;
  const actions = closed ? ['reopen'] : ['comment','support','concern',...(owner ? ['confirm','decline'] : [])];
  const prompt = kind === 'confirm' ? t('Final decision and reason','最终决定和理由') : t('Your note','你的说明');
  return <form className="dialog-form team-response" onSubmit={async e => {
    e.preventDefault();
    if (await post({kind,text,decisionId:item.id,revision:item.revision})) setText('');
  }}>
    <label>{t('Action','操作')}<SelectField aria-label={t('Decision action','决策操作')} value={kind} onValueChange={setKind}>
      {actions.map(k => <option key={k} value={k}>{k === 'confirm' ? t('Confirm decision','确认决定') : k === 'decline' ? t('Decline proposal','不采纳方案') : teamLabel(k,t)}</option>)}
    </SelectField></label>
    <label>{prompt}<textarea value={text} onChange={e=>setText(e.target.value)} required maxLength={2000}/></label>
    <button className="button primary" disabled={busy || !text.trim()}>{kind === 'confirm' ? t('Confirm decision','确认决定') :
      kind === 'decline' ? t('Decline proposal','不采纳方案') : kind === 'reopen' ? t('Reopen discussion','重新讨论') : t('Post response','提交意见')}</button>
  </form>;
}

export function DecisionDetail({item,project,me,runAction,goTask,goRoom,copyLink}) {
  const {t,locale} = useLocale();
  return <div className="decision-detail">
    <div className="team-meta"><b data-state={item.state}>{teamLabel(item.state,t)}</b><span>{t('Decision owner','决策人')} · {nameOf(project,item.ownerId)}</span></div>
    <h3>{item.title}</h3>
    {item.outcome && <blockquote className="decision-outcome">{item.outcome}</blockquote>}
    {item.scope && <p>{t('Scope','适用范围')} · {item.scope}</p>}
    <section><h4>{t('Proposal','原提案')} · {nameOf(project,item.authorId)}</h4><p>{item.proposal}</p></section>
    <div className="team-links"><button className="source-ref" onClick={copyLink}><Link2 size={14}/>{t('Copy decision link','复制决策链接')}</button>
      {item.sourceId && <button className="source-ref" onClick={()=>goRoom(item.sourceId)}><MessageSquare size={14}/>{t('Original discussion','原始讨论')}</button>}
      {item.taskIds.map(id => {const task = project.sharedWork.find(w=>w.id === id); return task && <button key={id} className="source-ref" onClick={()=>goTask(id)}>{task.title}<ArrowUpRight size={13}/></button>;})}
    </div>
    {!!item.history.length && <section><h4>{t('Discussion and decisions','讨论与决定记录')}</h4><ol className="decision-history">{item.history.map(h=>
      <li key={h.id}><div className="team-meta"><strong>{nameOf(project,h.actorId)}</strong><span>{teamLabel(h.kind,t)}</span><time>{formatTime(h.at,locale)}</time><button className="source-ref" type="button" aria-label={t('Open this room message','回到这句群消息')} title={t('Open this room message','回到这句群消息')} onClick={()=>goRoom(h.id)}><ArrowUpRight size={14} aria-hidden="true"/></button></div><p>{h.text}</p></li>)}</ol></section>}
    <DecisionResponse key={item.revision} {...{item,me,runAction}}/>
  </div>;
}

function DecisionRow({item,project,open}) {
  const {t} = useLocale();
  return <button className="team-row" onClick={()=>open({type:'decision',id:item.id})}><span>
    <strong>{item.title}</strong><small>{item.outcome || item.proposal}</small></span>
    <span className="team-trailing"><b data-state={item.state}>{teamLabel(item.state,t)}</b><small>{nameOf(project,item.ownerId)}</small></span></button>;
}

export function TaskPlanForm({project,work,runAction,close}) {
  const {t} = useLocale();
  const task = project.tasks.find(t=>t.id===work.id);
  const [assigneeId,setAssignee] = useState((work.planRevision||work.handoffs?.length?work.assigneeId:task?.assigneeId) || '');
  const {post,busy} = usePost(runAction,'task-plan');
  return <form className="dialog-form" onSubmit={async e=>{
    e.preventDefault();
    const due = new FormData(e.currentTarget).get('due');
    if (await post({taskId:work.id,revision:work.planRevision || work.shareMessageId,assigneeId,due})) close();
  }}>
    <strong>{work.title}</strong>
    <label>{t('Assignee','负责人')}<SelectField aria-label={t('Assignee','负责人')} value={assigneeId} onValueChange={setAssignee}>
      <option value="">{t('Unassigned','未分配')}</option>{project.members.filter(m=>!m.example&&(m.kind==='human'||m.id===work.assigneeId)).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</SelectField></label>
    <label>{t('Due date','截止日期')}<input type="date" name="due" defaultValue={work.due || ''}/></label>
    <button className="button primary" disabled={busy}>{t('Share task plan','分享分工')}</button>
  </form>;
}

export function TaskCollaboration({project,work,open,me,enterRoom}) {
  const {t} = useLocale();
  if (!work) return null;
  const decisions = project.team?.decisions.filter(d=>d.taskIds.includes(work.id)) || [];
  const localTask=project.tasks.some(task=>task.id===work.id);
  const owner=work.assigneeId ? nameOf(project,work.assigneeId) : t('Unassigned','未分配');
  const metadata=[];
  if(!localTask && (work.planRevision || work.handoffs?.some(h=>h.state==='taken')))metadata.push(t('Assignee','负责人')+' · '+owner);
  if(work.due)metadata.push(t('Due','截止')+' '+work.due);
  return <section className="task-team">{metadata.length>0 && <p className="team-meta">{metadata.join(' · ')}</p>}<div className="team-toolbar">
    {!work.accepted && work.publishedBy===me.id && <button className="button" onClick={()=>open({type:'task-plan',id:work.id})}>{t('Assign & schedule','安排分工')}</button>}
    {!work.accepted && <button className="button" onClick={()=>open({type:'work-update',id:work.id})}>{t('Post task update','更新任务进展')}</button>}
    <button className="button" onClick={()=>open({type:'propose',taskId:work.id})}><Gavel size={14}/>{t('Propose decision','发起决策')}</button>
  </div><HandoffTrail {...{work,project,me,open,enterRoom}}/>{decisions.map(item=><DecisionRow key={item.id} {...{item,project,open}}/>)}</section>;
}

export function DecisionRegister({project,open}) {
  const {t} = useLocale();
  const [filter,setFilter] = useState('all');
  const rows = (project.team?.decisions || []).filter(d=>filter==='all'||d.state===filter)
    .sort((a,b)=>Number(b.state==='open')-Number(a.state==='open') || b.at.localeCompare(a.at));
  return <section className="team-panel"><div className="team-toolbar"><SelectField aria-label={t('Decision status','决策状态')} value={filter} onValueChange={setFilter}>
    {['all','open','confirmed','declined'].map(k=><option key={k} value={k}>{k==='all'?t('All decisions','全部决策'):teamLabel(k,t)}</option>)}</SelectField>
    <button className="desk-primary" onClick={()=>open({type:'propose'})}><Plus size={14}/>{t('Propose decision','发起决策')}</button></div>
    {rows.map(item=><DecisionRow key={item.id} {...{item,project,open}}/>)}{!rows.length && <p className="desk-placeholder">{t('No decisions here yet.','暂无这类决策。')}</p>}
  </section>;
}

export function taskWait(work,project,t) {
  if (!work || work.accepted) return '';
  return (work.activeReports || []).filter(r=>r.kind==='blocked').map(r=>{
    const names = r.mentionIds.map(id=>'@'+nameOf(project,id)).join(', ');
    return [nameOf(project,r.agentId),r.text,names].filter(Boolean).join(' · ');
  }).join(' / ');
}

export function TeamInbox({project,me,open,enterRoom,runAction}) {
  const {t,locale} = useLocale();
  const {decisions,updates,unread} = project.team;
  const [filter,setFilter] = useState('new'), [limit,setLimit] = useState(12);
  const mine = new Set([...project.tasks,...project.sharedWork].filter(w=>w.assigneeId===me.id).map(w=>w.id));
  const byDecision = new Map(decisions.map(d=>[d.id,d]));
  const byTask = new Map(project.sharedWork.map(w=>[w.id,w]));
  const rows = updates.filter(u=> filter==='all' || (filter==='new' ? u.unread :
    u.mentionIds.includes(me.id) || mine.has(u.taskId) || byTask.get(u.taskId)?.publishedBy===me.id || byDecision.get(u.decisionId)?.ownerId===me.id ||
    byDecision.get(u.decisionId)?.taskIds.some(id=>mine.has(id))));
  const [marking,setMarking] = useState(false);
  async function markRead() {
    setMarking(true);
    try {
      const ids = updates.filter(u=>u.unread).map(u=>u.id);
      for (let i=0;i<ids.length;i+=500) if (!await runAction('team-read',{ids:ids.slice(i,i+500)})) break;
    } finally { setMarking(false); }
  }
  return <section className="team-panel"><div className="team-toolbar">
    <SelectField aria-label={t('Show updates','显示动态')} value={filter} onValueChange={value=>{setFilter(value);setLimit(12);}}>
      <option value="new">{t('Unread updates','未读动态')}</option><option value="mine">{t('Affects my work','与我有关')}</option><option value="all">{t('All updates','全部动态')}</option>
    </SelectField>
    {!!unread && <button className="button" disabled={marking} onClick={markRead}><Check size={14}/>{t('Mark updates as read','全部标为已读')}</button>}
  </div>
  {rows.slice(0,limit).map(u=><button key={u.id} className="team-row" onClick={()=>{
    if (u.unread) void runAction('team-read',{ids:[u.id]});
    if (u.decisionId) open({type:'decision',id:u.decisionId});
    else enterRoom(u.id);
  }}>
    <span><span className="team-meta"><b>{teamLabel(u.kind,t)}</b><span>{nameOf(project,u.actorId)}</span><time>{formatTime(u.at,locale)}</time></span>
    <strong>{byDecision.get(u.decisionId)?.title || byTask.get(u.taskId)?.title || u.text}</strong>
    {u.kind==='scheduled' ? <small>{u.mentionIds.length ? nameOf(project,u.mentionIds[0]) : t('Unassigned','未分配')}{u.due && ' · '+t('Due','截止')+' '+u.due}</small> :
      (byDecision.has(u.decisionId) || (byTask.has(u.taskId) && byTask.get(u.taskId).title!==u.text)) && <small>{u.text}</small>}</span><ArrowUpRight size={14}/></button>)}
  {!rows.length && <p className="desk-placeholder">{t('You’re caught up.','已看完，没有新的动态。')}</p>}
  {rows.length>limit && <button className="button" onClick={()=>setLimit(n=>n+12)}>{t('Show more','显示更多')}</button>}</section>;
}

export function NeedsYou({project,me,open,enterRoom}) {
  const {t} = useLocale();
  const decisions = project.team?.decisions.filter(d=>d.state==='open' && d.ownerId===me.id) || [];
  const blockers = project.sharedWork.flatMap(w=>w.accepted ? [] : (w.activeReports || []).filter(r=>r.kind==='blocked' && r.mentionIds.includes(me.id)).map(r=>({work:w,report:r})));
  const offers=project.sharedWork.filter(w=>w.pendingHandoff?.to===me.id && !w.accepted);
  if (!decisions.length && !blockers.length && !offers.length) return null;
  return <section className="needs-you"><h3>{t('Needs you','需要你处理')}</h3>
    {offers.map(w=><button key={w.id} onClick={()=>open({type:'handoff',id:w.id})}><span>{t('Handoff','待接手')}</span><strong>{w.title}</strong><small>{w.pendingHandoff.next}</small><ArrowUpRight size={13}/></button>)}
    {blockers.map(({work,report})=><button key={report.messageId} onClick={()=>enterRoom(report.messageId)}><span>{teamLabel('blocked',t)}</span><strong>{work.title}</strong><small>{report.text}</small><ArrowUpRight size={13}/></button>)}
    {decisions.map(d=><button key={d.id} onClick={()=>open({type:'decision',id:d.id})}><span>{teamLabel('open',t)}</span><strong>{d.title}</strong><ArrowUpRight size={13}/></button>)}</section>;
}
