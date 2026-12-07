import {TransferIdentity} from './Handoffs.jsx';
import { DecisionRegister, NeedsYou, TeamInbox, taskWait } from './TeamWork.jsx';
import React, { useState } from 'react';
import { ArrowUpRight, Check, Circle, CircleAlert, CircleDashed, CircleDot, Clock3, FileText, GitPullRequest, ListChecks, MessageSquare, Plug, Plus, ScrollText, Search, Share2, FolderOpen, Gavel, BellDot } from 'lucide-react';
import { useLocale } from './i18n.jsx';
import { FilesPanel } from './FilesPanel.jsx';
import { ChangesPanel } from './ChangesPanel.jsx';
import { RunInspector } from './RunInspector.jsx';
import { ProjectTools } from './ProjectTools.jsx';
import { workbenchTasks } from './SharedWork.jsx';
import './project-work.css';

const phases = { 受阻: 'Blocked', 待开始: 'Open', 已验收: 'Accepted', 执行中: 'Running', 等待执行: 'Queued', 待验收: 'In review', 进行中: 'In progress', 待接手: 'Unassigned' };
const stateIcons = { 受阻: CircleAlert, 已验收: Check, 待接手: CircleDashed, 待验收: CircleDot, 等待执行: Clock3 };

export function taskPhase(project, task) {
  const shared = (project.sharedWork || []).find(work => work.id === task.id);
  if (task.status === 'done' || shared?.accepted) return '已验收';
  if (shared?.kind === 'blocked') return '受阻';
  if (shared?.kind === 'ready') return '待验收';
  if (shared?.kind === 'progress') return '进行中';
  if (shared?.kind === 'open') return '待开始';
  const runs = project.runs.filter(run => run.taskId === task.id);
  if (runs.some(run => run.status === 'running')) return '执行中';
  if (runs.some(run => run.status === 'queued')) return '等待执行';
  if (project.artifacts.some(item => item.taskId === task.id && item.purpose !== 'reference')) return '待验收';
  return task.assigneeId ? '进行中' : '待接手';
}

export function phaseText(phase, t) { return t(phases[phase] || phase, phase); }
const taskNumber = index => 'LOOP-' + String(index + 1).padStart(2, '0');

