import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, Bell, Check, ChevronDown, ChevronRight,
  Code2, Copy, FileText, Folder, GitFork, Link2, ListFilter,
  MessageSquare, Plus, Radio, Terminal, User, UserPlus, Users, X, Zap,
} from 'lucide-react';
import { api, writeClipboard } from './api.js';
import { Overview, taskPhase } from './Overview.jsx';
import { ProjectIndex } from './ProjectIndex.jsx';
import { ProjectRoom } from './ProjectRoom.jsx';
import { DeskPreview } from './DeskPreview.jsx';
import { Imprint, Wordmark } from './Imprint.jsx';
import '@fontsource/instrument-serif/latin-400.css';
import '@fontsource/instrument-serif/latin-400-italic.css';
import './styles.css';
import './edition.css';
import './workbench.css';

const clock = value => value ? new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : '';
const member = (project, id) => project.members.find(item => item.id === id);
const name = (project, id) => member(project, id)?.name || '项目成员';
const runLabels = { queued: '等待执行', running: '运行中', completed: '已回传', failed: '运行失败', cancelled: '已取消' };
const eventLabels = {
  task: '创建了任务', wake: '发起了唤醒', running: '开始执行', completed: '回传了结果',
  failed: '执行失败', cancelled: '取消了请求', accepted: '验收了任务', reopened: '重新打开了任务',
  note: '留下了讨论', join: '加入了项目', attention: '请求成员关注', acknowledged: '确认了关注请求',
  granted: '更新了唤醒授权', revoked: '撤销了唤醒授权', agentJoined: '接入了 Agent', bridgeRevoked: '断开了连接器',
  claimed: '接手了任务', unclaimed: '释放了任务', delivered: '提交了交付物', referenceAdded: '添加了参考材料',
};

function Logo() {
  return <div className="brand"><Wordmark/></div>;
}

function Avatar({ participant, small = false }) {
  const agent = participant?.kind === 'agent';
  return <span className={`avatar ${agent ? 'agent' : 'human'} ${small ? 'sm' : ''}`} aria-hidden="true">
    {agent ? <Code2 size={small ? 13 : 17} /> : (Array.from(participant?.name || '人')[0] || <User size={14} />)}
  </span>;
}

function Button({ icon: Icon, children, variant = '', ...props }) {
  return <button className={`button ${variant}`} {...props}>{Icon && <Icon size={15} />}{children}</button>;
}

function Modal({ title, close, children, description }) {
  const panel = useRef();
  useEffect(() => {
    const previous = document.activeElement;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current.focus();
    return () => { document.body.style.overflow = oldOverflow; previous?.focus(); };
  }, []);
  return <div className="overlay" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <section ref={panel} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-label={title} onKeyDown={event => {
      if (event.key === 'Escape') close();
      if (event.key !== 'Tab') return;
      const tabbable = Array.from(panel.current.querySelectorAll('button, a[href], input, textarea, select'))
        .filter(element => !element.disabled && element.getClientRects().length);
      const first = tabbable[0], last = tabbable.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }}>
      <div className="modal-title"><h2>{title}</h2><button className="icon-button" aria-label="关闭" onClick={close}><X size={19} /></button></div>
      {description && <p className="muted">{description}</p>}
      {children}
    </section>
  </div>;
}

function Login({ config, onLogin, error, invited }) {
  const [demoName, setDemoName] = useState('');
  const [sample, setSample] = useState(!invited);
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState('');
  useEffect(() => { if (invited) setSample(false); }, [invited]);
  return <main className="login">
    <div className="login-main">
      <div className="book-cover"><Wordmark/><Imprint seed="Project Loop"/>
        <div className="colophon"><span>人和 Agent 的项目工作簿</span><strong>moolukk</strong></div>
      </div>
      <div className="login-copy">
        <h1>{invited ? '加入受邀项目' : '进入项目工作台'}</h1>
        {invited && <div className="callout"><UserPlus size={16} /> 登录后即可接受邀请。</div>}
        {config.github && <a className="button primary" href="/auth/github"><GitFork size={17} /> 使用 GitHub 登录 <ArrowUpRight size={14} /></a>}
        {config.localGithub && <div className="local-instructions">
          <div><Terminal size={16} /> {config.github ? '或使用本机 GitHub CLI' : '使用本机 GitHub 登录'}</div>
          <p>在 Project Loop 仓库目录打开终端，运行</p>
          <code>npm run login -- --open</code>
        </div>}
        {config.demo && <form className="login-form" onSubmit={async event => {
          event.preventDefault();
          setPending(true);
          setFormError('');
          try { onLogin((await api('/auth/demo', { name: demoName, sample })).person); }
          catch (error) { setFormError(error.message); }
          finally { setPending(false); }
        }}>
          <label htmlFor="demo-name">演示身份</label>
          <div className="inline-form"><input id="demo-name" placeholder="输入你的显示名称" value={demoName} onChange={event => setDemoName(event.target.value)} maxLength={40} required />
            <Button icon={ArrowRight} variant={config.github ? '' : 'primary'} disabled={pending}>进入演示</Button></div>
          <label className="checkbox"><input type="checkbox" checked={sample} onChange={event => setSample(event.target.checked)} /> 带入示例项目</label>
        </form>}
        {!config.localGithub && !config.github && !config.demo && <p className="muted">工作台尚未配置登录方式。</p>}
        {(error || formError) && <p className="error" role="alert">{formError || error}</p>}
      </div>
    </div>
  </main>;
}

