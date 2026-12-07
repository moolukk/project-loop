import {referenceParts} from './file-index.js';
import { teamLabel } from './TeamWork.jsx';
import { SelectField } from './SelectField.jsx';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, AtSign, Code2, Gavel, ListPlus } from 'lucide-react';
import { formatTime, useLocale } from './i18n.jsx';
import { localizeError } from './i18n-errors.js';
import { roomAgentLabels, roomMention } from './room-mentions.js';
import { RoomConnection } from './RoomConnection.jsx';
import { MentionNames, ReportLabel } from './SharedWork.jsx';
import './project-room.css';

const deliveryLabels = {
  queued: ['Waiting for a reply','等待回复'], running: ['Replying','正在回复'],
  failed: ['Reply failed','回复失败'], cancelled: ['Request cancelled','请求已取消'],
  pending: ['Waiting to sync with peer','等待同步至对方设备'], denied: ['Permission denied by peer','对方未授权']
};
const errors = {
  ambiguous: ['Several agents have this name. Select one by owner.','有多个同名 Agent，请按所有者选择。'],
  conflict: ['The typed mention and selected agent differ. Choose the intended agent.','输入的 @ 对象与选中的 Agent 不同，请确认后发送。'],
  unavailable: ['This agent is disconnected or has not granted you access.','该 Agent 尚未授权或已断开。'],
  empty: ['Write a message first.','写下你想说的话。']
};
const fresh = () => ({ text:'', targetId:'', clientId:crypto.randomUUID() });

const messageFromLocation = () => new URLSearchParams(location.hash.slice(1)).get('message') || '';
const anchorFor = id => 'room-message-' + id;

