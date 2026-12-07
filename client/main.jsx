import {HandoffForm} from './Handoffs.jsx';
import { DecisionDetail, ProposalForm, TaskCollaboration, TaskPlanForm, WorkUpdateForm } from './TeamWork.jsx';
import { nativeMac, nodeTool } from './local-command.js';
import { SelectField } from './SelectField.jsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, AtSign, Bell, Check, ChevronDown, ChevronRight,
  Code2, Copy, FileText, Folder, GitFork, Link2, ListFilter,
  MessageSquare, Plus, Radio, Terminal, User, UserPlus, Users, X, Zap,
} from 'lucide-react';
import { localizeError } from './i18n-errors.js';
import { providerName, sessionCapabilities, validProvider } from '../shared/providers.mjs';
import { api, writeClipboard } from './api.js';
import { LocaleProvider, LanguageSwitch, formatTime, useLocale } from './i18n.jsx';
import { Overview, phaseText, taskPhase } from './Overview.jsx';
import { ProjectIndex } from './ProjectIndex.jsx';
import { fileReference } from './file-index.js';
import { ProjectRoom } from './ProjectRoom.jsx';
import { MentionsPanel, personalMentions, SharedTaskUpdates, workbenchTasks } from './SharedWork.jsx';
import { ReporterSettings } from './ReporterSettings.jsx';
import { DeskPreview } from './DeskPreview.jsx';
import { Imprint, Wordmark } from './Imprint.jsx';
import projectLoopIcon from './project-loop.png';
import '@fontsource/instrument-serif/latin-400.css';
import '@fontsource/instrument-serif/latin-400-italic.css';
import './styles.css';
import './edition.css';
import './workbench.css';
import './controls.css';

const feedback = (value, locale, t) => Array.isArray(value) ? t(...value) : localizeError(value, locale);
const member = (project, id) => project.members.find(item => item.id === id);
const memberName = (project, id, t) => member(project, id)?.name || t('Project member', '项目成员');
const fitField = (text, limit) => text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '');
const runLabels = { queued: ['Queued', '等待执行'], running: ['Running', '运行中'], completed: ['Completed', '已回传'], failed: ['Failed', '运行失败'], cancelled: ['Canceled', '已取消'] };
const eventLabels = {
  task: ['created a task', '创建了任务'], wake: ['requested an agent run', '发起了唤醒'], running: ['started a run', '开始执行'], completed: ['returned a result', '回传了结果'],
  failed: ['encountered a run failure', '执行失败'], cancelled: ['canceled a request', '取消了请求'], accepted: ['accepted a task', '验收了任务'], reopened: ['reopened a task', '重新打开了任务'],
  note: ['left a comment', '留下了讨论'], join: ['joined the project', '加入了项目'], attention: ['requested a review', '请求成员关注'], acknowledged: ['acknowledged a request', '确认了关注请求'],
  granted: ['updated request permissions', '更新了唤醒授权'], revoked: ['revoked request permissions', '撤销了唤醒授权'], agentJoined: ['connected an agent', '接入了 Agent'], bridgeRevoked: ['disconnected a bridge', '断开了连接器'],
  claimed: ['claimed a task', '接手了任务'], unclaimed: ['released a task', '释放了任务'], delivered: ['submitted a deliverable', '提交了交付物'], referenceAdded: ['added a reference', '添加了参考材料'],
};

function Logo() {
  return <span className="brand"><img className="brand-icon" src={projectLoopIcon} alt="" width="32" height="32"/><Wordmark/></span>;
}

function Avatar({ participant, small = false }) {
  const agent = participant?.kind === 'agent';
  return <span className={`avatar ${agent ? 'agent' : 'human'} ${small ? 'sm' : ''}`} aria-hidden="true">
    {agent ? <Code2 size={small ? 13 : 17} /> : (Array.from(participant?.name || '')[0] || <User size={14} />)}
  </span>;
}

function Button({ icon: Icon, children, variant = '', ...props }) {
  return <button className={`button ${variant}`} {...props}>{Icon && <Icon size={15} />}{children}</button>;
}