function TaskTitle({ project, task, me, onEditStatus, onClaim, copyLink }) {
  const index = project.tasks.findIndex(item => item.id === task.id);
  const complete = task.status === 'done';
  return <>
    <div className="title-row">
      <div className="status-line"><span className="task-number">LOOP-{String(index + 1).padStart(2, '0')}</span><span className={`tag ${complete ? 'green-tag' : ''}`}><span className="dot" />{taskPhase(project, task)}</span></div>
      <div className="composer-actions"><button className="icon-button" aria-label="复制任务链接" title="复制任务链接" onClick={copyLink}><Link2 size={16}/></button>
      <Button icon={complete ? ArrowLeft : Check} onClick={onEditStatus}>{complete ? '重新打开' : '验收任务'}</Button></div>
    </div>
    <h1>{task.title}</h1>
    <p className="task-brief">{task.brief}</p>
    <div className="assignee"><User size={15} /><span>{task.assigneeId ? `负责人 · ${name(project, task.assigneeId)}` : '尚未分配负责人'}</span>
      {!complete && (!task.assigneeId || task.assigneeId === me.id) && <button onClick={() => onClaim(!task.assigneeId)}>
        {task.assigneeId ? '释放任务' : '接手任务'}</button>}</div>
    {task.acceptance && <div className="acceptance"><ListFilter size={17} /><div><strong>验收要求</strong><p>{task.acceptance}</p></div></div>}
    {complete && <p className="review-by"><Check size={14} /> {name(project, task.reviewedBy)} 已验收 · {clock(task.reviewedAt)}</p>}
  </>;
}

function RunCard({ run, project, details, cancel }) {
  const author = member(project, run.targetId);
  const output = project.artifacts.find(item => item.id === run.artifactId);
  const source = project.artifacts.find(item => item.id === run.sources?.artifactId);
  return <article className="run-card">
    <header className="run-head">
      <Avatar participant={author} small />
      <div className="run-identity"><strong>{author?.name || 'Agent'}</strong><span>{name(project, run.actorId)} {run.parentRunId ? '接力' : '唤醒'} · {clock(run.createdAt)}</span></div>
      <span className={`tag status-${run.status}`}><span className="dot" />{runLabels[run.status]}</span>
    </header>
    <div className="run-body">
      <p className="run-prompt">{run.prompt}</p>
      {source && <button className="source-ref" onClick={() => details(source)}>
        <Link2 size={13}/> 引用 · {source.title}</button>}
      {run.summary && <p>{run.summary}</p>}
      {run.error && <p className="error">{run.error}</p>}
      {run.handoffError && <p className="error">交接未执行。{run.handoffError}</p>}
      {cancel && <Button onClick={cancel}>取消请求</Button>}
      {output && <button className="artifact-link" onClick={() => details(output)}>
        <span className="file-icon"><FileText size={17} /></span>
        <span><strong>{output.title}</strong><small>查看交付物</small></span><ArrowUpRight size={16} />
      </button>}
    </div>
  </article>;
}

