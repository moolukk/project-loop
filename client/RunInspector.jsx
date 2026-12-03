import { SelectField } from './SelectField.jsx';
import React, { useState } from 'react';
import { ArrowUpRight, Check, CircleAlert, Clock3, FileText, ListFilter, MessageSquare, Radio } from 'lucide-react';
import { useLocale, formatTime } from './i18n.jsx';
import { localizeError } from './i18n-errors.js';

const states = {
  queued: ['Queued', '等待执行', Clock3], running: ['Running','执行中',Radio],
  completed: ['Completed','已完成',Check], failed: ['Failed','失败',CircleAlert], cancelled: ['Cancelled','已取消',CircleAlert],
};
function RunStatus({status}) {
  const { t } = useLocale();
  const [en, zh, Icon] = states[status] || [status,status,Clock3];
  return <span className="run-state" data-state={status}><Icon size={13}/>{t(en,zh)}</span>;
}

export function RunInspector({project, who, open, selectTask, enterRoom}) {
  const {t,locale} = useLocale();
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState(null);
  const runs = project.runs.toReversed().filter(run => filter === 'all' || run.status === filter);
  const run = runs.find(item => item.id === selected) || runs[0];
  const task = run && project.tasks.find(item => item.id === run.taskId);
  const reply = run?.roomMessageId && project.roomMessages?.find(item => item.replyTo === run.roomMessageId);
  const output = run && project.artifacts.find(item => item.id === run.artifactId);
  const reference = run && project.artifacts.find(item => item.id === run.sources?.artifactId);
  const time = stamp => formatTime(stamp,locale);
  const firstTask = project.tasks.find(item => item.status !== 'done');
  return <section className="run-inspector">
    <div className="run-tools"><label><ListFilter size={15}/>{t('Status','运行状态')}<SelectField aria-label={t('Status', '运行状态')} value={filter} onValueChange={setFilter}>
      <option value="all">{t('All runs','全部运行')}</option>{Object.entries(states).map(([key,[en,zh]]) =>
        <option key={key} value={key}>{t(en,zh)}</option>)}</SelectField></label></div>
    {!run ? <div className="desk-placeholder">{project.runs.length ? t('No runs have this status.','没有此状态的运行。') : <>
      <p>{t('Request an agent from a task or mention one in the room to start a run.','在任务或群会话中请求 Agent 后，可以在这里查看执行过程。')}</p>
      <button className="desk-inline" onClick={firstTask ? () => selectTask(firstTask.id) : () => enterRoom()}>{firstTask ? t('Open task','打开任务') : t('Open room','进入群会话')}<ArrowUpRight size={13}/></button></>}</div> :
      <div className="run-layout">
        <ul className="run-picker" aria-label={t('Run history','运行历史')}>{runs.map(item => <li key={item.id}>
          <button aria-pressed={item.id === run.id} onClick={() => setSelected(item.id)}><span className="run-picker-meta"><b>{who(item.targetId)}</b><RunStatus status={item.status}/></span>
            <strong>{item.prompt}</strong><time dateTime={item.createdAt}>{time(item.createdAt)}</time></button></li>)}</ul>
        <article className="run-detail" aria-label={t('Run details','运行详情')}>
          <header><h3>{who(run.targetId)}</h3><RunStatus status={run.status}/></header>
          <dl className="run-fields"><dt>{t('Requested by','请求人')}</dt><dd>{who(run.actorId)}</dd>
            <dt>{t('Source','来源')}</dt><dd><button className="desk-inline" onClick={task ? () => selectTask(task.id) : () => enterRoom(run.roomMessageId)}>{task?.title || t('Project room','群会话')}<ArrowUpRight size={12}/></button></dd>
            <dt>{t('Queued','创建时间')}</dt><dd><time dateTime={run.createdAt}>{time(run.createdAt)}</time></dd>
            {run.startedAt && <><dt>{t('Started','开始时间')}</dt><dd><time dateTime={run.startedAt}>{time(run.startedAt)}</time></dd></>}
            {run.finishedAt && <><dt>{t('Finished','结束时间')}</dt><dd><time dateTime={run.finishedAt}>{time(run.finishedAt)}</time></dd></>}
          </dl>
          <h4>{t('Request','请求内容')}</h4><p>{run.prompt}</p>
          {run.toolCalls?.length > 0 && <><h4>{t('Tool calls','工具调用')}</h4><ul>{run.toolCalls.map((call, index) =>
            <li key={index}><code>{call.name}</code> · {call.status === 'ok' ? t('Returned','已返回') : t('Failed','失败')} · <time dateTime={call.at}>{time(call.at)}</time></li>)}</ul></>}
          {reference && <button className="desk-inline" onClick={() => open({type:'artifact',artifact:reference})}><FileText size={14}/>{t('Reference','引用材料')} · {reference.title}</button>}
          {(reply || run.summary) && <><h4>{t('Result','执行结果')}</h4><p>{reply?.text || run.summary}</p></>}
          {run.error && <><h4>{t('Error','错误')}</h4><p className="run-error">{localizeError(run.error,locale)}</p></>}
          {run.handoffError && <><h4>{t('Handoff error','接力错误')}</h4><p className="run-error">{localizeError(run.handoffError,locale)}</p></>}
          {output && <button className="desk-inline run-output" onClick={() => open({type:'artifact',artifact:output})}><FileText size={14}/>{output.title}<ArrowUpRight size={13}/></button>}
          {reply && <button className="desk-inline" onClick={() => enterRoom(run.roomMessageId)}><MessageSquare size={14}/>{t('View conversation','查看群会话')}</button>}
        </article>
      </div>}
  </section>;
}