function Modal({ title, close, children, description }) {
  const { t } = useLocale();
  const panel = useRef();
  useEffect(() => {
    const dialog = panel.current;
    const previous = document.activeElement;
    const origin = previous?.closest('section, nav, aside');
    const oldOverflow = document.body.style.overflow;
    const focusable = 'button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), summary, [tabindex="0"]';
    function controls(scope) {
      return Array.from(scope?.querySelectorAll(focusable) || [])
        .filter(element => element.tabIndex >= 0 && element.getClientRects().length);
    }
    function isActive() {
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      return dialogs[dialogs.length - 1] === dialog;
    }
    function keepFocus() {
      if (isActive() && !dialog.contains(document.activeElement)) dialog.focus({preventScroll: true});
    }
    function keydown(event) {
      if (!isActive() || dialog.querySelector('[role="listbox"]')) return;
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = controls(dialog);
      const first = items[0] || dialog, last = items.at(-1) || dialog;
      const focused = document.activeElement;
      if (!items.includes(focused) || (event.shiftKey ? focused === first : focused === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
    document.body.style.overflow = 'hidden';
    dialog.focus();
    document.addEventListener('keydown', keydown, true);
    document.addEventListener('focusin', keepFocus);
    const observer = new MutationObserver(keepFocus);
    observer.observe(dialog, {childList: true, subtree: true});
    return () => {
      observer.disconnect();
      document.removeEventListener('keydown', keydown, true);
      document.removeEventListener('focusin', keepFocus);
      document.body.style.overflow = oldOverflow;
      const restore = previous?.isConnected && previous !== document.body ? previous :
        (origin?.isConnected && controls(origin)[0]) || document.querySelector('.work-nav [aria-current], .workspace-switch');
      restore?.focus({preventScroll: true});
    };
  }, [close]);
  return <div className="overlay" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <section ref={panel} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal-title"><h2>{title}</h2><button className="icon-button" aria-label={t('Close', '关闭')} onClick={close}><X size={19} /></button></div>
      {description && <p className="muted">{description}</p>}
      {children}
    </section>
  </div>;
}

function DesktopLink({ project }) {
  const { t } = useLocale();
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  return <div className="dialog-form">
    <Button icon={Link2} disabled={pending} onClick={async () => {
      setPending(true);
      try { setUrl((await api('/auth/desktop/link', {project})).url); setError(''); }
      catch (err) { setError(err.message); }
      finally { setPending(false); }
    }}>{t('Create Mac sign-in link', '生成 Mac 登录链接')}</Button>
    {url && <label>{t('Personal sign-in link · valid for 2 minutes', '个人登录链接 · 两分钟内有效')}
      <input readOnly value={url} onFocus={event => event.target.select()}/>
      <small>{t('Copy this link. In Project Loop for Mac, press ⌘O and paste it.', '复制链接，在 Mac 版 Project Loop 中按 ⌘O 粘贴。')}</small>
    </label>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

function Login({ config, onLogin, error, invited }) {
  const { t, locale } = useLocale();
  const [demoName, setDemoName] = useState('');
  const [sample, setSample] = useState(!invited);
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState('');
  useEffect(() => { if (invited) setSample(false); }, [invited]);
  return <main className="login">
    <div className="login-main">
      <div className="book-cover"><Wordmark/><Imprint seed="Project Loop"/>
        <div className="colophon"><span>{t('A project notebook for people and agents', '人和 Agent 的项目工作簿')}</span><strong>moolukk</strong></div>
      </div>
      <div className="login-copy">
        <div className="login-language"><LanguageSwitch/></div>
        <h1>{invited ? t('Join your project', '加入受邀项目') : t('Open your workspace', '进入项目工作台')}</h1>
        {invited && <div className="callout"><UserPlus size={16} /> {t('Sign in to accept the invitation.', '登录后即可接受邀请。')}</div>}
        {config.github && (!nativeMac || !config.localGithub) && <a className="button primary" href="/auth/github"><GitFork size={17} /> {t('Sign in with GitHub', '使用 GitHub 登录')} <ArrowUpRight size={14} /></a>}
        {config.localGithub && nativeMac && <a className="button primary" href="projectloop-action:github-login"><GitFork size={17}/>{t('Sign in with GitHub', '使用 GitHub 登录')}</a>}
        {config.localGithub && !nativeMac && <div className="local-instructions">
          <div><Terminal size={16} /> {config.github ? t('Or use the GitHub CLI on this device', '或使用本机 GitHub CLI') : t('Sign in with your local GitHub account', '使用本机 GitHub 登录')}</div>
          <p>{config.windowsPortable ? t('Sign in with gh, then double-click this file in your Project Loop folder', '登录本机 GitHub CLI 后，双击解压目录中的文件') : t('Run this in the Project Loop repository', '在 Project Loop 仓库目录打开终端，运行')}</p>
          <code>{config.windowsPortable ? 'GitHub Login.cmd' : 'npm run login -- --open'}</code>
        </div>}
        {nativeMac && config.desktopHandoff && <a className="button" href="projectloop-action:open-workspace">{t('Open workspace link…', '打开工作台链接…')}</a>}
        {config.demo && <form className="login-form" onSubmit={async event => {
          event.preventDefault();
          setPending(true);
          setFormError('');
          try { onLogin((await api('/auth/demo', { name: demoName, sample, locale })).person); }
          catch (error) { setFormError(error.message); }
          finally { setPending(false); }
        }}>
          <label htmlFor="demo-name">{t('Demo profile', '演示身份')}</label>
          <div className="inline-form"><input id="demo-name" placeholder={t('Your display name', '输入你的显示名称')} value={demoName} onChange={event => setDemoName(event.target.value)} maxLength={40} required />
            <Button icon={ArrowRight} variant={config.github ? '' : 'primary'} disabled={pending}>{t('Enter demo', '进入演示')}</Button></div>
          <label className="checkbox"><input type="checkbox" checked={sample} onChange={event => setSample(event.target.checked)} /> {t('Include the sample project', '带入示例项目')}</label>
        </form>}
        {!config.localGithub && !config.github && !config.demo && <p className="muted">{t('Sign-in has not been configured for this workspace.', '工作台尚未配置登录方式。')}</p>}
        {(error || formError) && <p className="error" role="alert">{feedback(formError || error, locale, t)}</p>}
      </div>
    </div>
  </main>;
}

function TaskTitle({ project, task, me, onEditStatus, onClaim, copyLink, enterRoom }) {
  const { t, locale } = useLocale();
  const index = project.tasks.findIndex(item => item.id === task.id);
  const complete = task.status === 'done';
  return <>
    <div className="title-row">
      <div className="status-line"><span className="task-number">LOOP-{String(index + 1).padStart(2, '0')}</span><span className={`tag ${complete ? 'green-tag' : ''}`}><span className="dot" />{phaseText(taskPhase(project, task), t)}</span></div>
      <div className="composer-actions"><button className="icon-button" aria-label={t('Copy task link', '复制任务链接')} title={t('Copy task link', '复制任务链接')} onClick={copyLink}><Link2 size={16}/></button>
      <Button icon={complete ? ArrowLeft : Check} onClick={onEditStatus}>{complete ? t('Reopen', '重新打开') : t('Accept task', '验收任务')}</Button></div>
    </div>
    <h1>{task.title}</h1>
    <p className="task-brief">{task.brief}</p>
    {task.sourceMessageId && <button className="source-ref" onClick={() => enterRoom(task.sourceMessageId)}>
      <MessageSquare size={14}/>{t('View source message', '查看来源消息')}<ArrowUpRight size={12}/>
    </button>}
    <div className="assignee"><User size={15} /><span>{task.assigneeId ? t('Assigned to', '负责人') + ' · ' + memberName(project, task.assigneeId, t) : t('Unassigned', '尚未分配负责人')}</span>
      {!complete && !project.sharedWork?.some(w=>w.id===task.id && (w.planRevision || w.handoffs?.length)) && (!task.assigneeId || task.assigneeId === me.id) && <button onClick={() => onClaim(!task.assigneeId)}>
        {task.assigneeId ? t('Release task', '释放任务') : t('Claim task', '接手任务')}</button>}</div>
    {task.acceptance && <div className="acceptance"><ListFilter size={17} /><div><strong>{t('Acceptance criteria', '验收要求')}</strong><p>{task.acceptance}</p></div></div>}
    {complete && <p className="review-by"><Check size={14} /> {memberName(project, task.reviewedBy, t)} {t('accepted this task ·', '已验收 ·')} {formatTime(task.reviewedAt, locale)}</p>}
  </>;
}

function RunCard({ run, project, details, cancel }) {
  const { t, locale } = useLocale();
  const author = member(project, run.targetId);
  const output = project.artifacts.find(item => item.id === run.artifactId);
  const source = project.artifacts.find(item => item.id === run.sources?.artifactId);
  return <article className="run-card">
    <header className="run-head">
      <Avatar participant={author} small />
      <div className="run-identity"><strong>{author?.name || 'Agent'}</strong><span>{memberName(project, run.actorId, t)} {run.parentRunId ? t('handed off this run', '接力') : t('requested this run', '唤醒')} · {formatTime(run.createdAt, locale)}</span></div>
      <span className={`tag status-${run.status}`}><span className="dot" />{runLabels[run.status] ? t(...runLabels[run.status]) : run.status}</span>
    </header>
    <div className="run-body">
      <p className="run-prompt">{run.prompt}</p>
      {source && <button className="source-ref" onClick={() => details(source)}>
        <Link2 size={13}/> {t('Reference ·', '引用 ·')} {source.title}</button>}
      {run.summary && <p>{run.summary}</p>}
      {run.error && <p className="error">{localizeError(run.error, locale)}</p>}
      {run.handoffError && <p className="error">{t('Handoff did not start. ', '交接未执行。')}{localizeError(run.handoffError, locale)}</p>}
      {cancel && <Button onClick={cancel}>{t('Cancel request', '取消请求')}</Button>}
      {output && <button className="artifact-link" onClick={() => details(output)}>
        <span className="file-icon"><FileText size={17} /></span>
        <span><strong>{output.title}</strong><small>{t('Open deliverable', '查看交付物')}</small></span><ArrowUpRight size={16} />
      </button>}
    </div>
  </article>;
}

function TaskView({ project, task, me, runAction, open, notify, enterRoom }) {
  const { t, locale } = useLocale();
  const draftKey = ['loop-draft', me.id, project.id, task.id].join('/');
  const [draft] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(draftKey)) || {}; } catch { return {}; }
  });
  const [tab, setTab] = useState('output');
  const [sharing, setSharing] = useState(false);
  const shared = project.sharedWork?.find(work => work.id === task.id);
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
    <div className="task-top"><TaskTitle project={project} task={task} me={me} enterRoom={enterRoom} copyLink={() => notify(writeClipboard(location.href), ['Task link copied.', '已复制任务链接'])} onClaim={claim => runAction(`tasks/${task.id}`, { claim })}
      onEditStatus={() => runAction(`tasks/${task.id}`, { status: task.status === 'done' ? 'open' : 'done' })} /></div>
    {shared && <TaskCollaboration {...{me,project,open,enterRoom}} work={shared}/>}
    {shared ? <SharedTaskUpdates work={shared} {...{project, me, enterRoom}}/> : task.status !== 'done' && <button className="source-ref" disabled={sharing} onClick={async () => {
      setSharing(true);
      try { await runAction('share-task/' + task.id, {}); }
      finally { setSharing(false); }
    }}><MessageSquare size={14}/>{t('Share task title and status with room', '向群里分享任务名称和状态')}</button>}
    <div className="task-tabs" role="tablist" aria-label={t('Task details', '任务详情')}>
      <button role="tab" aria-selected={tab === 'output'} onClick={() => setTab('output')}><FileText size={15} /> {t('Runs & deliverables', '运行与交付')} <span>{taskRuns.length + deliveries.length}</span></button>
      <button role="tab" aria-selected={tab === 'discussion'} onClick={() => setTab('discussion')}><MessageSquare size={15} /> {t('Discussion', '讨论')} <span>{notes.length + requests.length}</span></button>
    </div>
    <div className="task-content" role="tabpanel">
      {tab === 'output' ? <>
        {!taskRuns.length && !deliveries.length && <div className="empty-inline"><Radio size={19} /><div><strong>{t('No runs yet', '还没有运行记录')}</strong><p>{t('Submit a deliverable to this task. ', '成员可以提交交付物。')}{!project.members.some(item => item.kind === 'agent' && !item.example && !item.disabled) ? <button className="source-ref" onClick={() => open({ type: 'agent' })}>{t('Connect a local agent', '接入本地 Agent')}</button> : t('Select an authorized agent below to request a run.', '已获授权的 Agent 可在下方选择。')}</p></div></div>}
        {[...taskRuns, ...deliveries].sort((a, b) => (b.finishedAt || b.createdAt).localeCompare(a.finishedAt || a.createdAt)).map(item => item.runId === null ?
          <article className="run-card" key={item.id}><header className="run-head"><Avatar participant={member(project, item.actorId)} small />
            <div className="run-identity"><strong>{memberName(project, item.actorId, t)}</strong><span>{formatTime(item.createdAt, locale)}</span></div></header>
            <div className="run-body"><button className="artifact-link" onClick={() => open({ type: 'artifact', artifact: item })}>
              <span className="file-icon"><FileText size={17} /></span><span><strong>{item.title}</strong><small>{item.purpose === 'reference' ? t('Open reference', '查看参考材料') : t('Open deliverable', '查看交付物')}</small></span><ArrowUpRight size={16} />
            </button></div></article> : <RunCard key={item.id} run={item} project={project} details={artifact => open({ type: 'artifact', artifact })}
              cancel={item.status === 'queued' && (item.actorId === me.id || member(project, item.targetId)?.ownerId === me.id) ? () => runAction(`runs/${item.id}`, {}) : null} />)}
      </> :
        <div className="discussions">
          {!notes.length && !requests.length && <div className="empty-inline"><MessageSquare size={19} /><div><strong>{t('No comments yet', '还没有讨论')}</strong><p>{t('Leave a comment or request a review.', '在任务下留一条消息，或请授权成员关注。')}</p></div></div>}
          {notes.map(note => <article key={note.id} className="discussion"><Avatar participant={member(project, note.actorId)} small /><div><strong>{memberName(project, note.actorId, t)}</strong> <time>{formatTime(note.at, locale)}</time><p>{note.text}</p></div></article>)}
          {requests.map(request => <article key={request.id} className="discussion"><Avatar participant={member(project, request.actorId)} small /><div><strong>{memberName(project, request.actorId, t)}</strong> <time>{formatTime(request.createdAt, locale)}</time><p>{t(`Asked ${memberName(project, request.targetId, t)} to review`, `请求 ${memberName(project, request.targetId, t)} 关注`)}</p><p>{request.prompt}</p>
            {request.acknowledgedAt ? <span className="tag green-tag">{t('Acknowledged', '已确认')}</span> : request.targetId === me.id && <Button icon={Check} onClick={() => runAction(`requests/${request.id}`, {})}>{t('Acknowledge', '确认收到')}</Button>}</div></article>)}
        </div>}
    </div>
    <form className="composer" onSubmit={submit}>
      <textarea aria-label={t('Task message', '任务消息')} maxLength={target ? 3000 : 4000} rows={2} value={message} onChange={event => setMessage(event.target.value)}
        placeholder={target ? t('Describe the work you need…', '写下具体的工作请求…') : t('Leave a comment on this task…', '在这项任务下留条消息…')} />
      {recipient?.kind === 'agent' && !invalidTarget && <div className="inputs-strip">
        <label>{t('Context for the agent', '交给 Agent 的材料')}<SelectField aria-label={t('Referenced deliverable', '引用交付物')} value={reference} onValueChange={setReference}>
          <option value="latest">{taskArtifacts.length ? t('Latest · ', '最新 · ') + taskArtifacts.at(-1).title : t('No deliverables yet', '暂无交付物')}</option>
          {taskArtifacts.toReversed().map(item => <option key={item.id} value={item.id}>{item.title} · {formatTime(item.createdAt, locale)}</option>)}
          <option value="">{t('Task brief and discussion only', '仅用任务说明和讨论')}</option></SelectField></label>
        {notes.length > 0 && <small>{t(`Includes recent task comments (${Math.min(notes.length, 6)})`, `同时附上最近 ${Math.min(notes.length, 6)} 条任务讨论`)}</small>}
        {!recipient.online && <small>{t('The bridge is offline. Your request will run when it reconnects.', '连接器离线。请求将排队，恢复连接后执行。')}</small>}
      </div>}
      {invalidTarget && <p className="error" role="status">{t('This recipient is unavailable. Choose another recipient.', '该请求对象已不可用，请重新选择去向。')}</p>}
      <div className="composer-controls"><label className="select-shell"><span>@</span><SelectField aria-label={t('Request recipient', '选择请求对象')} value={target} onValueChange={setTarget}>
        <option value="">{t('Project discussion', '项目讨论')}</option>
        {invalidTarget && <option disabled value={target}>{t('Recipient unavailable', '请求对象不可用')}</option>}
        {available.filter(item => task.status !== 'done').map(item => <option value={item.id} key={item.id}>{item.kind === 'agent' ? t('Wake', '唤醒') : t('Request review from', '请关注')} {item.name}</option>)}
        {task.status !== 'done' && ungranted.map(item => <option disabled value={item.id} key={item.id}>{item.name} · {t(`Requires permission from ${memberName(project, item.ownerId, t)}`, `需 ${memberName(project, item.ownerId, t)} 授权`)}</option>)}
      </SelectField></label><div className="composer-actions">
        {task.status !== 'done' && <Button type="button" icon={FileText} onClick={() => { setTab('output'); open({ type: 'delivery', taskId: task.id }); }}>{t('Submit deliverable', '提交交付物')}</Button>}
        <Button variant="primary" icon={target ? Zap : ArrowRight} disabled={!message.trim() || sending || Boolean(invalidTarget)}>{target ? t('Send request', '发送请求') : t('Send', '发送')}</Button></div></div>
    </form>
  </section>;
}

function Workbar({ project, me, view, setView, open, mentions, unread }) {
  const { t } = useLocale();
  const pending = project?.requests.filter(request => request.targetId === me.id && !request.acknowledgedAt).length;
  return <header className="workbar"><div className="bar-inner">
    <button className="workspace-switch" aria-label={t('Switch or create a project', '切换或创建项目')} aria-haspopup="dialog" title={t('Switch or create a project', '切换或创建项目')} onClick={() => open({ type: 'projects' })}>
      <Logo/><ChevronDown className="switch-chevron" size={13} aria-hidden="true"/></button>
    {project && <nav className="work-nav" aria-label={t('Project navigation', '项目导航')}>
      <button aria-current={view === 'overview' || view === 'task' ? 'page' : undefined} onClick={() => setView('overview')}>{t('Workbench', '项目概览')}</button>
      <button aria-current={view === 'room' ? 'page' : undefined} onClick={() => setView('room')}>{t('Project room', '群会话')}</button>
      <button aria-current={view === 'activity' ? 'page' : undefined} onClick={() => setView('activity')}>{t('Activity', '活动记录')}</button>
      {(mentions.length > 0 || view === 'mentions') && <button className="mentions-tab" aria-label={t('Mentions','提到我')} title={unread ? t(`${unread} unread mentions`, `${unread} 条未读点名`) : t('Mentions','提到我')} aria-current={view === 'mentions' ? 'page' : undefined} onClick={() => setView('mentions')}>
        <AtSign size={14}/>{t('Mentions','提到我')}{unread > 0 && <b aria-hidden="true">{unread}</b>}</button>}
    </nav>}
    <div className="bar-end">
      <LanguageSwitch/>
      {project && <button className="roster-trigger" aria-label={t('Show project members', '展开项目成员')} aria-haspopup="dialog" onClick={() => open({ type: 'people' })}>
        <Users size={17}/><span>{t('Members', '成员')}</span>{Boolean(pending) && <b aria-label={pending + t(pending === 1 ? ' pending request' : ' pending requests', ' 条待关注请求')}>{pending}</b>}</button>}
      <button aria-label={t('My account', '我的账户')} title={me.name} className="account-trigger" onClick={() => open({ type: 'account' })}>
        <Avatar participant={me} small/><span>{me.provider === 'demo' ? t('Demo profile', '演示身份') : me.name}</span></button>
    </div>
  </div></header>;
}

function People({ project, me, open, selectTask, runAction }) {
  const { t } = useLocale();
  const pending = project.requests.filter(request => request.targetId === me.id && !request.acknowledgedAt);
  const humans = project.members.filter(item => item.kind === 'human');
  const agents = project.members.filter(item => item.kind === 'agent');
  return <aside className="people-panel">
    <div className="panel-title"><p>{project.members.length} {t(project.members.length === 1 ? 'member' : 'members', '位成员')}</p>
      {project.ownerId === me.id && <Button icon={UserPlus} onClick={() => open({ type: 'invite' })}>{t('Invite people', '邀请成员')}</Button>}</div>
    <div className="member-group"><h3>{t('People', '人')} <span>{humans.length}</span></h3>
      {humans.map(item => <button key={item.id} className="member-row" onClick={() => open({ type: 'member', memberId: item.id })}>
        <Avatar participant={item} /><span><strong>{item.name} {item.id === me.id && <small>{t('you', '你')}</small>}</strong><span>{item.peer ? t('Teammate’s device', '来自队友的设备') : item.login ? '@' + item.login : t('Demo member', '演示成员')}</span></span><ChevronRight size={15} /></button>)}
    </div>
    <div className="member-group"><h3>{t('Agents', 'Agent')} <span>{agents.length}</span></h3>
      {agents.map(item => <button key={item.id} className="member-row" onClick={() => open({ type: 'member', memberId: item.id })}>
        <Avatar participant={item} /><span><strong>{item.name}</strong><span>{item.disabled ? t('Disconnected', '已断开') : item.example ? t('Sample session', '示例会话') : item.attached ? (item.provider === 'antigravity' ? t('Antigravity desktop session', 'Antigravity 桌面会话') : t(providerName(item.provider) + ' session', providerName(item.provider) + ' 会话')) : t('New session on first request', '首次唤醒时新建会话')}</span></span>
        <i className={`dot ${item.online ? 'green' : ''}`} title={item.example ? t('Sample run', '示例运行记录') : item.online ? t('Bridge online', '连接器在线') : t('Bridge offline', '连接器离线')} /></button>)}
      <Button variant="dashed" icon={Plus} onClick={() => open({ type: 'agent' })}>{t('Connect an agent', '接入 Agent')}</Button>
    </div>
    <div className="people-footer"><h3><Bell size={15} /> {t('Needs your attention', '需要你关注')} {pending.length > 0 && <span className="tag">{pending.length}</span>}</h3>
      {pending.length ? pending.map(item => <div className="attention" key={item.id}>
        <button onClick={() => selectTask(item.taskId)}>{memberName(project, item.actorId, t)} {t('requested a review', '请求关注')} <ArrowUpRight size={13} /></button><p>{item.prompt}</p>
        <Button icon={Check} onClick={() => runAction(`requests/${item.id}`, {})}>{t('Acknowledge', '确认收到')}</Button></div>) : <p className="muted">{t('No pending requests.', '当前没有关注请求。')}</p>}
    </div>
  </aside>;
}

function Activity({ project, selectTask }) {
  const { t, locale } = useLocale();
  return <section className="overview">
    <h1>{t('Activity', '活动记录')}</h1>
    {!project.events.length && <p className="muted">{t('No project activity yet.', '项目还没有活动。')}</p>}
    <div className="activity-list">{project.events.toReversed().map(event => <article key={event.id}>
      <Avatar participant={member(project, event.actorId)} small /><div><span><strong>{memberName(project, event.actorId, t)}</strong> {eventLabels[event.type] ? t(...eventLabels[event.type]) : event.type}{event.targetId && ` · ${memberName(project, event.targetId, t)}`}</span>
        {event.taskId && <button onClick={() => selectTask(event.taskId)}>{project.tasks.find(task => task.id === event.taskId)?.title} <ArrowUpRight size={12} /></button>}</div><time>{formatTime(event.at, locale)}</time>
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
    {fields.map(({ key, label, placeholder, max, multiline, required, initial }) => <label key={key}>{label}
      {multiline ? <textarea name={key} defaultValue={initial} placeholder={placeholder} maxLength={max} required={required} rows={3} /> :
        <input name={key} defaultValue={initial} placeholder={placeholder} maxLength={max} required={required} />}</label>)}
    {children}
    <Button variant="primary" icon={ArrowRight} disabled={pending}>{submitLabel}</Button>
  </form>;
}

function InviteDialog({ runAction, notify, local, project }) {
  const { t } = useLocale();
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
      <p>{t('Share the room code with a teammate. They can choose “Enter room code” in their own workspace. Anyone with the code can read room messages.', '把群码发给队友，在对方自己的工作台选择「输入群码」。持码人能读取群消息。')}</p>
      {code ? <><input readOnly aria-label={t('Room code', '跨设备群码')} value={code} onFocus={e => e.target.select()} />
        <Button icon={Copy} onClick={() => notify(writeClipboard(code), ['Room code copied.', '已复制群码'])}>{t('Copy room code', '复制群码')}</Button></> :
        <Button variant="primary" icon={Link2} disabled={busy} onClick={() => connect()}>{project.peerRoom && !project.peerRoom.paused ? t('Show room code', '查看群码') : t('Create room code', '生成群码')}</Button>}
      {project.peerRoom && !project.peerRoom.paused && <Button disabled={busy} onClick={() => connect(true)}>{t('Pause sync on this device', '暂停本机同步')}</Button>}
    </>}
    <details open={!local}><summary>{t('Invite link for this workspace', '同一工作台的邀请链接')}</summary>
    <p className="muted">{t('This single-use link expires in 24 hours. New members can see the project room, tasks and deliverables.', '邀请链接仅可接受一次，24 小时失效。新成员可查看项目的群会话、任务和交付物。')}</p>
    {url ? <><input readOnly value={url} aria-label={t('Project invite link', '项目邀请链接')} /><Button icon={Copy} onClick={() => notify(writeClipboard(url), ['Invite link copied.', '已复制邀请链接'])}>{t('Copy link', '复制链接')}</Button></> :
      <Button icon={Link2} variant="primary" disabled={pending} onClick={async () => {
        setPending(true);
        try {
          const result = await runAction('invite', {});
          if (result) setUrl(new URL(`/#invite=${result.token}`, location.origin).href);
        } finally { setPending(false); }
      }}>{t('Create invite link', '生成邀请链接')}</Button>}</details>
  </div>;
}

function AgentDialog({ project, runAction, close, notify, local, repository = false }) {
  const { t, locale } = useLocale();
  const [choice, setChoice] = useState('codex');
  const [customId, setCustomId] = useState('');
  const [pinnedId, setPinnedId] = useState('');
  const [bridgeId, setBridgeId] = useState('');
  const [pairing, setPairing] = useState(null);
  const [inspectGit, setInspectGit] = useState(local && repository);
  const [gitOnly, setGitOnly] = useState(local && repository);
  const [pending, setPending] = useState(false);
  const [threadId, setThreadId] = useState('');
  const [mode, setMode] = useState('auto');
  const provider = choice === 'custom' ? 'custom-' + customId : choice;
  const custom = provider.startsWith('custom-');
  const modelAgent = provider === 'custom-local-model';
  const installed = [...new Set(project.bridges.map(item => item.provider).filter(p => p?.startsWith('custom-') && p !== 'custom-local-model'))];
  const bridges = project.bridges.filter(item => (item.provider || 'codex') === provider);
  const bridge = bridges.find(item => item.id === bridgeId) || bridges.find(item => item.online) || bridges[0];
  const desktop = provider === 'antigravity';
  const caps = bridge?.capabilities || sessionCapabilities(provider);
  const source = !caps.createSession ? 'existing' : !caps.attachExisting ? 'new' :
    mode === 'auto' ? (bridge?.candidates.length ? 'existing' : 'new') : mode;
  const existing = source === 'existing';
  const validPin = !pinnedId || /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(pinnedId);
  const flags = [];
  if (gitOnly) flags.push('--git-only');
  else {
    if (desktop) {
      flags.push('--provider', 'antigravity');
      if (pinnedId) flags.push('--session-id', pinnedId);
    }
    if (inspectGit) flags.push('--inspect-git');
  }
  const platform = navigator.userAgentData?.platform || navigator.platform;
  const workspaceExample = /^win/i.test(platform) ? 'C:\\path\\to\\shared-project' : '/path/to/shared-project';
  const command = !custom && pairing && pairing.id === bridge?.id && (gitOnly || !desktop || validPin)
    ? [`echo LOOP_BRIDGE_TOKEN=${pairing.token}`, '| ' + nodeTool('bridge/index.mjs') + ' --token-stdin', '--origin', location.origin, ...flags, '--workspace', `"${workspaceExample}"`].join(' ')
    : '';
  const choose = value => { setBridgeId(value); setThreadId(''); setPairing(null); setMode('auto'); };
  const execute = async fn => {
    setPending(true);
    try { await fn(); } finally { setPending(false); }
  };
  return <div className="dialog-form">
    {!gitOnly && <label>{t('Agent provider', 'Agent 工具')}<SelectField aria-label={t('Agent provider', 'Agent 工具')} value={choice} onValueChange={value => {
      setChoice(value); setBridgeId(''); setThreadId(''); setPairing(null); setMode('auto');
    }}><option value="codex">Codex</option><option value="antigravity">Antigravity</option>
      <option value="custom-local-model">{t('Local model agent', '本地模型 Agent')}</option>
      {installed.map(id => <option key={id} value={id}>{providerName(id)}</option>)}
      <option value="custom">{t('Custom connector…', '自定义连接器…')}</option></SelectField></label>}
    {choice === 'custom' && <label>{t('Connector ID', '连接器 ID')}<span>custom-<input value={customId} maxLength={41}
      placeholder="my-agent" onChange={e => { setCustomId(e.target.value.trim()); setBridgeId(''); setPairing(null); setThreadId(''); setMode('auto'); }}
      aria-invalid={Boolean(customId) && !validProvider(provider)} /></span></label>}
    {modelAgent && <p className="muted">{t('Connect a model already running on your computer using its Chat Completions URL and model ID.', '连接你电脑上已运行的模型，准备好它的 Chat Completions 地址和模型 ID。')}</p>}
    {!gitOnly && desktop && <label>{t('IDE session ID (optional)', '指定 IDE 会话 ID（可选）')}<input value={pinnedId} onChange={e => { setPinnedId(e.target.value.trim()); setPairing(null); }}
      placeholder={t('Enter an ID for sessions without a project folder', '无项目目录的会话请填写 ID')} aria-invalid={!validPin}/></label>}
    <details key={bridge?.online ? 'connected' : 'pairing'} open={gitOnly || !bridge?.online} className="bridge-settings">
      <summary><Terminal size={16}/>{bridge?.online ? t('Connected', '已连接') + ' · ' + bridge.name : t('Connect this device', '连接本机')}<ChevronDown size={15}/></summary>
      <div className="bridge-controls">
      {local && !custom && <div className="pairing-options">
        <label className="checkbox"><input type="checkbox" checked={inspectGit} onChange={event => {
          setInspectGit(event.target.checked);
          if (!event.target.checked) setGitOnly(false);
        }}/>{t('Enable Git inspection', '启用 Git 查看')}</label>
        {inspectGit && <><small>{t('View this directory’s changed files and diffs in your local workbench.', '在本机工作台查看这个目录的文件变更和差异。')}</small>
          <label className="checkbox"><input type="checkbox" checked={gitOnly} onChange={event => setGitOnly(event.target.checked)}/>
            {t('Git only · no agent required', '仅连接 Git，无需安装 Agent')}</label></>}
      </div>}
      {bridges.length > 0 && <label>{t('Bridge', '连接器')}<SelectField value={bridge?.id || ''} onValueChange={choose} aria-label={t('Bridge', '连接器')}>
        {!bridge && <option value="">{t('Select a bridge', '选择连接器')}</option>}
        {bridges.map(item => <option key={item.id} value={item.id}>{item.name} · {item.online ? t('Online', '在线') : item.gitOnline ? t('Git online', 'Git 已连接') : item.lastSeen ? t('Offline', '离线') : t('Awaiting connection', '待连接')}</option>)}
      </SelectField></label>}
      <Button icon={Plus} disabled={pending || !validProvider(provider) || (!gitOnly && desktop && !validPin)} onClick={() => execute(async () => {
        const label = gitOnly ? 'Git' : providerName(provider);
        const bridgeName = modelAgent ? t('Local model', '本地模型') : t('Local', '本地') + ' ' + label;
        const result = await runAction('bridges', { provider, name: `${bridgeName} ${bridges.length + 1}` });
        if (result) {
          setBridgeId(result.id);
          setThreadId('');
          setPairing({ id: result.id, token: result.token });
        }
      })}>{custom ? t('Create pairing token', '创建配对密钥') : t('Create pairing command', '生成配对指令')}</Button>
      {custom && pairing?.id === bridge?.id && pairing && <>
        {modelAgent && <><p>{nativeMac ? t('Replace the port and model ID, then run in Terminal. Paste the pairing token when prompted.', '替换端口和模型 ID，在终端运行，出现提示后粘贴配对密钥。') : t('Run in the Project Loop repository. Replace the port and model ID, then paste the pairing token when prompted.', '在 Project Loop 仓库运行下面的命令。替换端口和模型 ID，出现提示后粘贴配对密钥。')}</p>
          <pre className="terminal-code">{nodeTool('examples/local-model.mjs') + ' --origin "' + location.origin + '" --endpoint "http://127.0.0.1:PORT/v1/chat/completions" --model "MODEL_ID"'}</pre></>}
        <label>{t('Workbench URL', '工作台地址')}<input readOnly value={location.origin}/></label>
        <Button icon={Copy} onClick={() => notify(writeClipboard(location.origin), ['Workbench URL copied.', '已复制工作台地址'])}>{t('Copy URL', '复制地址')}</Button>
        <label>{t('Connector token', '连接器密钥')}<input readOnly type="password" value={pairing.token}/></label>
        <Button icon={Copy} onClick={() => notify(writeClipboard(pairing.token), ['Connector token copied.', '已复制连接器密钥'])}>{t('Copy token', '复制密钥')}</Button>
        <a href="https://github.com/moolukk/project-loop/blob/main/docs/connector-protocol.md" target="_blank" rel="noreferrer">{t('Connector protocol and runnable example', '连接器协议与可运行示例')}</a></>}
      {command && <><p className="muted">{nativeMac ? t('Replace the workspace path, then run this in Terminal.', '把路径换成要分享的项目目录，在终端运行。') : t('Replace the path with the directory you want to share, then run this in the Project Loop repository.', '在 Project Loop 仓库的终端运行，先把路径换成要分享的目录。')}</p>
        <pre className="terminal-code">{command}</pre><Button icon={Copy} onClick={() => notify(writeClipboard(command), ['Pairing command copied.', '已复制配对指令'])}>{t('Copy command', '复制指令')}</Button></>}
      {bridge && <Button variant="quiet" disabled={pending} icon={X} onClick={() => execute(async () => {
        const result = await runAction(`bridges/${bridge.id}`, {});
        if (result) { setBridgeId(''); setThreadId(''); setPairing(null); }
      })}>{bridge.lastSeen || bridge.gitOnline ? t('Disconnect bridge', '断开此连接器') : t('Revoke pairing command', '撤销配对指令')}</Button>}
      </div>
    </details>
    {gitOnly && bridge?.gitOnline && <p role="status">{t('Repository connected. Open Changes in the workbench to inspect it.', '仓库已连接，可在工作台的「变更」中查看。')}</p>}
    {!gitOnly && bridge?.online && !caps.createSession && !caps.attachExisting && <p role="status">{t('Waiting for session capabilities from this connector.', '等待连接器声明支持的会话操作。')}</p>}
    {!gitOnly && bridge?.online && (caps.createSession || caps.attachExisting) && <form className="dialog-form" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      execute(async () => {
        const ok = await runAction('agents', { bridgeId: bridge.id, name: fields.get('name'), threadId: existing ? threadId : null });
        if (ok) close();
      });
    }}>
      {caps.createSession && caps.attachExisting && <label>{t('Session source', '会话来源')}<SelectField aria-label={t('Session source', '会话来源')} value={source} onValueChange={setMode}><option value="new">{t('New ' + providerName(provider) + ' session', '新建 ' + providerName(provider) + ' 会话')}</option><option value="existing">{t('Connect an existing session', '接入已有会话')}</option></SelectField></label>}
      {existing && <label>{t('Local session', '本地会话')}<SelectField aria-label={t('Local session', '本地会话')} required value={threadId} onValueChange={setThreadId}>
        <option value="">{bridge.candidates.length ? t('Select a session', '选择一条会话') : t('No sessions available in this directory', '目录内没有可接入的会话')}</option>
        {bridge.candidates.map(item => <option key={item.id} value={item.id}>{item.title} · {formatTime(item.updatedAt, locale)}</option>)}
      </SelectField><small>{t('Choose a session that this project can use. Its run results will be visible to project members.', '仅选择可以在本项目继续使用的会话。运行结果会分享给项目成员。')}</small></label>}
      <label>{t('Agent name', 'Agent 名称')}<input name="name" required maxLength={40} placeholder={t('Name your teammates can @mention', '队友在群里 @ 的名字')} /></label>
      <Button icon={ArrowRight} variant="primary" disabled={pending || (existing && !threadId)}>{t('Join project', '加入项目')}</Button>
    </form>}
  </div>;
}