function TaskView({ project, task, me, runAction, open, notify }) {
  const draftKey = ['loop-draft', me.id, project.id, task.id].join('/');
  const [draft] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(draftKey)) || {}; } catch { return {}; }
  });
  const [tab, setTab] = useState('output');
  const [message, setMessage] = useState(draft.message || '');
  const [target, setTarget] = useState(draft.target || '');
  const [reference, setReference] = useState(draft.reference ?? 'latest');
  useEffect(() => {
    if (message || target || reference !== 'latest') sessionStorage.setItem(draftKey, JSON.stringify({ message, target, reference }));
    else sessionStorage.removeItem(draftKey);
  }, [message, target, reference, draftKey]);
  const [sending, setSending] = useState(false);
  const taskRuns = project.runs.filter(run => run.taskId === task.id).toReversed();
  const deliveries = project.artifacts.filter(item => !item.runId && item.taskId === task.id);
  const notes = project.notes.filter(note => note.taskId === task.id);
  const requests = project.requests.filter(request => request.taskId === task.id);
  const available = project.members.filter(item => !item.peer && item.id !== me.id && !item.example && !item.disabled && (
    (item.kind === 'agent' && item.ownerId === me.id) || project.grants.some(grant => grant.sourceId === me.id && grant.targetId === item.id)
  ));
  const taskArtifacts = project.artifacts.filter(item => item.taskId === task.id);
  const cited = reference === 'latest' ? taskArtifacts.at(-1)?.id : reference;
  const ungranted = project.members.filter(item => !item.peer && item.kind === 'agent' && !item.example && !item.disabled &&
    item.id !== target && !available.some(other => other.id === item.id));
  const recipient = available.find(item => item.id === target);
  const invalidTarget = target && (!recipient || task.status === 'done');
  async function submit(event) {
    event.preventDefault();
    if (!message.trim() || sending || invalidTarget) return;
    setSending(true);
    try {
      const ok = await runAction(recipient ? 'wake' : 'notes',
        recipient ? { taskId: task.id, targetId: recipient.id, prompt: message, artifactId: cited || null } : { taskId: task.id, text: message });
      if (ok) { setMessage(''); setTab(recipient?.kind === 'agent' ? 'output' : 'discussion'); }
    } finally { setSending(false); }
  }
  return <section className="task-view">
    <div className="task-top"><TaskTitle project={project} task={task} me={me} copyLink={() => notify(writeClipboard(location.href), '已复制任务链接')} onClaim={claim => runAction(`tasks/${task.id}`, { claim })}
      onEditStatus={() => runAction(`tasks/${task.id}`, { status: task.status === 'done' ? 'open' : 'done' })} /></div>
    <div className="task-tabs" role="tablist" aria-label="任务详情">
      <button role="tab" aria-selected={tab === 'output'} onClick={() => setTab('output')}><FileText size={15} /> 运行与交付 <span>{taskRuns.length + deliveries.length}</span></button>
      <button role="tab" aria-selected={tab === 'discussion'} onClick={() => setTab('discussion')}><MessageSquare size={15} /> 讨论 <span>{notes.length + requests.length}</span></button>
    </div>
    <div className="task-content" role="tabpanel">
      {tab === 'output' ? <>
        {!taskRuns.length && !deliveries.length && <div className="empty-inline"><Radio size={19} /><div><strong>还没有运行记录</strong><p>成员可以提交交付物。{!project.members.some(item => item.kind === 'agent' && !item.example && !item.disabled) ? <button className="source-ref" onClick={() => open({ type: 'agent' })}>接入本地 Agent</button> : '已获授权的 Agent 可在下方选择。'}</p></div></div>}
        {[...taskRuns, ...deliveries].sort((a, b) => (b.finishedAt || b.createdAt).localeCompare(a.finishedAt || a.createdAt)).map(item => item.runId === null ?
          <article className="run-card" key={item.id}><header className="run-head"><Avatar participant={member(project, item.actorId)} small />
            <div className="run-identity"><strong>{name(project, item.actorId)}</strong><span>{clock(item.createdAt)}</span></div></header>
            <div className="run-body"><button className="artifact-link" onClick={() => open({ type: 'artifact', artifact: item })}>
              <span className="file-icon"><FileText size={17} /></span><span><strong>{item.title}</strong><small>{item.purpose === 'reference' ? '查看参考材料' : '查看交付物'}</small></span><ArrowUpRight size={16} />
            </button></div></article> : <RunCard key={item.id} run={item} project={project} details={artifact => open({ type: 'artifact', artifact })}
              cancel={item.status === 'queued' && (item.actorId === me.id || member(project, item.targetId)?.ownerId === me.id) ? () => runAction(`runs/${item.id}`, {}) : null} />)}
      </> :
        <div className="discussions">
          {!notes.length && !requests.length && <div className="empty-inline"><MessageSquare size={19} /><div><strong>还没有讨论</strong><p>在任务下留一条消息，或请授权成员关注。</p></div></div>}
          {notes.map(note => <article key={note.id} className="discussion"><Avatar participant={member(project, note.actorId)} small /><div><strong>{name(project, note.actorId)}</strong> <time>{clock(note.at)}</time><p>{note.text}</p></div></article>)}
          {requests.map(request => <article key={request.id} className="discussion"><Avatar participant={member(project, request.actorId)} small /><div><strong>{name(project, request.actorId)}</strong> <time>{clock(request.createdAt)}</time><p>请求 {name(project, request.targetId)} 关注</p><p>{request.prompt}</p>
            {request.acknowledgedAt ? <span className="tag green-tag">已确认</span> : request.targetId === me.id && <Button icon={Check} onClick={() => runAction(`requests/${request.id}`, {})}>确认收到</Button>}</div></article>)}
        </div>}
    </div>
    <form className="composer" onSubmit={submit}>
      <textarea aria-label="任务消息" maxLength={target ? 3000 : 4000} rows={2} value={message} onChange={event => setMessage(event.target.value)}
        placeholder={target ? '写下具体的工作请求…' : '在这项任务下留条消息…'} />
      {recipient?.kind === 'agent' && !invalidTarget && <div className="inputs-strip">
        <label>交给 Agent 的材料<select aria-label="引用交付物" value={reference} onChange={event => setReference(event.target.value)}>
          <option value="latest">{taskArtifacts.length ? '最新 · ' + taskArtifacts.at(-1).title : '暂无交付物'}</option>
          {taskArtifacts.toReversed().map(item => <option key={item.id} value={item.id}>{item.title} · {clock(item.createdAt)}</option>)}
          <option value="">仅用任务说明和讨论</option></select></label>
        {notes.length > 0 && <small>同时附上最近 {Math.min(notes.length, 6)} 条任务讨论</small>}
        {!recipient.online && <small>连接器离线。请求将排队，恢复连接后执行。</small>}
      </div>}
      {invalidTarget && <p className="error" role="status">该请求对象已不可用，请重新选择去向。</p>}
      <div className="composer-controls"><label className="select-shell"><span>@</span><select aria-label="选择请求对象" value={target} onChange={event => setTarget(event.target.value)}>
        <option value="">项目讨论</option>
        {invalidTarget && <option disabled value={target}>请求对象不可用</option>}
        {available.filter(item => task.status !== 'done').map(item => <option value={item.id} key={item.id}>{item.kind === 'agent' ? '唤醒' : '请关注'} {item.name}</option>)}
        {task.status !== 'done' && ungranted.map(item => <option disabled value={item.id} key={item.id}>{item.name} · 需 {name(project, item.ownerId)} 授权</option>)}
      </select><ChevronDown size={13} /></label><div className="composer-actions">
        {task.status !== 'done' && <Button type="button" icon={FileText} onClick={() => { setTab('output'); open({ type: 'delivery', taskId: task.id }); }}>提交交付物</Button>}
        <Button variant="primary" icon={target ? Zap : ArrowRight} disabled={!message.trim() || sending || Boolean(invalidTarget)}>{target ? '发送请求' : '发送'}</Button></div></div>
    </form>
  </section>;
}

