import { SelectField } from './SelectField.jsx';
import React, { useState } from 'react';
import { ArrowDown, ArrowUpRight, FileText, Plus } from 'lucide-react';
import { RelayDesk } from './RelayDesk.jsx';
import { phaseText, taskPhase } from './Overview.jsx';
import { useLocale } from './i18n.jsx';
import './desk-preview.css';

const urlFor = mode => {
  const url = new URL(location.href);
  url.searchParams.set('desk',mode);
  return url.pathname + url.search;
};

function ProofDesk({ project, who, open, selectTask }) {
  const { t,locale } = useLocale();
  const when = new Intl.DateTimeFormat(locale,{month:'long',day:'numeric'});
  const docs = project.artifacts.filter(a => a.purpose !== 'reference').toReversed();
  const [selected, setDoc] = useState(null);
  const doc = docs.find(d => d.id === selected) || docs[0];
  const task = doc && project.tasks.find(t => t.id === doc.taskId);
  return <>
    <div className="proof-layout"><div className="proof-folio">
      {doc ? <article className="proof-paper" aria-label={t('Deliverable','交付文稿')}>
        <h2>{doc.title}</h2>
        <p className="paper-byline">{t('Submitted by ' + who(doc.actorId),who(doc.actorId) + ' 提交')} <span>·</span> {when.format(new Date(doc.createdAt))}</p>
        <div className="proof-text">{doc.content}</div>
      </article> : <article className="proof-paper empty-paper"><FileText size={28}/><h2>{t('No deliverables yet','还没有交付文稿')}</h2></article>}
    </div>
    <aside className="proof-margin">
      {docs.length > 1 && <div className="margin-section">
        <label className="doc-picker"><strong>{t('Switch document','切换文稿')}</strong>
          <SelectField aria-label={t('Choose deliverable','选择交付文稿')} value={doc.id} onValueChange={setDoc}>
            {docs.map(d=><option key={d.id} value={d.id}>{d.title} · {who(d.actorId)}</option>)}</SelectField></label>
      </div>}
      {task && <div className="margin-section pencil-note">
        <h3>{t('Source task','来源任务')}</h3>
        <button className="proof-source" onClick={()=>selectTask(task.id)}>{task.title} <ArrowUpRight size={14}/></button>
        {task.acceptance && <><h3>{t('Acceptance criteria','验收要求')}</h3><p>{task.acceptance}</p></>}
        <p className="proof-phase">{phaseText(taskPhase(project,task),t)}</p>
      </div>}
      <details className="proof-tasks" open={!doc || undefined}><summary>{t('Project tasks','项目任务')} <ArrowDown size={13}/></summary>
        {project.tasks.map(t=><button key={t.id} onClick={()=>selectTask(t.id)}>{t.title}<ArrowUpRight size={13}/></button>)}
        <button onClick={()=>open({type:'task'})}><Plus size={14}/>{t('New task','新建任务')}</button></details>
    </aside></div>
  </>;
}

export function DeskPreview({ mode, project, who, open, selectTask }) {
  const { t } = useLocale();
  return <section className={'desk-preview preview-'+mode}>
    <header className="edition-head"><h1>{project.name}</h1>
      <nav className="edition-modes" aria-label={t('Workspace design preview','工作台设计预览')}>
        <a href={urlFor('relay')} aria-current={mode==='relay'?'page':undefined}>{t('Task relay','任务接力')}</a>
        <a href={urlFor('proof')} aria-current={mode==='proof'?'page':undefined}>{t('Document review','文稿审阅')}</a>
      </nav></header>
    {mode==='relay' ? <RelayDesk project={project} who={who} open={open} selectTask={selectTask}/> :
      <ProofDesk project={project} who={who} open={open} selectTask={selectTask}/>}
  </section>;
}