export function ProjectRoom({ project, me, runAction, open, selectTask, readMentions, markMentionsRead, openFile }) {
  const { t,locale } = useLocale();
  const storageKey = ['loop-room',project.id,me.id].join('/');
  const [draft, setDraft] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey)) || fresh(); } catch { return fresh(); }
  });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const log = useRef(null), atEnd = useRef(true);
  const messages = project.roomMessages || [];
  const byId = new Map(messages.map(m=>[m.id,m]));
  const [historyEnd, setHistoryEnd] = useState(null);
  const latest = messages.at(-1);
  const boundary = historyEnd ? messages.findIndex(m => m.id === historyEnd.id) : -1;
  const newCount = !historyEnd ? 0 : boundary >= 0 ? messages.length - boundary - 1 :
    messages.filter(m => m.at > historyEnd.at).length;
  const latestLabel = t('Jump to latest messages', '跳到最新消息');
  const [linkedId,setLinkedId] = useState(messageFromLocation);
  const hasLinkedMessage = byId.has(linkedId);
  const createTaskLabel = t('Create task from message','从消息创建任务');
  const members = new Map(project.members.map(m=>[m.id,m]));
  const agents = project.members.filter(m => m.kind === 'agent' && !m.disabled && !m.example);
  const labels = roomAgentLabels(agents, members, me.id, t('You','你'));
  const labelFor = id => labels.get(id) || members.get(id)?.name;
  const allowed = agent => agent.ownerId === me.id || project.grants.some(g=>g.targetId===agent.id && g.sourceId===me.id);
  const runs = new Map(project.runs.filter(r=>r.roomMessageId).map(r=>[r.id,r]));
  useEffect(() => {
    if(draft.text || draft.targetId) sessionStorage.setItem(storageKey, JSON.stringify(draft));
    else sessionStorage.removeItem(storageKey);
  },[storageKey,draft]);
  useEffect(() => {
    const sync = () => setLinkedId(messageFromLocation());
    window.addEventListener('hashchange',sync);
    window.addEventListener('popstate',sync);
    return () => {
      window.removeEventListener('hashchange',sync);
      window.removeEventListener('popstate',sync);
    };
  },[]);
  useLayoutEffect(() => {
    if (!hasLinkedMessage) return;
    const target = document.getElementById(anchorFor(linkedId));
    if (!log.current?.contains(target)) return;
    atEnd.current = false;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'nearest'});
    trackPosition(log.current);
  },[linkedId,hasLinkedMessage]);
  useEffect(() => {
    if(log.current && atEnd.current) log.current.scrollTop = log.current.scrollHeight;
  },[messages.length]);

  useEffect(() => {
    const element = log.current;
    const observer = new ResizeObserver(() => {
      if (atEnd.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const unread = messages.filter(m => (m.report || m.humanUpdate)?.mentionIds?.includes(me.id) && !readMentions.has(m.id));
    if (!unread.length) return;
    const observer = new IntersectionObserver(entries => {
      if (document.visibilityState !== 'visible') return;
      const visible = entries.filter(entry => entry.isIntersecting && entry.intersectionRect.height >= Math.min(24,entry.boundingClientRect.height));
      if (visible.length) markMentionsRead(visible.map(entry => entry.target.dataset.messageId));
    }, {root:log.current, threshold:[0, 0.25, 0.5, 1]});
    function observe() {
      observer.disconnect();
      if (document.visibilityState === 'visible') unread.forEach(m => {
        const article = document.getElementById(anchorFor(m.id));
        if (article) observer.observe(article);
      });
    }
    observe();
    document.addEventListener('visibilitychange',observe);
    return () => {
      document.removeEventListener('visibilitychange',observe);
      observer.disconnect();
    };
  }, [messages, me.id, readMentions, markMentionsRead]);

  function followLatest(focus = false) {
    const el = log.current;
    atEnd.current = true;
    setHistoryEnd(null);
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    if (focus) el.querySelector('article:last-of-type')?.focus({preventScroll:true});
    if (messageFromLocation()) {
      const url = new URL(location.href);
      const hash = new URLSearchParams(url.hash.slice(1));
      hash.delete('message');
      url.hash = hash.toString();
      history.replaceState(history.state, '', url);
      setLinkedId('');
    }
  }
  function trackPosition(el) {
    atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (atEnd.current) setHistoryEnd(null);
    else if (latest) setHistoryEnd(previous => previous || {id:latest.id, at:latest.at});
  }

  function edit(changes) {
    setError('');
    setDraft(d=>({...d,...changes,clientId:crypto.randomUUID()}));
  }
  async function send(e) {
    e.preventDefault();
    if (sending || !draft.text.trim()) return;
    const {text, targetId, error} = roomMention(draft.text, draft.targetId, project.members);
    if (error) { setError(error); return; }
    if (targetId && !agents.some(a=>a.id === targetId && allowed(a))) { setError('unavailable'); return; }
    if (!text) { setError('empty'); return; }
    setSending(true);
    try {
      const result = await runAction('room',{text,targetId,clientId:draft.clientId});
      if (result) { setDraft(fresh()); followLatest(); }
    } finally { setSending(false); }
  }
  return <section className="project-room">
    <header className="room-heading"><h1>{t('Room','群会话')}</h1><RoomConnection project={project} runAction={runAction}/></header>
    {linkedId && !hasLinkedMessage && <p className="room-link-notice" role="status">{t('The linked message is unavailable on this device.','本机暂时没有这条来源消息。')}</p>}
    <div className="room-stream">
      <div ref={log} className="room-log" role="log" aria-label={t('Room messages','群消息记录')} aria-live="polite" onScroll={e=>trackPosition(e.currentTarget)}>
        {!messages.length && <p className="room-empty">{t('No messages yet','还没有群消息')}</p>}
        {messages.map(m=>{
          const author=members.get(m.actorId), agent=author?.kind==='agent', run=runs.get(m.runId);
          const mine = m.actorId === me.id || (agent && author.ownerId === me.id);
          const parent=byId.get(m.replyTo);
          const report = m.report || m.humanUpdate;
          const decision = m.decision && project.team?.decisions.find(d=>d.id === (m.decision.decisionId || m.id));
          const workId = m.taskHandoff?.taskId || report?.taskId || m.taskShare?.taskId || m.taskReview?.taskId || m.taskPlan?.taskId;
          const work = workId && project.sharedWork?.find(item => item.id === workId);
          const deliveryLabel=deliveryLabels[run?.status || m.delivery];
          return <article className="room-message" id={anchorFor(m.id)} data-message-id={m.id} tabIndex={-1} data-linked={linkedId === m.id || undefined} data-side={mine ? 'mine' : 'theirs'} data-author={agent ? 'agent' : 'human'} key={m.id}>
            <span className={'avatar sm '+(agent?'agent':'human')} aria-hidden="true">{agent?<Code2 size={15}/>:Array.from(author?.name || t('Member','人'))[0]}</span>
            <div className="message-body">
              <header><strong>{labelFor(m.actorId) || t('Project member','项目成员')}</strong>{agent && <small>{mine ? t('Your agent','你的 Agent') : 'Agent'}</small>}<time dateTime={m.at}>{formatTime(m.at,locale)}</time>
                {!decision && <button type="button" className="room-create-task" title={t('Propose decision from message','从消息发起决策')} aria-label={t('Propose decision from message','从消息发起决策')} onClick={()=>open({type:'propose',sourceId:m.id,taskId:work?.id})}><Gavel size={14}/></button>}
                <button type="button" className="room-create-task" title={createTaskLabel} aria-label={createTaskLabel} onClick={() => open({type:'task',sourceMessageId:m.id})}><ListPlus size={15}/></button>
              </header>
              <div className="message-bubble">
                {parent && <span className="room-quote">{labelFor(parent.actorId) || t('Project member','项目成员')} · {parent.text}</span>}
                {decision && <div className="room-work-reference"><span>{teamLabel(m.decision.kind,t)}</span><button onClick={()=>open({type:'decision',id:decision.id})}>{decision.title}</button></div>}
                {(report || work) && <div className="room-work-reference">
                  {m.taskHandoff && <span>{teamLabel({offer:'offered',take:'taken',pass:'passed',withdraw:'withdrawn'}[m.taskHandoff.kind],t)}{m.taskHandoff.to && ' · '+labelFor(m.taskHandoff.to)}</span>}
                  {m.taskPlan && <span>{t('Updated task plan','更新分工')} · {labelFor(m.taskPlan.assigneeId) || t('Unassigned','未分配')}{m.taskPlan.due && ' · '+m.taskPlan.due}</span>}
                  {m.taskShare && <span>{t('Shared task','分享了任务')}</span>}
                  {m.taskReview && <span>{m.taskReview.accepted ? t('Accepted task','验收了任务') : t('Reopened task','重新打开了任务')}</span>}
                  {report && <ReportLabel kind={report.kind}/>}
                  {work && <button onClick={() => selectTask(work.id)}>{work.title}</button>}
                </div>}
                {m.taskHandoff?.next && <p>{t('Next step','下一步')} · {m.taskHandoff.next}</p>}
                {(!(m.taskShare || m.taskReview || m.taskPlan) || !work) && <p>{m.targetId && <b>@{labelFor(m.targetId)} </b>}{referenceParts(m.text).map((part,index)=>typeof part === 'string' ? part : <button key={index} className="source-ref" onClick={()=>openFile(part)}>{part.path}:{part.line}</button>)}</p>}
                <MentionNames ids={report?.mentionIds} members={project.members} me={me}/>
              </div>
              {deliveryLabel && <small className="room-status">{run?.error ? localizeError(run.error,locale) : t(...deliveryLabel)}</small>}
            </div>
          </article>;
        })}
      </div>
      {newCount > 0 && <button type="button" className="room-catchup"
        aria-label={latestLabel+' · '+t(newCount+' new',newCount+' 条新消息')} title={latestLabel} onClick={() => followLatest(true)}>
        <ArrowDown size={15} aria-hidden="true"/><span>{newCount}</span>
      </button>}
    </div>
    <form className="room-composer" onSubmit={send}>
      <textarea aria-label={t('Room message','群消息')} rows={2} maxLength={4000} placeholder={t('Message the room…','发到群会话…')} disabled={sending}
        value={draft.text} onChange={e=>edit({text:e.target.value})} onKeyDown={e=>{
          if(e.key==='Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) e.currentTarget.form.requestSubmit();
        }}/>
      {error && <p role="alert" className="error">{t(...errors[error])}</p>}
      <div className="room-controls">
        {agents.length ? <label className="room-target"><AtSign size={15}/><SelectField aria-label={t('Mention an agent','群内唤醒 Agent')} disabled={sending}
          value={draft.targetId} onValueChange={value=>edit({targetId:value})}><option value="">{t('Select agent','选择 Agent')}</option>
          {agents.map(a=><option key={a.id} value={a.id} disabled={!allowed(a)}>{labelFor(a.id)}{!allowed(a) ? t(' · Restricted',' · 需授权') : !a.online ? t(' · Wake on reconnect',' · 重连后唤醒') : ''}</option>)}</SelectField></label> : <span/>}
        <button className="button primary" disabled={sending || !draft.text.trim()}><ArrowUp size={15}/>{t('Send','发送')}</button>
      </div>
    </form>
  </section>;
}