function Workbar({ project, me, view, setView, open }) {
  const pending = project?.requests.filter(request => request.targetId === me.id && !request.acknowledgedAt).length;
  return <header className="workbar"><div className="bar-inner">
    <button className="workspace-switch" aria-label="切换或创建项目" aria-haspopup="dialog" title="切换或创建项目" onClick={() => open({ type: 'projects' })}>
      <Wordmark/><span className="switch-caption">切换项目 <ChevronDown size={13}/></span></button>
    {project && <nav className="work-nav" aria-label="项目导航">
      <button aria-current={view === 'overview' || view === 'task' ? 'page' : undefined} onClick={() => setView('overview')}>项目概览</button>
      <button aria-current={view === 'room' ? 'page' : undefined} onClick={() => setView('room')}>群会话</button>
      <button aria-current={view === 'activity' ? 'page' : undefined} onClick={() => setView('activity')}>活动记录</button>
    </nav>}
    <div className="bar-end">
      {project && <button className="roster-trigger" aria-label="展开项目成员" aria-haspopup="dialog" onClick={() => open({ type: 'people' })}>
        <Users size={17}/><span>成员</span>{Boolean(pending) && <b aria-label={pending + ' 条待关注请求'}>{pending}</b>}</button>}
      <button aria-label="我的账户" title={me.name} className="account-trigger" onClick={() => open({ type: 'account' })}>
        <Avatar participant={me} small/><span>{me.provider === 'demo' ? '演示身份' : me.name}</span></button>
    </div>
  </div></header>;
}

function People({ project, me, open, selectTask, runAction }) {
  const pending = project.requests.filter(request => request.targetId === me.id && !request.acknowledgedAt);
  const humans = project.members.filter(item => item.kind === 'human');
  const agents = project.members.filter(item => item.kind === 'agent');
  return <aside className="people-panel">
    <div className="panel-title"><p>{project.members.length} 位成员</p>
      {project.ownerId === me.id && <Button icon={UserPlus} onClick={() => open({ type: 'invite' })}>邀请成员</Button>}</div>
    <div className="member-group"><h3>人 <span>{humans.length}</span></h3>
      {humans.map(item => <button key={item.id} className="member-row" onClick={() => open({ type: 'member', memberId: item.id })}>
        <Avatar participant={item} /><span><strong>{item.name} {item.id === me.id && <small>你</small>}</strong><span>{item.peer ? '来自队友的设备' : item.login ? '@' + item.login : '演示成员'}</span></span><ChevronRight size={15} /></button>)}
    </div>
    <div className="member-group"><h3>Agent <span>{agents.length}</span></h3>
      {agents.map(item => <button key={item.id} className="member-row" onClick={() => open({ type: 'member', memberId: item.id })}>
        <Avatar participant={item} /><span><strong>{item.name}</strong><span>{item.disabled ? '已断开' : item.example ? '示例会话' : item.attached ? (item.provider === 'antigravity' ? 'Antigravity 桌面会话' : 'Codex 会话') : '首次唤醒时新建会话'}</span></span>
        <i className={`dot ${item.online ? 'green' : ''}`} title={item.example ? '示例运行记录' : item.online ? '连接器在线' : '连接器离线'} /></button>)}
      <Button variant="dashed" icon={Plus} onClick={() => open({ type: 'agent' })}>接入 Agent</Button>
    </div>
    <div className="people-footer"><h3><Bell size={15} /> 需要你关注 {pending.length > 0 && <span className="tag">{pending.length}</span>}</h3>
      {pending.length ? pending.map(item => <div className="attention" key={item.id}>
        <button onClick={() => selectTask(item.taskId)}>{name(project, item.actorId)} 请求关注 <ArrowUpRight size={13} /></button><p>{item.prompt}</p>
        <Button icon={Check} onClick={() => runAction(`requests/${item.id}`, {})}>确认收到</Button></div>) : <p className="muted">当前没有关注请求。</p>}
    </div>
  </aside>;
}

function Activity({ project, selectTask }) {
  return <section className="overview">
    <h1>活动记录</h1>
    {!project.events.length && <p className="muted">项目还没有活动。</p>}
    <div className="activity-list">{project.events.toReversed().map(event => <article key={event.id}>
      <Avatar participant={member(project, event.actorId)} small /><div><span><strong>{name(project, event.actorId)}</strong> {eventLabels[event.type]}{event.targetId && ` · ${name(project, event.targetId)}`}</span>
        {event.taskId && <button onClick={() => selectTask(event.taskId)}>{project.tasks.find(task => task.id === event.taskId)?.title} <ArrowUpRight size={12} /></button>}</div><time>{clock(event.at)}</time>
    </article>)}</div>
  </section>;
}

function TextForm({ fields, onSubmit, submitLabel, children }) {
  const [pending, setPending] = useState(false);
  return <form className="dialog-form" onSubmit={async event => {
    event.preventDefault();
    if (pending) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setPending(true);
    try { await onSubmit(values); } finally { setPending(false); }
  }}>
    {fields.map(({ key, label, placeholder, max, multiline, required }) => <label key={key}>{label}
      {multiline ? <textarea name={key} placeholder={placeholder} maxLength={max} required={required} rows={3} /> :
        <input name={key} placeholder={placeholder} maxLength={max} required={required} />}</label>)}
    {children}
    <Button variant="primary" icon={ArrowRight} disabled={pending}>{submitLabel}</Button>
  </form>;
}

