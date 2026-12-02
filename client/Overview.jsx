import React, { useState } from 'react';
import { ArrowUpRight, Check, Circle, CircleDashed, CircleDot, Clock3, FileText, Plus } from 'lucide-react';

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

export function Overview({ project, me, open, selectTask, who, enterRoom }) {
  const [filter, setFilter] = useState('全部');
  const deliveries = project.artifacts.filter(item => item.purpose !== 'reference');
  const latestDelivery = new Map(deliveries.map(item => [item.taskId, item]));
  const rows = project.tasks.map(task => ({ task, phase: taskPhase(project, task) }));
  const visible = rows.filter(({task, phase}) => filter === '全部' ||
    (filter === '我负责' && task.assigneeId === me.id) || filter === phase);
  const latest = project.roomMessages?.at(-1);
  const question = latest?.replyTo && project.roomMessages.find(m => m.id === latest.replyTo);
  const authorKinds = new Map(project.members.map(member => [member.id, member.kind]));
  const byTask = new Map(project.tasks.map(task => [task.id, task.title]));

  return <section className="project-desk">
    <section className="room-entry" aria-label="项目群会话">
      <div className="room-entry-line"><h2>群会话</h2>
        <button onClick={enterRoom}>进入群会话 <ArrowUpRight size={18}/></button></div>
      {latest ? <div className="room-preview">
        {question && <div className="preview-question">{who(question.actorId)} <b>@{who(latest.actorId)}</b> {question.text}</div>}
        <div className="preview-byline"><strong>{who(latest.actorId)}</strong>
          <time dateTime={latest.at}>{date.format(new Date(latest.at))}</time></div>
        <p>{latest.targetId && <b>@{who(latest.targetId)} </b>}{latest.text}</p>
      </div> : <p className="room-preview-empty">还没有群消息</p>}
    </section>
    <div className={rows.length ? "desk-columns" : "desk-columns no-tasks"}>
      <section className="task-index" aria-labelledby="tasks-title">
        <div className="section-line"><h2 id="tasks-title">任务 <small>本机</small></h2>
          <button className="add-task" onClick={() => open({ type: 'task' })}><Plus size={16}/>新建任务</button></div>
        {rows.length > 0 && <div className="task-filters" role="group" aria-label="筛选任务">{['全部','我负责','待验收'].map(label =>
          <button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}</div>}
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
        })}</ul> : <p className="desk-empty">{rows.length ? '当前筛选下没有任务。' : '还没有任务'}</p>}
      </section>
      {(rows.length > 0 || deliveries.length > 0) && <section className="document-index" aria-labelledby="documents-title">
        <div className="section-line"><h2 id="documents-title">最近交付 <small>本机</small></h2></div>
        {deliveries.length ? <ul className="document-list">{deliveries.slice(-6).reverse().map(item =>
          <li key={item.id} data-author={authorKinds.get(item.actorId)}><div className="document-meta"><FileText size={14}/><span>{who(item.actorId)}</span>
            <span aria-hidden="true">·</span><time dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time></div>
            <button className="document-title" onClick={() => open({ type: 'artifact', artifact: item })}>
              <strong>{item.title}</strong><ArrowUpRight size={16}/></button>
            <p className="document-excerpt">{item.content}</p>
            <button className="origin-link" onClick={() => selectTask(item.taskId)}>来源任务<span>{byTask.get(item.taskId)}</span></button>
          </li>)}</ul> : <p className="desk-empty">还没有交付物</p>}
      </section>}
    </div>
  </section>;
}