function MemberDialog({ project, participant, me, runAction, local }) {
  const { t } = useLocale();
  const control = participant.kind === 'agent' ? participant.ownerId === me.id && !participant.example && !participant.disabled : participant.id === me.id;
  const [pending, setPending] = useState(null);
  const sources = project.members.filter(item => item.id !== participant.id && !item.example && !item.disabled &&
    (!item.peer || (participant.kind === 'agent' && item.kind === 'human')));
  return <div className="dialog-form">
    <div className="member-summary"><Avatar participant={participant} /><div><strong>{participant.name}</strong><p className="muted">
      {participant.kind === 'agent' ? t(`Agent · managed by ${memberName(project, participant.ownerId, t)}`, `Agent · ${memberName(project, participant.ownerId, t)} 管理`) : participant.peer ? t('Teammate’s device', '来自队友的设备') : participant.login ? '@' + participant.login : t('Demo member', '演示成员')}
    </p></div></div>
    {local && control && participant.kind === 'agent' && participant.attached && !participant.peer && ['codex','antigravity'].includes(participant.provider || 'codex') && <ReporterSettings key={participant.id} project={project} agent={participant}/>}
    <div className="subsection"><h3><Zap size={16} /> {t('Who can send requests', '谁可以发起请求')}</h3>
      <p className="muted">{control ? t('Permissions apply to this project. Revoking permission cancels that member’s queued requests.', '授权仅在这个项目内生效。撤销后，相应的待执行请求会取消。') : t('This member or the agent’s owner can change these permissions.', '该成员或 Agent 的所有者可以调整授权。')}</p>
      {sources.length ? sources.map(source => {
        const own = participant.kind === 'agent' && source.id === participant.ownerId;
        const saving = pending?.sourceId === source.id;
        const allowed = saving ? pending.allowed : own || project.grants.some(grant => grant.sourceId === source.id && grant.targetId === participant.id);
        return <div key={source.id} className="grant-row"><Avatar participant={source} small /><span>{source.name}<small>{source.kind === 'agent' ? 'Agent' : t('Person', '人')}</small></span>
          {control && !own ? <label className="checkbox"><input aria-label={t(`Allow ${source.name} to send requests`, `允许 ${source.name} 发起请求`)} type="checkbox" checked={allowed} disabled={Boolean(pending)} onChange={async event => {
            const checked = event.target.checked;
            setPending({ sourceId: source.id, allowed: checked });
            try { await runAction('grants', { sourceId: source.id, targetId: participant.id, allowed: checked }); }
            finally { setPending(null); }
          }} /> {saving ? t('Saving', '保存中') : allowed ? t('Allowed', '已授权') : t('Allow', '允许')}</label> : <span className="tag">{own ? t('Owner', '所有者') : allowed ? t('Allowed', '已授权') : t('Not allowed', '未授权')}</span>}</div>;
      }) : <p className="muted">{t('Connect an agent or invite a teammate to set permissions.', '接入 Agent 或邀请成员后，即可添加授权。')}</p>}
    </div>
  </div>;
}