function InviteDialog({ runAction, notify, local, project }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  async function connect(pause = false) {
    setBusy(true);
    try {
      const result = await runAction('devices', { pause });
      if (result) setCode(result.code || '');
    } finally { setBusy(false); }
  }
  const [url, setUrl] = useState('');
  const [pending, setPending] = useState(false);
  return <div className="dialog-form">
    {local && <>
      <p>把群码发给队友，在对方自己的工作台选择「输入群码」。持码人能读取群消息。</p>
      {code ? <><input readOnly aria-label="跨设备群码" value={code} onFocus={e => e.target.select()} />
        <Button icon={Copy} onClick={() => notify(writeClipboard(code), '已复制群码')}>复制群码</Button></> :
        <Button variant="primary" icon={Link2} disabled={busy} onClick={() => connect()}>{project.peerRoom && !project.peerRoom.paused ? '查看群码' : '生成群码'}</Button>}
      {project.peerRoom && !project.peerRoom.paused && <Button disabled={busy} onClick={() => connect(true)}>暂停本机同步</Button>}
    </>}
    <details open={!local}><summary>同一工作台的邀请链接</summary>
    <p className="muted">邀请链接仅可接受一次，24 小时失效。新成员可查看项目的群会话、任务和交付物。</p>
    {url ? <><input readOnly value={url} aria-label="项目邀请链接" /><Button icon={Copy} onClick={() => notify(writeClipboard(url), '已复制邀请链接')}>复制链接</Button></> :
      <Button icon={Link2} variant="primary" disabled={pending} onClick={async () => {
        setPending(true);
        try {
          const result = await runAction('invite', {});
          if (result) setUrl(new URL(`/#invite=${result.token}`, location.origin).href);
        } finally { setPending(false); }
      }}>生成邀请链接</Button>}</details>
  </div>;
}

function AgentDialog({ project, runAction, close, notify }) {
  const [provider, setProvider] = useState('codex');
  const [pinnedId, setPinnedId] = useState('');
  const [bridgeId, setBridgeId] = useState('');
  const [command, setCommand] = useState('');
  const [pending, setPending] = useState(false);
  const [threadId, setThreadId] = useState('');
  const [mode, setMode] = useState('auto');
  const bridges = project.bridges.filter(item => (item.provider || 'codex') === provider);
  const bridge = bridges.find(item => item.id === bridgeId) || bridges.find(item => item.online) || bridges[0];
  const desktop = provider === 'antigravity';
  const source = mode === 'auto' ? (bridge?.candidates.length ? 'existing' : 'new') : mode;
  const existing = desktop || source === 'existing';
  const validPin = !pinnedId || /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(pinnedId);
  const choose = event => { setBridgeId(event.target.value); setThreadId(''); setCommand(''); setMode('auto'); };
  const execute = async fn => {
    setPending(true);
    try { await fn(); } finally { setPending(false); }
  };
  return <div className="dialog-form">
    <label>Agent 工具<select value={provider} onChange={e => {
      setProvider(e.target.value); setBridgeId(''); setThreadId(''); setCommand(''); setMode('auto');
    }}><option value="codex">Codex</option><option value="antigravity">Antigravity</option></select></label>
    {desktop && <label>指定 IDE 会话 ID（可选）<input value={pinnedId} onChange={e => { setPinnedId(e.target.value.trim()); setCommand(''); }}
      placeholder="无项目目录的会话请填写 ID" aria-invalid={!validPin}/></label>}
    <details key={bridge?.online ? 'connected' : 'pairing'} open={!bridge?.online} className="bridge-settings">
      <summary><Terminal size={16}/>{bridge?.online ? `已连接 · ${bridge.name}` : '连接本机'}<ChevronDown size={15}/></summary>
      <div className="bridge-controls">
      {bridges.length > 0 && <label>连接器<select value={bridge?.id || ''} onChange={choose} aria-label="连接器">
        {!bridge && <option value="">选择连接器</option>}
        {bridges.map(item => <option key={item.id} value={item.id}>{item.name} · {item.online ? '在线' : item.lastSeen ? '离线' : '待连接'}</option>)}
      </select></label>}
      <Button icon={Plus} disabled={pending || (desktop && !validPin)} onClick={() => execute(async () => {
        const result = await runAction('bridges', { provider, name: `本地 ${desktop ? 'Antigravity' : 'Codex'} ${bridges.length + 1}` });
        if (result) {
          setBridgeId(result.id);
          setThreadId('');
          setCommand(`LOOP_BRIDGE_TOKEN=${result.token} npm run bridge -- --origin ${location.origin}${desktop ? ' --provider antigravity' + (pinnedId ? ' --session-id ' + pinnedId : '') : ''} --workspace "/path/to/shared-project"`);
        }
      })}>生成配对指令</Button>
      {command && <><p className="muted">在 Project Loop 仓库的终端运行，先把路径换成要分享的目录。</p>
        <pre className="terminal-code">{command}</pre><Button icon={Copy} onClick={() => notify(writeClipboard(command), '已复制配对指令')}>复制指令</Button></>}
      {bridge && <Button variant="quiet" disabled={pending} icon={X} onClick={() => execute(async () => {
        const result = await runAction(`bridges/${bridge.id}`, {});
        if (result) { setBridgeId(''); setThreadId(''); setCommand(''); }
      })}>{bridge.lastSeen ? '断开此连接器' : '撤销配对指令'}</Button>}
      </div>
    </details>
    {bridge?.online && <form className="dialog-form" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      execute(async () => {
        const ok = await runAction('agents', { bridgeId: bridge.id, name: fields.get('name'), threadId: existing ? threadId : null });
        if (ok) close();
      });
    }}>
      {!desktop && <label>会话来源<select value={source} onChange={event => setMode(event.target.value)}><option value="new">新建 Codex 会话</option><option value="existing">接入已有会话</option></select></label>}
      {existing && <label>本地会话<select aria-label="本地会话" required value={threadId} onChange={event => setThreadId(event.target.value)}>
        <option value="">{bridge.candidates.length ? '选择一条会话' : '目录内没有可接入的会话'}</option>
        {bridge.candidates.map(item => <option key={item.id} value={item.id}>{item.title} · {clock(item.updatedAt)}</option>)}
      </select><small>仅选择可以在本项目继续使用的会话。运行结果会分享给项目成员。</small></label>}
      <label>Agent 名称<input name="name" required maxLength={40} placeholder="队友在群里 @ 的名字" /></label>
      <Button icon={ArrowRight} variant="primary" disabled={pending || (existing && !threadId)}>加入项目</Button>
    </form>}
  </div>;
}

