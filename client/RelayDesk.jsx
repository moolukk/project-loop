import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, Code2, Plus, UserRound } from 'lucide-react';
import { taskPhase } from './Overview.jsx';

const labels = { task: '建立任务', claimed: '接手任务', unclaimed: '释放任务', wake: '发起请求', running: '开始执行',
  completed: '回传结果', failed: '执行失败', cancelled: '取消请求', delivered: '提交文稿', referenceAdded: '补充材料',
  attention: '请求关注', acknowledged: '确认收到', accepted: '验收通过', reopened: '重新打开' };

function taskSteps(project, task, who) {
  const runs = new Map(project.runs.filter(r => r.taskId === task.id).map(r => [r.id, r]));
  const artifacts = new Map(project.artifacts.filter(a => a.taskId === task.id).map(a => [a.id, a]));
  const members = new Map(project.members.map(m => [m.id, m]));
  const events = project.events.filter(e => e.taskId === task.id && labels[e.type]);
  const steps = events.filter(e => e.type !== 'running' || runs.get(e.runId)?.status === 'running').map(e => {
    const run = runs.get(e.runId);
    const artifact = artifacts.get(e.artifactId || (e.type === 'completed' && run?.artifactId));
    const request = project.requests.find(r => r.id === e.requestId);
    let detail = '';
    if (e.type === 'task' || e.type === 'reopened') detail = task.brief;
    else if (e.type === 'wake') detail = '交给 ' + who(e.targetId) + ' · ' + (run?.prompt || '');
    else if (e.type === 'attention') detail = '请 ' + who(e.targetId) + ' 关注 · ' + (request?.prompt || '');
    else if (e.type === 'running') detail = run?.prompt || detail;
    else if (e.type === 'completed') detail = run?.summary || artifact?.title || detail;
    else if (e.type === 'failed' || e.type === 'cancelled') detail = run?.error || detail;
    else if (artifact) detail = artifact.title;
    else if (e.type === 'accepted') detail = task.acceptance || detail;
    return { id:e.id, actor:who(e.actorId), kind:members.get(e.actorId)?.kind, label:artifact && e.type === 'completed' ? '交回文稿' : labels[e.type], detail, artifact, at:e.at };
  });
  if (task.status === 'done' && task.reviewedBy && !steps.some(s => s.label === '验收通过')) {
    steps.push({id:'review', actor:who(task.reviewedBy), kind:'human', label:'验收通过', detail:task.acceptance, at:task.reviewedAt});
  }
  const phase = taskPhase(project, task);
  if (phase === '待验收') steps.push({id:'pending-review', actor:'等待验收', kind:'pending', label:'', detail:task.acceptance});
  else if (!steps.length) steps.push({id:'initial', actor:'任务', kind:'task', label:phase, detail:task.brief});
  return steps;
}

const lanes = {
  1: [[.5,.48]],
  2: [[.22,.58],[.77,.38]],
  3: [[.14,.55],[.50,.31],[.855,.55]]
};

