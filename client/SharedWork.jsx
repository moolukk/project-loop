import React from 'react';
import { ArrowUpRight, AtSign, CircleAlert, CircleDot, CirclePlay, MessageSquare, Share2 } from 'lucide-react';
import { formatTime, useLocale } from './i18n.jsx';
import './shared-work.css';

export function workbenchTasks(project) {
  const localIds = new Set(project.tasks.map(task => task.id));
  return [...project.tasks, ...(project.sharedWork || []).filter(task => !localIds.has(task.id))];
}

const reportLabels = {
  progress: ['In progress', '进行中', CirclePlay],
  blocked: ['Blocked', '受阻', CircleAlert],
  ready: ['Ready for review', '待验收', CircleDot],
};

export function ReportLabel({ kind }) {
  const { t } = useLocale();
  if (!reportLabels[kind]) return null;
  const [en, zh, Icon] = reportLabels[kind];
  return <span className="report-label" data-kind={kind}><Icon size={13} aria-hidden="true"/>{t(en, zh)}</span>;
}

export function MentionNames({ ids, members, me }) {
  const {t} = useLocale();
  return ids?.map(id => <span key={id} className="report-mention" data-personal={id === me.id || undefined}>
    @{id === me.id ? t('you','你') : members.find(person => person.id === id)?.name || t('Teammate','队友')}
  </span>);
}

export function ReportList({ project, me, reports, enterRoom }) {
  const { t, locale } = useLocale();
  if (!reports.length) return <p className="desk-placeholder">{t('No task updates yet.','暂时没有任务进展。')}</p>;
  return <ol className="report-list">{reports.map(report => {
    const name = project.members.find(member => member.id === report.agentId)?.name || 'Agent';
    return <li key={report.messageId}><button onClick={() => enterRoom(report.messageId)}>
      <span className="report-meta"><ReportLabel kind={report.kind}/><strong>{name}</strong>{report.taskTitle && <span>{report.taskTitle}</span>}
        <time dateTime={report.at}>{formatTime(report.at, locale)}</time></span>
      <span className="report-preview">{report.text}</span>
      <MentionNames ids={report.mentionIds} members={project.members} me={me}/>
      <ArrowUpRight className="report-link-arrow" size={14} aria-hidden="true"/>
    </button></li>;
  })}</ol>;
}

export function SharedTaskUpdates({ work, project, me, enterRoom }) {
  const { t } = useLocale();
  return <section className="task-shared-updates">
    <header><h3><MessageSquare size={15}/>{t('Task updates', '任务进展')}</h3>
      <button className="source-ref" onClick={() => enterRoom(work.shareMessageId)}><Share2 size={13}/>{t('Shared in room','已分享到群')}<ArrowUpRight size={12}/></button></header>
    <ReportList {...{project, me, enterRoom}} reports={work.reports.toReversed()}/>
  </section>;
}

export function personalMentions(project, personId) {
  const titles = new Map((project.sharedWork || []).map(work => [work.id, work.title]));
  return (project.roomMessages || []).filter(m => (m.report || m.humanUpdate)?.mentionIds?.includes(personId))
    .map(m => ({...(m.report || m.humanUpdate), messageId:m.id, agentId:m.actorId, text:m.text, at:m.at, taskTitle:titles.get((m.report || m.humanUpdate).taskId)})).reverse();
}

export function MentionsPanel({ reports, project, me, enterRoom }) {
  const {t} = useLocale();
  return <section className="task-shared-updates mentions-panel">
    <header><h1><AtSign size={17}/>{t('Mentions for you','提到我的消息')}</h1></header>
    <ReportList {...{reports, project, me, enterRoom}}/>
  </section>;
}