function MemberDialog({ project, participant, me, runAction }) {
  const control = participant.kind === 'agent' ? participant.ownerId === me.id && !participant.example && !participant.disabled : participant.id === me.id;
  const [pending, setPending] = useState(null);
  const sources = project.members.filter(item => item.id !== participant.id && !item.example && !item.disabled &&
    (!item.peer || (participant.kind === 'agent' && item.kind === 'human')));
  return <div className="dialog-form">
    <div className="member-summary"><Avatar participant={participant} /><div><strong>{participant.name}</strong><p className="muted">
      {participant.kind === 'agent' ? `Agent · ${name(project, participant.ownerId)} 管理` : participant.peer ? '来自队友的设备' : participant.login ? '@' + participant.login : '演示成员'}
    </p></div></div>
    <div className="subsection"><h3><Zap size={16} /> 谁可以发起请求</h3>
      <p className="muted">{control ? '授权仅在这个项目内生效。撤销后，相应的待执行请求会取消。' : '该成员或 Agent 的所有者可以调整授权。'}</p>
      {sources.length ? sources.map(source => {
        const own = participant.kind === 'agent' && source.id === participant.ownerId;
        const saving = pending?.sourceId === source.id;
        const allowed = saving ? pending.allowed : own || project.grants.some(grant => grant.sourceId === source.id && grant.targetId === participant.id);
        return <div key={source.id} className="grant-row"><Avatar participant={source} small /><span>{source.name}<small>{source.kind === 'agent' ? 'Agent' : '人'}</small></span>
          {control && !own ? <label className="checkbox"><input aria-label={`允许 ${source.name} 发起请求`} type="checkbox" checked={allowed} disabled={Boolean(pending)} onChange={async event => {
            const checked = event.target.checked;
            setPending({ sourceId: source.id, allowed: checked });
            try { await runAction('grants', { sourceId: source.id, targetId: participant.id, allowed: checked }); }
            finally { setPending(null); }
          }} /> {saving ? '保存中' : allowed ? '已授权' : '允许'}</label> : <span className="tag">{own ? '所有者' : allowed ? '已授权' : '未授权'}</span>}</div>;
      }) : <p className="muted">接入 Agent 或邀请成员后，即可添加授权。</p>}
    </div>
  </div>;
}

