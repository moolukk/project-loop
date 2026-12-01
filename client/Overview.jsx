import { Imprint } from './Imprint.jsx';
import React, { useState } from 'react';
import { ArrowUpRight, FileText, Plus } from 'lucide-react';

export function taskPhase(project, task) {
  if (task.status === 'done') return '已验收';
  const runs = project.runs.filter(run => run.taskId === task.id);
  if (runs.some(run => run.status === 'running')) return '执行中';
  if (runs.some(run => run.status === 'queued')) return '等待执行';
  if (project.artifacts.some(item => item.taskId === task.id && item.purpose !== 'reference')) return '待验收';
  return task.assigneeId ? '进行中' : '待接手';
}

export function Overview({ project, me, open, selectTask, who }) {
  const [filter, setFilter] = useState('全部');
  const deliveries = project.artifacts.filter(item => item.purpose !== 'reference');
  const rows = project.tasks.map(task => ({ task, phase: taskPhase(project, task) }));
  const visible = rows.filter(({task, phase}) => filter === '全部' ||
    (filter === '我负责' && task.assigneeId === me.id) || filter === phase);
  return <section className="project-desk">
    <header><div><h1>{project.name}</h1>{project.description && <p>{project.description}</p>}
      <div className="bookplate-meta">{who(project.ownerId)} 建立于 {new Intl.DateTimeFormat('zh-CN', {year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(project.createdAt))}</div></div>
      <Imprint seed={project.id}/></header>
    <div className="desk-heading"><h2>任务</h2><button className="button primary" onClick={() => open({type:'task'})}><Plus size={15} />新建任务</button></div>
    <div className="desk-filters" aria-label="筛选任务">{['全部','我负责','待验收'].map(label =>
      <button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}</div>
    {visible.length ? <table className="task-table"><thead><tr><th>任务名称</th><th>负责人</th><th>状态</th></tr></thead>
      <tbody>{visible.map(({task,phase}) => <tr key={task.id}><td><button onClick={() => selectTask(task.id)}>{task.title}</button></td>
        <td>{task.assigneeId ? who(task.assigneeId) : '待认领'}</td><td><span className="phase" data-phase={phase}>{phase}</span></td></tr>)}</tbody>
    </table> : <p className="desk-empty">{project.tasks.length ? '当前筛选下没有任务。' : '创建第一项任务，写下目标和验收要求。'}</p>}
    <div className="desk-heading"><h2>最近交付</h2></div>
    {deliveries.length ? <ul className="delivery-index">{deliveries.slice(-6).reverse().map(item =>
      <li key={item.id}><FileText size={18}/><div><button onClick={() => open({type:'artifact', artifact:item})}>{item.title}</button>
        <small>{who(item.actorId)} · <button onClick={() => selectTask(item.taskId)}>{project.tasks.find(t=>t.id===item.taskId)?.title}</button></small></div>
        <button aria-label={'打开'+item.title} onClick={() => open({type:'artifact', artifact:item})}><ArrowUpRight size={15}/></button></li>)}</ul> :
      <p className="desk-empty">成员提交的交付物会出现在这里。</p>}
  </section>;
}
