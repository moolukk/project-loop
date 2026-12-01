import React, { useState } from 'react';
import { ArrowUpRight, Check, Circle, CircleDashed, CircleDot, Clock3, FileText, Plus } from 'lucide-react';
import { ProjectThreads } from './ProjectThreads.jsx';

export function taskPhase(project, task) {
  if (task.status === 'done') return '已验收';
  const runs = project.runs.filter(run => run.taskId === task.id);
  if (runs.some(run => run.status === 'running')) return '执行中';
  if (runs.some(run => run.status === 'queued')) return '等待执行';
  if (project.artifacts.some(item => item.taskId === task.id && item.purpose !== 'reference')) return '待验收';
  return task.assigneeId ? '进行中' : '待接手';
}

const stateIcons = { 已验收: Check, 待接手: CircleDashed, 待验收: CircleDot, 等待执行: Clock3 };
const date = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' });

export function Overview({ project, me, open, selectTask, who }) {
  const [filter, setFilter] = useState('全部');
  const deliveries = project.artifacts.filter(item => item.purpose !== 'reference');
  const latestDelivery = new Map(deliveries.map(item => [item.taskId, item]));
  const rows = project.tasks.map(task => ({ task, phase: taskPhase(project, task) }));
  const visible = rows.filter(({task, phase}) => filter === '全部' ||
    (filter === '我负责' && task.assigneeId === me.id) || filter === phase);
  const humans = project.members.filter(member => member.kind === 'human').length;
  const agents = project.members.length - humans;
  const authorKinds = new Map(project.members.map(member => [member.id, member.kind]));
  const byTask = new Map(project.tasks.map(task => [task.id, task.title]));

  return <section className="project-desk">
    <header className="desk-intro">
      <div className="intro-copy">
        <h1>{project.name}</h1>
        {project.description && <p className="project-goal">{project.description}</p>}
        <p className="project-byline"><span>{who(project.ownerId)} 发起</span><span aria-hidden="true">·</span>
          <time dateTime={project.createdAt}>{new Date(project.createdAt).getFullYear()}年{date.format(new Date(project.createdAt))}</time></p>
      </div>
      <figure className="collaboration-print">
        <ProjectThreads seed={project.id} humans={humans} agents={agents}/>
        <figcaption><button onClick={() => open({ type: 'people' })} aria-label="查看协作成员">
          <i className="ink-key human-ink"/>人 {humans}<i className="ink-key agent-ink"/>Agent {agents}</button></figcaption>
      </figure>
    </header>
    <div className="desk-columns">
      <section className="task-index" aria-labelledby="tasks-title">
        <div className="section-line"><h2 id="tasks-title">任务 <small>{rows.length}</small></h2>
          <button className="add-task" onClick={() => open({ type: 'task' })}><Plus size={16}/>新建任务</button></div>
        <div className="task-filters" role="group" aria-label="筛选任务">{['全部','我负责','待验收'].map(label =>
          <button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}</div>
        {visible.length ? <ul className="task-list">{visible.map(({ task, phase }) => {
          const Mark = stateIcons[phase] || Circle;
          let attribution = '尚未认领';
          if (task.assigneeId) attribution = who(task.assigneeId) + ' 负责';
          else if (phase === '已验收' && task.reviewedBy) attribution = '验收人 · ' + who(task.reviewedBy);
          else if (latestDelivery.has(task.id)) attribution = who(latestDelivery.get(task.id).actorId) + ' 提交';
          return <li key={task.id}><button className="task-entry" aria-label={task.title} aria-describedby={task.id + '-owner ' + task.id + '-phase'} onClick={() => selectTask(task.id)}>
            <span className="task-sign" data-phase={phase}><Mark size={17} strokeWidth={1.8}/></span>
            <span className="task-copy"><strong>{task.title}</strong><small id={task.id + '-owner'}>{attribution}</small></span>
            <span className="task-phase" id={task.id + '-phase'} data-phase={phase}>{phase}</span></button></li>;
        })}</ul> : <p className="desk-empty">{rows.length ? '当前筛选下没有任务。' : '写下第一项任务和它的验收要求。'}</p>}
      </section>
      <section className="document-index" aria-labelledby="documents-title">
        <div className="section-line"><h2 id="documents-title">最近交付 <small>{deliveries.length}</small></h2></div>
        {deliveries.length ? <ul className="document-list">{deliveries.slice(-6).reverse().map(item =>
          <li key={item.id} data-author={authorKinds.get(item.actorId)}><div className="document-meta"><FileText size={14}/><span>{who(item.actorId)}</span>
            <span aria-hidden="true">·</span><time dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time></div>
            <button className="document-title" onClick={() => open({ type: 'artifact', artifact: item })}>
              <strong>{item.title}</strong><ArrowUpRight size={16}/></button>
            <p className="document-excerpt">{item.content}</p>
            <button className="origin-link" onClick={() => selectTask(item.taskId)}>来源任务<span>{byTask.get(item.taskId)}</span></button>
          </li>)}</ul> : <p className="desk-empty">成员提交的成果会显示在这里。</p>}
      </section>
    </div>
  </section>;
}