function Workspace() {
  const [config, setConfig] = useState(null);
  const [me, setMe] = useState(null);
  const [projects, setProjects] = useState([]);
  const [project, setProject] = useState(null);
  const [projectId, setProjectId] = useState('');
  const [taskId, setTaskId] = useState('');
  const [view, setView] = useState('overview');
  const [modal, open] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fetching, setFetching] = useState(false);
  const [invite, setInvite] = useState(() => sessionStorage.getItem('loop-invite'));

  useEffect(() => {
    if (new URLSearchParams(location.search).get('login') === 'github-failed') setError('GitHub 登录未完成，请重试。');
    let version = 0;
    async function receiveLink() {
      const sequence = ++version;
      const params = new URLSearchParams(location.hash.slice(1));
      const token = params.get('invite');
      const ticket = params.get('ticket');
      if (token) {
        sessionStorage.setItem('loop-invite', token);
        setInvite(token);
      }
      if (token || ticket) history.replaceState(null, '', location.pathname + location.search);
      try {
        const config = await api('/api/me');
        if (sequence !== version) return;
        setConfig(config);
        const person = ticket ? (await api('/auth/local/consume', { ticket })).person : config.person;
        if (sequence === version) setMe(previous => previous?.id === person?.id ? previous : person);
      } catch (error) {
        if (sequence === version) setError(error.message);
      }
    }
    receiveLink();
    window.addEventListener('hashchange', receiveLink);
    return () => { version++; window.removeEventListener('hashchange', receiveLink); };
  }, []);

  function showLocation(id, pane, task = '', push = true) {
    const url = new URL(location.href);
    url.searchParams.delete('login');
    for (const [key, value] of Object.entries({ project: id, task, view: ['activity','room'].includes(pane) ? pane : '' })) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== location.href) {
      if (push) history.pushState(null, '', url);
      else history.replaceState(null, '', url);
    }
    setProjectId(id);
    setTaskId(task);
    setView(pane);
  }

  function selectProject(id) { showLocation(id, 'overview'); }
  function paneFrom(params) {
    const view = params.get('view');
    return ['activity','room'].includes(view) ? view : 'overview';
  }

  useEffect(() => {
    function restore() {
      const params = new URLSearchParams(location.search);
      const id = params.get('project');
      if (projects.some(project => project.id === id)) {
        const task = params.get('task') || '';
        showLocation(id, task ? 'task' : paneFrom(params), task, false);
      }
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [projects]);

  useEffect(() => {
    if (!me) return;
    let active = true;
    setFetching(true);
    (async () => {
      let joined;
      if (invite && sessionStorage.getItem('loop-invite') === invite) {
        try { joined = (await api('/api/join', { token: invite })).id; }
        catch (error) { if (active) setError(error.message); }
        finally { if (sessionStorage.getItem('loop-invite') === invite) sessionStorage.removeItem('loop-invite'); }
      }
      const list = await api('/api/projects');
      if (!active) return;
      setProjects(list);
      const remembered = localStorage.getItem(`loop-project-${me.id}`);
      const params = new URLSearchParams(location.search);
      const linked = list.find(item => item.id === params.get('project'))?.id;
      const id = joined || linked || list.find(item => item.id === remembered)?.id || list[0]?.id || '';
      const task = !joined && id === linked ? params.get('task') || '' : '';
      showLocation(id, task ? 'task' : joined ? 'room' : id === linked || !params.has('project') ? paneFrom(params) : 'overview', task, false);
    })().catch(error => { if (active) setError(error.message); })
      .finally(() => { if (active) setFetching(false); });
    return () => { active = false; };
  }, [me, invite]);

  const generation = useRef(0);
  useEffect(() => {
    if (!me || !projectId) return;
    let active = true;
    let timer;
    localStorage.setItem(`loop-project-${me.id}`, projectId);
    async function refresh() {
      const sequence = generation.current;
      try {
        const updated = await api(`/api/projects/${projectId}`);
        if (active && generation.current === sequence) setProject(updated);
      } catch (error) {
        if (active) setError(error.message);
      } finally {
        if (active) timer = setTimeout(refresh, 1400);
      }
    }
    refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [me, projectId]);

  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(''), 3200);
    return () => clearTimeout(timeout);
  }, [notice]);

  function selectTask(id) {
    showLocation(projectId, 'task', id);
  }

  async function action(path, body) {
    setError('');
    try {
      const result = await api(`/api/projects/${projectId}/${path}`, body);
      const sequence = ++generation.current;
      try {
        const updated = await api(`/api/projects/${projectId}`);
        if (generation.current === sequence) setProject(updated);
      } catch { setNotice('已保存，正在刷新项目。'); }
      return result;
    } catch (error) { setError(error.message); return null; }
  }

  async function notify(work, message) {
    try { await work; setNotice(message); }
    catch { setError('复制失败，可以手动选中内容复制。'); }
  }

  function login(person) {
    setError('');
    setMe(person);
  }
  async function logout() {
    try { await api('/auth/logout', {}); }
    catch (error) { return setError(error.message); }
    setMe(null);
    setProject(null);
    setProjects([]);
    setProjectId('');
    setError('');
  }

  if (!config) return <div className="boot"><Logo /><p role="status">{error || '正在加载工作台…'}</p></div>;
  if (!me) return <Login config={config} onLogin={login} error={error} invited={Boolean(invite && sessionStorage.getItem('loop-invite') === invite)} />;
  const current = project?.id === projectId ? project : null;
  const task = current?.tasks.find(item => item.id === taskId);
  const desk = new URLSearchParams(location.search).get('desk');
  const close = () => open(null);
  let dialog;
  if (modal?.type === 'project') dialog = <Modal title="创建项目" close={close}>
    <TextForm fields={[
      { key: 'name', label: '项目名称', required: true, max: 70, placeholder: '例如，Launch Studio' },
      { key: 'description', label: '项目目标', multiline: true, max: 1000, placeholder: '这个项目希望完成什么？' },
    ]} submitLabel="创建项目" onSubmit={async fields => {
      setError('');
      try {
        const item = await api('/api/projects', fields);
        setProjects(list => [...list, { ...item, ...fields }]);
        selectProject(item.id);
        close();
      } catch (error) { setError(error.message); }
    }} />
  </Modal>;
  if (modal?.type === 'join-device') dialog = <Modal title="输入群码" close={close}>
    <TextForm fields={[{ key: 'code', label: '跨设备群码', required: true, max: 650 }]} submitLabel="加入群会话" onSubmit={async fields => {
      try {
        const joined = await api('/api/peer-join', fields);
        setProjects(await api('/api/projects'));
        setError('');
        showLocation(joined.id, 'room');
        close();
      } catch (error) { setError(error.message); }
    }}/>
  </Modal>;
  if (current && modal?.type === 'task') dialog = <Modal title="新建任务" close={close}>
    <TextForm fields={[
      { key: 'title', label: '任务名称', required: true, max: 100 },
      { key: 'brief', label: '要做什么', required: true, multiline: true, max: 4000 },
      { key: 'acceptance', label: '怎样算完成', multiline: true, max: 2000 },
    ]} submitLabel="创建任务" onSubmit={async fields => {
      const task = await action('tasks', fields);
      if (task) { selectTask(task.id); close(); }
    }} />
  </Modal>;
  if (current && modal?.type === 'invite') dialog = <Modal title="邀请成员" close={close}>
    <InviteDialog runAction={action} notify={notify} local={config.peerCapable} project={current} />
  </Modal>;
  if (current && modal?.type === 'delivery') dialog = <Modal title="提交交付物" close={close}>
    <TextForm fields={[
      { key: 'title', label: '交付物标题', required: true, max: 100 },
      { key: 'content', label: '交付物内容', required: true, multiline: true, max: 20_000 },
    ]} submitLabel="提交交付物" onSubmit={async fields => {
      const { referenceOnly, ...document } = fields;
      if (await action('artifacts', { ...document, purpose: referenceOnly ? 'reference' : 'delivery', taskId: modal.taskId })) {
        close();
        setNotice(referenceOnly ? '参考材料已保存到任务。' : '交付物已保存到任务。');
      }
    }}>
      <label className="checkbox"><input name="referenceOnly" type="checkbox" />仅作为参考材料，无需验收</label>
    </TextForm>
  </Modal>;
  if (current && modal?.type === 'agent') dialog = <Modal title="接入 Agent" close={close}>
    <AgentDialog project={current} runAction={action} close={close} notify={notify} />
  </Modal>;
  if (current && modal?.type === 'member') {
    const participant = member(current, modal.memberId);
    if (participant) dialog = <Modal title="成员与授权" close={close}><MemberDialog project={current} participant={participant} me={me} runAction={action} /></Modal>;
  }
  if (current && modal?.type === 'artifact') {
    const output = modal.artifact;
    dialog = <Modal title={output.title} description={`${name(current, output.actorId)} · ${clock(output.createdAt)}`} close={close}>
      <pre className="artifact-content">{output.content}</pre>
      <Button icon={Copy} onClick={() => notify(writeClipboard(output.content), '已复制交付物')}>复制内容</Button>
    </Modal>;
  }
  if (modal?.type === 'projects') dialog = <Modal title="切换项目" close={close}>
    <div className="project-options">{projects.map(item => <button key={item.id} aria-current={item.id === projectId ? 'true' : undefined}
      onClick={() => { selectProject(item.id); close(); }}><Folder size={17}/><strong>{item.name}</strong>{item.id === projectId && <Check size={16}/>}</button>)}</div>
    <Button icon={Plus} onClick={() => open({ type: 'project' })}>创建项目</Button>
    {config.peerCapable && <Button icon={Link2} onClick={() => open({ type: 'join-device' })}>输入群码</Button>}
  </Modal>;
  if (modal?.type === 'account') dialog = <Modal title="我的账户" close={close}>
    <div className="member-summary"><Avatar participant={me}/><div><strong>{me.name}</strong><p className="muted">{me.provider === 'demo' ? '演示身份' : '@' + me.login}</p></div></div>
    <Button onClick={async () => { await logout(); close(); }}>退出</Button>
  </Modal>;
  if (current && modal?.type === 'people') dialog = <Modal title="项目成员" close={close}>
    <People project={current} me={me} open={open} selectTask={id => { close(); selectTask(id); }} runAction={action}/>
  </Modal>;
  return <div className="workspace">
    <Workbar project={current} me={me} view={view} setView={pane => showLocation(projectId, pane)} open={open}/>
    <div className={current ? "work-column desk-spread" : "work-column"}>
      {current && <ProjectIndex project={current} me={me} open={open} overview={view === 'overview' && desk !== 'relay' && desk !== 'proof'}/>}
      <main className="work">
        {current ? view === 'room' ? <ProjectRoom key={me.id+projectId} project={current} me={me} runAction={action}/> :
          view === 'activity' ? <Activity project={current} selectTask={selectTask} /> :
          view === 'task' && task ? <><div className="task-path"><button onClick={() => showLocation(projectId, 'overview')}><ArrowLeft size={14}/>{current.name}</button>
            <label>切换任务<ChevronDown size={13}/><select aria-label="切换任务" value={task.id} onChange={e => selectTask(e.target.value)}>{current.tasks.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label></div>
            <TaskView notify={notify} key={me.id + task.id} task={task} project={current} me={me} runAction={action} open={open} /></> :
          (desk === 'relay' || desk === 'proof') ? <DeskPreview key={projectId} mode={desk} project={current} who={id => name(current,id)} open={open} selectTask={selectTask}/> :
          <Overview enterRoom={() => showLocation(projectId, 'room')} key={projectId} who={id => name(current, id)} me={me} project={current} open={open} selectTask={selectTask} /> :
          <section className="overview empty-project"><Folder size={25} /><h1>{fetching || projectId ? '正在载入项目…' : '创建你的第一个项目'}</h1>
            {!fetching && !projectId && <><p className="muted">从一个清楚的项目目标开始，再邀请同事和 Agent 加入。</p><Button variant="primary" icon={Plus} onClick={() => open({ type: 'project' })}>创建项目</Button>{config.peerCapable && <Button icon={Link2} onClick={() => open({ type: 'join-device' })}>输入群码</Button>}</>}</section>}
      </main>
    </div>
    {dialog}
    {(error || notice) && <div className={`toast ${error ? 'toast-error' : ''}`} role={error ? 'alert' : 'status'}><span>{error || notice}</span><button className="icon-button" aria-label="关闭提示" onClick={() => { setError(''); setNotice(''); }}><X size={16} /></button></div>}
  </div>;
}

createRoot(document.getElementById('root')).render(<Workspace />);