function TaskQueue({ project, me, open, selectTask, who }) {
  const { t } = useLocale();
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase();
  const rows = workbenchTasks(project).map((task, index) => ({task, index, phase: taskPhase(project,task)}));
  const offers=new Set(project.sharedWork.filter(w=>w.pendingHandoff?.to===me.id).map(w=>w.id));
  const visible = rows.filter(({task, index, phase}) => {
    const matchesFilter = filter === 'all' || (filter === 'offers' ? offers.has(task.id) : filter === 'mine' ? task.assigneeId === me.id : filter === 'blocked' ? phase === '受阻' : phase === '待验收');
    const searchable = [index < project.tasks.length && taskNumber(index), task.title, task.assigneeId && who(task.assigneeId)].filter(Boolean);
    return matchesFilter && searchable.some(value => value.toLocaleLowerCase().includes(term));
  });
  const deliveries = project.artifacts.filter(item => item.purpose !== 'reference').toReversed();
  const filters = [['all', t('All tasks','全部')], ['mine', t('Assigned to me','我负责')], ['review', t('In review','待验收')]];
  if(offers.size || filter==='offers')filters.push(['offers',t('Offered to me','等我接手')]);
  if (filter === 'blocked' || rows.some(row => row.phase === '受阻')) filters.push(['blocked', t('Blocked','受阻')]);
  return <>
    <div className="queue-controls">
      <div className="queue-filters" role="group" aria-label={t('Filter tasks','筛选任务')}>{filters.map(([value, label]) =>
        <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div>
      <label className="queue-search"><Search size={14} aria-hidden="true"/><input type="search" value={query} aria-label={t('Search tasks','搜索任务')} placeholder={t('Find a task…','搜索任务…')} onChange={event => setQuery(event.target.value)}/></label>
      <button className="desk-primary" onClick={() => open({ type:'task' })}><Plus size={14}/>{t('New task','新建任务')}</button>
    </div>
    {visible.length ? <div className="queue-table">
      <div className="queue-labels" aria-hidden="true"><span>{t('ID','编号')}</span><span>{t('Task','任务名称')}</span><span>{t('Assignee','负责人')}</span><span>{t('Status','状态')}</span></div>
      <ul className="task-list">{visible.map(({task, index, phase}) => {
        const Icon = stateIcons[phase] || Circle;
        const plan = project.sharedWork.find(w=>w.id===task.id);
        return <li key={task.id}><button className="queue-entry" aria-label={task.title} aria-describedby={task.id + '-owner ' + task.id + '-phase'} onClick={() => selectTask(task.id)}>
          <span className="queue-id">{index < project.tasks.length ? taskNumber(index) : <Share2 size={13} aria-label={t('Shared task','共享任务')}/>}</span><strong>{task.title}{plan?.due && <small className="queue-wait">{t('Due','截止')} {plan.due}</small>}{phase === '受阻' && <small className="queue-wait">{taskWait(project.sharedWork.find(w=>w.id===task.id),project,t)}</small>}</strong>
          <span className="queue-owner" id={task.id + '-owner'}>{plan?.pendingHandoff?<span className="queue-transfer" title={who(plan.pendingHandoff.from)+' → '+who(plan.pendingHandoff.to)}><TransferIdentity project={project} id={plan.pendingHandoff.from}/><span aria-hidden="true">→</span><TransferIdentity project={project} id={plan.pendingHandoff.to}/></span>:task.assigneeId ? who(task.assigneeId) : t('Unassigned','未分配')}</span>
          <span className="task-phase" data-phase={phase} id={task.id + '-phase'}><Icon size={13}/>{phaseText(phase,t)}</span></button></li>;
      })}</ul></div> : rows.length ? <p className="desk-placeholder">{t('No matching tasks.','没有匹配的任务。')}</p> : null}
    {deliveries.length > 0 && <section className="desk-deliveries">
      <h3><FileText size={16}/>{t('Deliverables','交付物')}<small>{deliveries.length}</small></h3>
      <ul>{deliveries.map(item => {
        const index = project.tasks.findIndex(task => task.id === item.taskId);
        return <li key={item.id}><button className="delivery-name" onClick={() => open({type:'artifact',artifact:item})}><FileText size={15}/><strong>{item.title}</strong><ArrowUpRight size={13}/></button>
          <span className="delivery-author">{who(item.actorId)}</span>
          {index >= 0 && <button className="delivery-source" title={project.tasks[index].title} aria-label={t('Open source task ','打开来源任务 ') + project.tasks[index].title} onClick={() => selectTask(item.taskId)}>{taskNumber(index)}</button>}</li>;
      })}</ul>
    </section>}
  </>;
}

export function Overview({project, me, open, selectTask, who, enterRoom, local,runAction, fileDesk, fileTarget, shareFile}) {
  const { t } = useLocale();
  const storageKey = 'loop-workbench-pane/' + project.id;
  const [panel, setPanel] = useState(() => {
    if (fileTarget || fileDesk.searchMode) return 'files';
    try { const last = sessionStorage.getItem(storageKey); return ['updates','decisions','runs','changes','files',local && 'tools'].includes(last) ? last : 'tasks'; }
    catch { return 'tasks'; }
  });
  function switchPanel(next) {
    fileDesk.target = null;
    setPanel(next);
    try { sessionStorage.setItem(storageKey, next); } catch {}
  }
  React.useEffect(()=>{
    const handle=()=>switchPanel('files');
    window.addEventListener('loop-open-file-finder',handle);
    return ()=>window.removeEventListener('loop-open-file-finder',handle);
  },[fileDesk]);
  const waiting=project.sharedWork.filter(w=>!w.accepted&&w.pendingHandoff?.to===me.id);
  const tabs = [
    ['tasks', ListChecks, t('Tasks','任务'), workbenchTasks(project).length],
    ['updates', BellDot, t('Team updates','团队动态'), project.team?.unread || null],
    ['decisions', Gavel, t('Decisions','项目决策'), project.team?.decisions.filter(d=>d.state==='open').length || null],
    ['runs', ScrollText, t('Runs','运行记录'), project.runs.length],
    ['files', FolderOpen, t('Files','项目文件'), null],
    ['changes', GitPullRequest, t('Changes','Git 变更'), null],
    ...(local ? [['tools', Plug, t('Tools', '工具'), null]] : []),
  ];
  return <section className="engineering-desk">
    <header className="desk-title"><h2>{t('Local workbench','本机工作台')}</h2>{panel!=='tasks'&&waiting.length>0&&<button className="desk-handoff-link" onClick={()=>waiting.length===1?open({type:'handoff',id:waiting[0].id}):switchPanel('tasks')}>{t('Respond to handoff','回应交接')} · {waiting.length===1?waiting[0].title:waiting.length}</button>}<button className="desk-room" onClick={() => enterRoom()}><MessageSquare size={15}/>{t('Open room','进入群会话')}<ArrowUpRight size={13}/></button></header>
    <nav className="desk-panes" aria-label={t('Workbench panels','工作台面板')}>{tabs.map(([id, Icon, label, count]) =>
      <button key={id} aria-pressed={id === panel} onClick={() => switchPanel(id)}><Icon size={15}/>{label}{count !== null && <small aria-hidden="true">{count}</small>}</button>)}</nav>
    {panel === 'tasks' && <NeedsYou {...{project,me,open,enterRoom}}/>}
    {panel === 'updates' ? <TeamInbox {...{project,me,open,enterRoom,runAction}}/> : panel === 'decisions' ? <DecisionRegister {...{project,open}}/> : panel === 'tasks' ? <TaskQueue {...{project, me, open, selectTask, who}}/> : panel === 'runs' ?
      <RunInspector {...{project, who, open, selectTask, enterRoom}}/> :
      panel === 'files' ? <FilesPanel desk={fileDesk} target={fileTarget} share={shareFile}/> :
      panel === 'tools' ? <ProjectTools project={project} ownerId={me.id} onPair={() => open({type:'agent'})}/> :
      <ChangesPanel key={project.id} project={project} onPair={() => open({type:'agent',gitOnly:true})}/>}
  </section>;
}
