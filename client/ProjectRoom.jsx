import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, AtSign, ChevronDown, Code2 } from 'lucide-react';
import './project-room.css';

const time = new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
const waiting = { queued:'等待回复', running:'正在回复', failed:'回复失败', cancelled:'请求已取消', pending:'等待同步至对方设备', denied:'对方未授权' };
const fresh = () => ({ text:'', targetId:'', clientId:crypto.randomUUID() });

export function ProjectRoom({ project, me, runAction }) {
  const storageKey = ['loop-room',project.id,me.id].join('/');
  const [draft, setDraft] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey)) || fresh(); } catch { return fresh(); }
  });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const log = useRef(null), atEnd = useRef(true);
  const messages = project.roomMessages || [];
  const byId = new Map(messages.map(m=>[m.id,m]));
  const members = new Map(project.members.map(m=>[m.id,m]));
  const agents = project.members.filter(m => m.kind === 'agent' && !m.disabled && !m.example);
  const allowed = agent => agent.ownerId === me.id || project.grants.some(g=>g.targetId===agent.id && g.sourceId===me.id);
  const runs = new Map(project.runs.filter(r=>r.roomMessageId).map(r=>[r.id,r]));
  useEffect(() => {
    if(draft.text || draft.targetId) sessionStorage.setItem(storageKey, JSON.stringify(draft));
    else sessionStorage.removeItem(storageKey);
  },[storageKey,draft]);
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

  function edit(changes) {
    setError('');
    setDraft(d=>({...d,...changes,clientId:crypto.randomUUID()}));
  }
  async function send(e) {
    e.preventDefault();
    if (sending || !draft.text.trim()) return;
    let text = draft.text.trim(), targetId = draft.targetId || null;
    if (!targetId && text.startsWith('@')) {
      const matches = project.members.filter(a => a.kind === 'agent' && (text === '@'+a.name || text.startsWith('@'+a.name+' ') || text.startsWith('@'+a.name+'\n')));
      if (matches.length === 1) {
        targetId = matches[0].id;
        text = text.slice(matches[0].name.length+1).trim();
      } else if (matches.length > 1) { setError('请选择要唤醒的 Agent。'); return; }
    }
    if (targetId && !agents.some(a=>a.id === targetId && allowed(a))) { setError('该 Agent 尚未授权或已断开。'); return; }
    if (!text) { setError('写下你想说的话。'); return; }
    setSending(true);
    try {
      const result = await runAction('room',{text,targetId,clientId:draft.clientId});
      if (result) { atEnd.current=true; setDraft(fresh()); if(log.current) log.current.scrollTop=log.current.scrollHeight; }
    } finally { setSending(false); }
  }
  return <section className="project-room">
    <header className="room-heading"><h1>群会话</h1></header>
    <div ref={log} className="room-log" role="log" aria-label="群消息记录" aria-live="polite" onScroll={e=>{
      const el=e.currentTarget; atEnd.current=el.scrollHeight-el.scrollTop-el.clientHeight<40;
    }}>
      {!messages.length && <p className="room-empty">还没有群消息</p>}
      {messages.map(m=>{
        const author=members.get(m.actorId), agent=author?.kind==='agent', run=runs.get(m.runId);
        const mine = m.actorId === me.id || (agent && author.ownerId === me.id);
        const parent=byId.get(m.replyTo);
        return <article className="room-message" data-side={mine ? 'mine' : 'theirs'} data-author={agent ? 'agent' : 'human'} key={m.id}>
          <span className={'avatar sm '+(agent?'agent':'human')} aria-hidden="true">{agent?<Code2 size={15}/>:Array.from(author?.name||'人')[0]}</span>
          <div className="message-body">
            <header><strong>{author?.name || '项目成员'}</strong>{agent && <small>{mine ? '你的 Agent' : 'Agent'}</small>}<time dateTime={m.at}>{time.format(new Date(m.at))}</time></header>
            <div className="message-bubble">
              {parent && <span className="room-quote">{members.get(parent.actorId)?.name || '项目成员'} · {parent.text}</span>}
              <p>{m.targetId && <b>@{members.get(m.targetId)?.name} </b>}{m.text}</p>
            </div>
            {waiting[run?.status || m.delivery] && <small className="room-status">{run?.error || waiting[run?.status || m.delivery]}</small>}
          </div>
        </article>;
      })}
    </div>
    <form className="room-composer" onSubmit={send}>
      <textarea aria-label="群消息" rows={2} maxLength={4000} placeholder="发到群会话…" disabled={sending}
        value={draft.text} onChange={e=>edit({text:e.target.value})} onKeyDown={e=>{
          if(e.key==='Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) e.currentTarget.form.requestSubmit();
        }}/>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="room-controls">
        {agents.length ? <label className="room-target"><AtSign size={15}/><select aria-label="群内唤醒 Agent" disabled={sending}
          value={draft.targetId} onChange={e=>edit({targetId:e.target.value})}><option value="">选择 Agent</option>
          {agents.map(a=><option key={a.id} value={a.id} disabled={!allowed(a)}>{a.name}{!allowed(a)?' · 需授权':!a.online?' · 离线':''}</option>)}</select><ChevronDown size={12}/></label> : <span/>}
        <button className="button primary" disabled={sending || !draft.text.trim()}><ArrowUp size={15}/>发送</button>
      </div>
    </form>
  </section>;
}