function RelayRoute({ steps, selected, choose }) {
  const ref = useRef(null);
  const positions = lanes[steps.length];
  const key = steps.map(s => s.kind).join('-');
  useEffect(() => {
    const canvas = ref.current;
    function paint() {
      const {width:w,height:h} = canvas.getBoundingClientRect();
      if (!w || !h) return;
      const scale = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.round(w*scale); canvas.height = Math.round(h*scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(scale,scale);
      const color = getComputedStyle(canvas);
      ctx.fillStyle = color.getPropertyValue('--plot-grid').trim();
      for (let x=11; x<w; x+=17) for (let y=13; y<h; y+=17) ctx.fillRect(x,y,1,1);
      const p = positions.map(([x,y]) => [x*w,y*h]);
      for (let i=1;i<p.length;i++) {
        const [x0,y0]=p[i-1], [x1,y1]=p[i], gap=x1-x0;
        const pending=key.split('-')[i] === 'pending';
        for (let strand=-1; strand<=1; strand++) {
          ctx.beginPath(); ctx.moveTo(x0,y0);
          ctx.bezierCurveTo(x0+gap*.51,y0+strand*19+(i%2 ? 9 : -32),x1-gap*.43,y1+strand*13+(i%2 ? -43 : 9),x1,y1);
          ctx.lineWidth=strand ? 1.05 : 2.2;
          ctx.strokeStyle = color.getPropertyValue(pending ? '--plot-pending' : strand ? '--plot-strand' : '--plot-line').trim();
          ctx.setLineDash(pending ? [4,5] : []); ctx.stroke();
        }
      }
    }
    const ro = new ResizeObserver(paint);
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    ro.observe(canvas); paint(); scheme.addEventListener('change', paint);
    return () => {ro.disconnect(); scheme.removeEventListener('change', paint);};
  }, [positions, key]);
  return <div className="relay-route"><canvas ref={ref} aria-hidden="true"/>
    {steps.map((step,i) => {
      const [x,y] = positions[i];
      const Mark = step.kind === 'pending' ? ArrowRight : step.kind === 'agent' ? Code2 : UserRound;
      return <button key={step.id} className="relay-stop" style={{left:(x*100)+'%',top:(y*100)+'%'}}
        data-kind={step.kind} aria-pressed={step.id === selected} onClick={() => choose(step.id)}>
        <span className="stop-face"><Mark size={21} strokeWidth={1.8}/></span>
        <span className="stop-caption"><strong>{step.actor}</strong>{step.label && <small>{step.label}</small>}</span>
      </button>;
    })}
  </div>;
}

function TaskRecord({ project, task, who, open, selectTask }) {
  const steps = taskSteps(project,task,who);
  const [pinnedEnd, setEnd] = useState(null);
  const end = pinnedEnd == null ? steps.length : Math.max(Math.min(3, steps.length),Math.min(steps.length,pinnedEnd));
  const page = steps.slice(Math.max(0,end-3),end);
  const [picked, pick] = useState(null);
  const current = page.find(s => s.id === picked) || page.findLast(s => s.artifact) || page.at(-1);
  return <div className="task-record">
    <div className="route-plate">
      <div className="plate-heading">
        <button className="plate-task-title" onClick={() => selectTask(task.id)}><h2>{task.title}</h2><ArrowUpRight size={22}/></button></div>
      <RelayRoute steps={page} selected={current.id} choose={pick}/>
      {steps.length > 3 && <footer className="route-pages"><div>
        <button aria-label="看更早的步骤" disabled={end<=3} onClick={() => {setEnd(end-1);pick(null);}}><ArrowLeft size={15}/></button>
        <button aria-label="看更新的步骤" disabled={end>=steps.length} onClick={() => {setEnd(end+1===steps.length ? null : end+1);pick(null);}}><ArrowRight size={15}/></button>
      </div></footer>}
    </div>
    {(current.artifact || current.detail) && <section className="relay-readout" aria-live="polite">
      {current.artifact && <button className="readout-title" onClick={() => open({type:'artifact',artifact:current.artifact})}>{current.artifact.title}<ArrowUpRight size={17}/></button>}
      {current.detail && current.detail !== current.artifact?.title && <p>{current.detail}</p>}
    </section>}
  </div>;
}

export function RelayDesk({ project, who, open, selectTask }) {
  const [picked,setTask] = useState('');
  const task = project.tasks.find(t => t.id === picked) || project.tasks.find(t => taskPhase(project,t) === '待验收') || project.tasks.find(t => t.status !== 'done') || project.tasks[0];
  return <div className="relay-layout"><aside className="relay-index">
    <div className="index-heading"><h2>任务</h2>
      <button title="新建任务" aria-label="新建任务" onClick={()=>open({type:'task'})}><Plus size={18}/></button></div>
    {project.tasks.map(item => <button key={item.id} className="index-item" aria-pressed={item.id === task?.id} onClick={()=>setTask(item.id)}>
      <strong>{item.title}</strong>{item.status === 'done' && <Check size={13}/>}</button>)}
  </aside>{task ? <TaskRecord key={task.id} project={project} task={task} who={who} open={open} selectTask={selectTask}/> :
    <div className="relay-empty"><button className="ink-action" onClick={()=>open({type:'task'})}>新建任务 <Plus size={15}/></button></div>}</div>;
}