function Workspace() {
  const { t, locale } = useLocale();
  const [config, setConfig] = useState(null);
  const [me, setMe] = useState(null);
  const [projects, setProjects] = useState([]);
  const [project, setProject] = useState(null);
  const [projectId, setProjectId] = useState('');
  const fileDesk = React.useMemo(() => ({}), [me?.id, projectId]);
  useEffect(()=>{
    function quickOpen(event) {
      if (!projectId || !me || document.querySelector('[role="dialog"]') || !(event.ctrlKey || event.metaKey)) return;
      const key=event.key.toLowerCase();
      if(key!=='p' && !(key==='f' && event.shiftKey))return;
      event.preventDefault();
      fileDesk.searchMode=event.shiftKey?'text':'name';
      showLocation(projectId,'overview');
      window.dispatchEvent(new Event('loop-open-file-finder'));
    }
    window.addEventListener('keydown',quickOpen);
    return ()=>window.removeEventListener('keydown',quickOpen);
  },[projectId,me?.id,fileDesk]);
  function openFile(ref) {
    fileDesk.target = ref;
    showLocation(projectId, 'overview');
  }
  function shareFile(path, line) {
    const storageKey = ['loop-room', projectId, me.id].join('/');
    const draft = JSON.parse(sessionStorage.getItem(storageKey) || '{}');
    draft.text = [draft.text, fileReference(path,line)].filter(Boolean).join(' ');
    draft.clientId = crypto.randomUUID();
    sessionStorage.setItem(storageKey,JSON.stringify(draft));
    fileDesk.target = null;
    enterRoom();
  }
  const [taskId, setTaskId] = useState('');
  const [view, setView] = useState('overview');
  const [modal, setModal] = useState(null);
  const open = useCallback(next => {
    const url = new URL(location.href);
    if (next?.type === 'decision') url.searchParams.set('decision',next.id.slice(-36));
    else url.searchParams.delete('decision');
    if (url.href !== location.href) history.replaceState(null,'',url);
    setModal(next);
  }, []);
  useEffect(() => {
    function restoreDecision() {
      const url = new URL(location.href), key = url.searchParams.get('decision');
      if (!key || !project || project.id !== url.searchParams.get('project')) return;
      const matches = project.team?.decisions.filter(d=>d.id.slice(-36) === key);
      if (matches?.length === 1) setModal(previous=>previous?.type==='decision' && previous.id===matches[0].id ? previous : {type:'decision',id:matches[0].id});
    }
    restoreDecision();
    window.addEventListener('popstate',restoreDecision);
    return ()=>window.removeEventListener('popstate',restoreDecision);
  },[project]);
  const close = useCallback(() => open(null), []);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fetching, setFetching] = useState(false);
  const seenKey = ['loop-read-mentions', projectId, me?.id].join('/');
  const [seenMentions, setSeenMentions] = useState({});
  useEffect(() => {
    function loadSeen() {
      try { setSeenMentions({key:seenKey, ids:JSON.parse(localStorage.getItem(seenKey) || '[]')}); } catch {}
    }
    function sync(event) { if (event.key === seenKey) loadSeen(); }
    loadSeen();
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [seenKey]);
  const [invite, setInvite] = useState(() => sessionStorage.getItem('loop-invite'));

  useEffect(() => {
    if (new URLSearchParams(location.search).get('login') === 'github-failed') setError(['GitHub sign-in was interrupted. Try again.', 'GitHub 登录未完成，请重试。']);
    let version = 0;
    async function receiveLink(event) {
      const params = new URLSearchParams(location.hash.slice(1));
      const token = params.get('invite');
      const desktop = params.get('desktop');
      const ticket = desktop || params.get('ticket');
      if (event && !token && !ticket) return;
      const sequence = ++version;
      if (token) {
        sessionStorage.setItem('loop-invite', token);
        setInvite(token);
      }
      if (token || ticket) history.replaceState(null, '', location.pathname + location.search);
      try {
        const config = await api('/api/me');
        if (sequence !== version) return;
        setConfig(config);
        const person = ticket ? (await api(desktop ? '/auth/desktop/consume' : '/auth/local/consume', { ticket })).person : config.person;
        if (sequence === version) setMe(previous => previous?.id === person?.id ? previous : person);
      } catch (error) {
        if (sequence === version) setError(error.message);
      }
    }
    receiveLink();
    window.addEventListener('hashchange', receiveLink);
    return () => { version++; window.removeEventListener('hashchange', receiveLink); };
  }, []);

  function showLocation(id, pane, task = '', push = true, messageId) {
    const previous = location.href;
    const url = new URL(previous);
    if (pane === 'room' && typeof messageId === 'string' && messageId) url.hash = 'message=' + encodeURIComponent(messageId);
    else if (push || pane !== 'room' || url.searchParams.get('project') !== id) url.hash = '';
    url.searchParams.delete('login');
    if (push || url.searchParams.get('project') !== id) url.searchParams.delete('decision');
    for (const [key, value] of Object.entries({ project: id, task, view: ['activity','room','mentions'].includes(pane) ? pane : '' })) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== location.href) {
      if (push) history.pushState(null, '', url);
      else history.replaceState(null, '', url);
      if (url.hash !== new URL(previous).hash) {
        window.dispatchEvent(new HashChangeEvent('hashchange', {oldURL: previous, newURL: url.href}));
      }
    }
    setProjectId(id);
    setTaskId(task);
    setView(pane);
  }

  const markMentionsRead = useCallback(messageIds => {
    let previous = seenMentions.key === seenKey && Array.isArray(seenMentions.ids) ? seenMentions.ids : [];
    try { previous = JSON.parse(localStorage.getItem(seenKey) || '[]'); } catch {}
    const ids = [...new Set([...(Array.isArray(previous) ? previous : []), ...messageIds])];
    setSeenMentions({key:seenKey, ids});
    try { localStorage.setItem(seenKey, JSON.stringify(ids)); } catch {}
  }, [seenKey, seenMentions]);

  function enterRoom(messageId) {
    showLocation(projectId, 'room', '', true, typeof messageId === 'string' ? messageId : undefined);
  }
  function selectProject(id) { showLocation(id, 'overview'); }
  function paneFrom(params) {
    const view = params.get('view');
    return ['activity','room','mentions'].includes(view) ? view : 'overview';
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
      } catch { setNotice(['Saved. Refreshing the project.', '已保存，正在刷新项目。']); }
      return result;
    } catch (error) { setError(error.message); return null; }
  }

  async function notify(work, message) {
    try { await work; setNotice(message); }
    catch { setError(['Copy failed. Select the text and copy it manually.', '复制失败，可以手动选中内容复制。']); }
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

  if (!config) return <div className="boot"><Logo /><LanguageSwitch/><p role="status">{feedback(error, locale, t) || t('Loading workspace…', '正在加载工作台…')}</p></div>;
  if (!me) return <Login config={config} onLogin={login} error={error} invited={Boolean(invite && sessionStorage.getItem('loop-invite') === invite)} />;
  const current = project?.id === projectId ? project : null;
  const mentions = current ? personalMentions(current, me.id) : [];
  const seen = new Set(seenMentions.key === seenKey && Array.isArray(seenMentions.ids) ? seenMentions.ids : []);
  const unread = mentions.filter(m => !seen.has(m.messageId)).length;
  const task = current?.tasks.find(item => item.id === taskId);
  const shared = current?.sharedWork?.find(item => item.id === taskId);
  const desk = new URLSearchParams(location.search).get('desk');
  let dialog;
  if (current && modal?.type === 'propose') dialog = <Modal title={t('Propose decision','发起决策')} close={close}>
    <ProposalForm project={current} me={me} source={current.roomMessages.find(m=>m.id===modal.sourceId)} taskId={modal.taskId} runAction={action} open={open}/>
  </Modal>;
  if (current && modal?.type === 'decision') {
    const item = current.team.decisions.find(d=>d.id===modal.id);
    if (item) dialog = <Modal title={t('Project decision','项目决策详情')} close={close}>
      <DecisionDetail key={item.id} {...{item,me}} project={current} runAction={action} copyLink={()=>notify(writeClipboard(location.href),['Decision link copied.','已复制决策链接。'])}
        goRoom={id=>{close();enterRoom(id);}} goTask={id=>{close();selectTask(id);}}/>
    </Modal>;
  }
  if (current && modal?.type === 'handoff') {
    const work=current.sharedWork.find(w=>w.id===modal.id);
    if(work) dialog=<Modal title={t('Task handoff','任务交接')} close={close}><HandoffForm project={current} work={work} me={me} runAction={action} close={close}/></Modal>;
  }
  if (current && modal?.type === 'task-plan') {
    const work = current.sharedWork.find(w=>w.id===modal.id);
    if (work) dialog = <Modal title={t('Assign & schedule','安排分工')} close={close}>
      <TaskPlanForm key={work.planRevision || work.id} project={current} work={work} runAction={action} close={close}/>
    </Modal>;
  }
  if (current && modal?.type === 'work-update') {
    const work = current.sharedWork.find(w=>w.id===modal.id);
    if (work) dialog = <Modal title={t('Post task update','更新任务进展')} close={close}>
      <WorkUpdateForm key={work.cycleId} project={current} work={work} runAction={action} close={close}/>
    </Modal>;
  }
  if (modal?.type === 'project') dialog = <Modal title={t('Create project', '创建项目')} close={close}>
    <TextForm fields={[
      { key: 'name', label: t('Project name', '项目名称'), required: true, max: 70, placeholder: t('e.g. Launch Studio', '例如，Launch Studio') },
      { key: 'description', label: t('Project goal', '项目目标'), multiline: true, max: 1000, placeholder: t('What do you want to achieve?', '这个项目希望完成什么？') },
    ]} submitLabel={t('Create project', '创建项目')} onSubmit={async fields => {
      setError('');
      try {
        const item = await api('/api/projects', fields);
        setProjects(list => [...list, { ...item, ...fields }]);
        selectProject(item.id);
        close();
      } catch (error) { setError(error.message); }
    }} />
  </Modal>;
  if (modal?.type === 'join-device') dialog = <Modal title={t('Enter room code', '输入群码')} close={close}>
    <TextForm fields={[{ key: 'code', label: t('Room code', '跨设备群码'), required: true, max: 650 }]} submitLabel={t('Join room', '加入群会话')} onSubmit={async fields => {
      try {
        const joined = await api('/api/peer-join', fields);
        setProjects(await api('/api/projects'));
        setError('');
        showLocation(joined.id, 'room');
        close();
      } catch (error) { setError(error.message); }
    }}/>
  </Modal>;
  if (current && modal?.type === 'task') {
    const source = modal.sourceMessageId && current.roomMessages?.find(message => message.id === modal.sourceMessageId);
    dialog = <Modal title={t('New task', '新建任务')} close={close}>
      {modal.sourceMessageId && !source ? <p role="alert">{t('The source message is unavailable in this project.', '当前项目中找不到这条来源消息。')}</p> : <>
        {source && <figure className="source-message"><figcaption><MessageSquare size={14}/>
          {t('Source message', '来源消息')} · <strong>{memberName(current, source.actorId, t)}</strong>
        </figcaption><blockquote>{source.text}</blockquote></figure>}
        <TextForm key={source?.id || 'new-task'} fields={[
          { key: 'title', label: t('Task name', '任务名称'), required: true, max: 100, initial: source && fitField(source.text.trimStart().split(/[\n\r]/, 1)[0], 100) },
          { key: 'brief', label: t('Task brief', '要做什么'), required: true, multiline: true, max: 4000, initial: source && fitField(source.text, 4000) },
          { key: 'acceptance', label: t('Acceptance criteria', '怎样算完成'), multiline: true, max: 2000 },
        ]} submitLabel={t('Create task', '创建任务')} onSubmit={async fields => {
          const task = await action('tasks', source ? { ...fields, sourceMessageId: source.id } : fields);
          if (task) { selectTask(task.id); close(); }
        }}/>
      </>}
    </Modal>;
  }
  if (current && modal?.type === 'invite') dialog = <Modal title={t('Invite people', '邀请成员')} close={close}>
    <InviteDialog runAction={action} notify={notify} local={config.peerCapable} project={current} />
  </Modal>;
  if (current && modal?.type === 'delivery') dialog = <Modal title={t('Submit deliverable', '提交交付物')} close={close}>
    <TextForm fields={[
      { key: 'title', label: t('Deliverable title', '交付物标题'), required: true, max: 100 },
      { key: 'content', label: t('Content', '交付物内容'), required: true, multiline: true, max: 20_000 },
    ]} submitLabel={t('Submit deliverable', '提交交付物')} onSubmit={async fields => {
      const { referenceOnly, ...document } = fields;
      if (await action('artifacts', { ...document, purpose: referenceOnly ? 'reference' : 'delivery', taskId: modal.taskId })) {
        close();
        setNotice(referenceOnly ? ['Reference added to the task.', '参考材料已保存到任务。'] : ['Deliverable added to the task.', '交付物已保存到任务。']);
      }
    }}>
      <label className="checkbox"><input name="referenceOnly" type="checkbox" />{t('Reference only. Exclude from task acceptance.', '仅作为参考材料，无需验收')}</label>
    </TextForm>
  </Modal>;
  if (current && modal?.type === 'agent') dialog = <Modal title={modal.gitOnly ? t('Connect a repository', '连接仓库') : t('Connect an agent', '接入 Agent')} close={close}>
    <AgentDialog project={current} local={config.peerCapable} repository={modal.gitOnly} runAction={action} close={close} notify={notify} />
  </Modal>;
  if (current && modal?.type === 'member') {
    const participant = member(current, modal.memberId);
    if (participant) dialog = <Modal title={t('Member permissions', '成员与授权')} close={close}><MemberDialog local={config.peerCapable} project={current} participant={participant} me={me} runAction={action} /></Modal>;
  }
  if (current && modal?.type === 'artifact') {
    const output = modal.artifact;
    dialog = <Modal title={output.title} description={`${memberName(current, output.actorId, t)} · ${formatTime(output.createdAt, locale)}`} close={close}>
      <pre className="artifact-content">{output.content}</pre>
      <Button icon={Copy} onClick={() => notify(writeClipboard(output.content), ['Deliverable copied.', '已复制交付物'])}>{t('Copy content', '复制内容')}</Button>
    </Modal>;
  }
  if (modal?.type === 'projects') dialog = <Modal title={t('Switch project', '切换项目')} close={close}>
    <div className="project-options">{projects.map(item => <button key={item.id} aria-current={item.id === projectId ? 'true' : undefined}
      onClick={() => { selectProject(item.id); close(); }}><Folder size={17}/><strong>{item.name}</strong>{item.id === projectId && <Check size={16}/>}</button>)}</div>
    <Button icon={Plus} onClick={() => open({ type: 'project' })}>{t('Create project', '创建项目')}</Button>
    {config.peerCapable && <Button icon={Link2} onClick={() => open({ type: 'join-device' })}>{t('Enter room code', '输入群码')}</Button>}
  </Modal>;
  if (modal?.type === 'account') dialog = <Modal title={t('My account', '我的账户')} close={close}>
    <div className="member-summary"><Avatar participant={me}/><div><strong>{me.name}</strong><p className="muted">{me.provider === 'demo' ? t('Demo profile', '演示身份') : '@' + me.login}</p></div></div>
    {config.desktopHandoff && !nativeMac && <DesktopLink project={projectId}/>}
    <Button onClick={async () => { await logout(); close(); }}>{t('Sign out', '退出')}</Button>
  </Modal>;
  if (current && modal?.type === 'people') dialog = <Modal title={t('Project members', '项目成员')} close={close}>
    <People project={current} me={me} open={open} selectTask={id => { close(); selectTask(id); }} runAction={action}/>
  </Modal>;
  return <div className="workspace">
    <Workbar mentions={mentions} unread={unread} project={current} me={me} view={view} setView={pane => showLocation(projectId, pane)} open={open}/>
    <div className={current ? "work-column desk-spread" : "work-column"}>
      {current && <ProjectIndex project={current} me={me} open={open} selectTask={selectTask} selectedTaskId={view === 'task' ? taskId : null} overview={view === 'overview' && desk !== 'relay' && desk !== 'proof'}/>}
      <main className="work">
        {current ? view === 'room' ? <ProjectRoom openFile={openFile} key={me.id+projectId} project={current} me={me} runAction={action} open={open} selectTask={selectTask} readMentions={seen} markMentionsRead={markMentionsRead}/> :
          view === 'mentions' ? <MentionsPanel reports={mentions} project={current} me={me} enterRoom={enterRoom}/> :
          view === 'activity' ? <Activity project={current} selectTask={selectTask} /> :
          view === 'task' && (task || shared) ? <><div className="task-path"><button onClick={() => showLocation(projectId, 'overview')}><ArrowLeft size={14}/>{current.name}</button>
            <label>{t('Switch task', '切换任务')}<SelectField aria-label={t('Switch task', '切换任务')} value={taskId} onValueChange={selectTask}>{workbenchTasks(current).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</SelectField></label></div>
            {task ? <TaskView enterRoom={enterRoom} notify={notify} key={me.id + task.id} task={task} project={current} me={me} runAction={action} open={open} /> :
              <section className="task-view"><div className="task-top"><div className="status-line"><span className="task-number">{t('Shared task','共享任务')}</span>
                <span className="tag">{phaseText(taskPhase(current,shared),t)}</span></div><h1>{shared.title}</h1></div>
                <TaskCollaboration enterRoom={enterRoom} me={me} project={current} work={shared} open={open}/>
                <SharedTaskUpdates work={shared} project={current} me={me} enterRoom={enterRoom}/>
              </section>}</> :
          (desk === 'relay' || desk === 'proof') ? <DeskPreview key={projectId} mode={desk} project={current} who={id => memberName(current, id, t)} open={open} selectTask={selectTask}/> :
          <Overview fileDesk={fileDesk} fileTarget={fileDesk.target} shareFile={shareFile} runAction={action} local={config.peerCapable} enterRoom={enterRoom} key={projectId} who={id => memberName(current, id, t)} me={me} project={current} open={open} selectTask={selectTask} /> :
          <section className="overview empty-project"><Folder size={25} /><h1>{fetching || projectId ? t('Loading project…', '正在载入项目…') : t('Create your first project', '创建你的第一个项目')}</h1>
            {!fetching && !projectId && <><p className="muted">{t('Set a project goal, then invite teammates and connect agents.', '从一个清楚的项目目标开始，再邀请同事和 Agent 加入。')}</p><Button variant="primary" icon={Plus} onClick={() => open({ type: 'project' })}>{t('Create project', '创建项目')}</Button>{config.peerCapable && <Button icon={Link2} onClick={() => open({ type: 'join-device' })}>{t('Enter room code', '输入群码')}</Button>}</>}</section>}
      </main>
    </div>
    {dialog}
    {(error || notice) && <div className={`toast ${error ? 'toast-error' : ''}`} role={error ? 'alert' : 'status'}><span>{feedback(error || notice, locale, t)}</span><button className="icon-button" aria-label={t('Dismiss notification', '关闭提示')} onClick={() => { setError(''); setNotice(''); }}><X size={16} /></button></div>}
  </div>;
}

createRoot(document.getElementById('root')).render(<LocaleProvider><Workspace /></LocaleProvider>);
