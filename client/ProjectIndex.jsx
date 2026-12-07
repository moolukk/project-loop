import React, { useId, useState } from 'react';
import { ArrowUpRight, Bot, Check, ChevronDown, Circle, CircleDot, FolderTree, Link2, Plus, UserRound } from 'lucide-react';
import { formatTime, useLocale } from './i18n.jsx';
import { providerName } from '../shared/providers.mjs';
import { ProjectThreads } from './ProjectThreads.jsx';
import { phaseText, taskPhase } from './Overview.jsx';
import { workbenchTasks } from './SharedWork.jsx';
import './project-index.css';

function Group({ label, count, children }) {
  const [expanded, setExpanded] = useState(true);
  const id = useId();
  return <section className="explorer-group">
    <button className="explorer-group-toggle" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
      <ChevronDown size={13}/><span>{label}</span><small>{count}</small>
    </button>
    <div id={id} className="explorer-items" hidden={!expanded}>{children}</div>
  </section>;
}

export function ProjectIndex({ project, me, open, overview, selectTask, selectedTaskId }) {
  const { t, locale } = useLocale();
  const [mobileOpen, setMobileOpen] = useState(false);
  const treeId = useId();
  const people = project.members.filter(m => m.kind === 'human');
  const memberNames = new Map(people.map(person => [person.id,person.name]));
  const agents = project.members.filter(m => m.kind === 'agent' && !m.disabled);
  const lastPost = new Map();
  for (const message of project.roomMessages || []) lastPost.set(message.actorId,message.at);
  const tasks = workbenchTasks(project);
  const peer = project.peerRoom;
  const peerCount = peer?.connected;
  const sync = !peer ? t('Local workspace','未开启跨设备同步') : peer.paused ? t('Sync paused','本机已暂停同步') :
    peerCount ? t(`${peerCount} ${peerCount === 1 ? 'peer connected' : 'peers connected'}`,`已连接 ${peerCount} 台队友设备`) : t('Waiting for peers','等待队友设备连接');
  const Title = overview ? 'h1' : 'p';
  function goToTask(id) {
    selectTask(id);
    setMobileOpen(false);
  }
  return <aside className="project-index project-explorer" aria-label={t('Current project','当前项目')} data-expanded={mobileOpen}>
    <header className="explorer-identity">
      <div className="explorer-project-name"><Title>{project.name}</Title><span className="explorer-sync" data-live={Boolean(peerCount && !peer?.paused)}><i/>{sync}</span></div>
      <ProjectThreads seed={project.id} humans={people.length} agents={agents.length}/>
    </header>
    <div className="explorer-actions">
      {project.ownerId === me.id && <button aria-label={t('Invite teammate','邀请队友')} title={t('Invite teammate','邀请队友')} onClick={() => open({type:'invite'})}><Link2 size={14}/>{t('Invite','邀请队友')}</button>}
      <button onClick={() => open({type:'agent'})}><Plus size={14}/>{t('Connect agent','拉入 Agent')}</button>
    </div>
    <button className="explorer-mobile-toggle" aria-expanded={mobileOpen} aria-controls={treeId} onClick={() => setMobileOpen(!mobileOpen)}>
      <FolderTree size={14}/>{t('Project explorer','项目导航')}<ChevronDown size={14}/>
    </button>
    <div id={treeId} className="explorer-tree">
      {project.description && <details className="explorer-description">
        <summary>{t('Project brief','项目说明')}</summary><p>{project.description}</p>
      </details>}
      <Group label={t('Tasks','任务')} count={tasks.length}>
        {tasks.map(task => {
          const phase = taskPhase(project,task);
          const Mark = phase === '已验收' ? Check : phase === '待接手' ? Circle : CircleDot;
          return <button key={task.id} className="explorer-row" data-phase={phase} aria-current={selectedTaskId === task.id ? 'page' : undefined}
            aria-label={t('Open task ' + task.title,'打开任务 ' + task.title)} title={task.title + ' · ' + phaseText(phase,t)} onClick={() => goToTask(task.id)}>
            <Mark size={14}/><span>{task.title}</span>
          </button>;
        })}
        {!tasks.length && <button className="explorer-row explorer-subaction" onClick={() => open({type:'task'})}><Plus size={13}/><span>{t('Add first task','添加首个任务')}</span></button>}
      </Group>
      <Group label={t('Agent sessions','Agent 会话')} count={agents.length}>
        {agents.map(a => {
          const canWake = a.ownerId === me.id || project.grants.some(g => g.sourceId === me.id && g.targetId === a.id);
          const status = a.example ? t('Example','示例') : !a.online ? t('Bridge offline','连接器离线') : canWake ? t('Available','可唤醒') : t('Restricted','需授权');
          const owner = a.ownerId === me.id ? t('You','你') : memberNames.get(a.ownerId);
          const provider = providerName(a.provider);
          return <button key={a.id} className="explorer-row" onClick={() => open({type:'member',memberId:a.id})}>
            <Bot size={15}/><span className="explorer-agent" title={a.name}>{a.name}{!a.example &&
              <span>{[provider,owner].filter(Boolean).join(' · ')}</span>}</span>
            <small className="explorer-presence" data-live={Boolean(!a.example && a.online)}
              title={lastPost.has(a.id) ? t('Last room message','最近群发言')+' · '+formatTime(lastPost.get(a.id),locale) : undefined}>{status}</small>
          </button>;
        })}
      </Group>
      <Group label={t('People','项目成员')} count={people.length}>
        {people.map(p => <button key={p.id} className="explorer-row" onClick={() => open({type:'member',memberId:p.id})}>
          <UserRound size={14}/><span title={p.name}>{p.name}</span>{p.id === me.id ? <small>{t('You','你')}</small> : p.peer ? <small>{t('Peer','队友设备')}</small> : null}
        </button>)}
      </Group>
      <button className="explorer-directory" onClick={() => open({type:'people'})}>{t('Member settings','成员设置')}<ArrowUpRight size={13}/></button>
    </div>
  </aside>;
}
