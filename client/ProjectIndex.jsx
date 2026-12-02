import React from 'react';
import { ArrowUpRight, Code2, Link2, Plus, Radio } from 'lucide-react';
import { ProjectThreads } from './ProjectThreads.jsx';

export function ProjectIndex({ project, me, open, overview }) {
  const people = project.members.filter(m => m.kind === 'human');
  const agents = project.members.filter(m => m.kind === 'agent' && !m.disabled);
  const peer = project.peerRoom;
  const sync = !peer ? '未开启跨设备同步' : peer.paused ? '本机已暂停同步' :
    peer.connected ? `已连接 ${peer.connected} 台队友设备` : '等待队友设备连接';
  const Title = overview ? 'h1' : 'p';
  const description = project.description;
  return <aside className="project-index" data-overview={overview || undefined} aria-label="当前项目">
    <div className="project-cover">
      <Title className="cover-title">{project.name}</Title>
      {description && (description.length > 95 || description.split('\n').length > 3
        ? <details className="cover-description"><summary>项目说明</summary><p>{description}</p></details>
        : <p className="cover-description">{description}</p>)}
      <ProjectThreads seed={project.id} humans={people.length} agents={agents.length}/>
      <div className="cover-status"><Radio size={14}/>{sync}</div>
    </div>
    <div className="index-actions">
      {project.ownerId === me.id && <button onClick={() => open({type:'invite'})}><Link2 size={16}/>邀请队友</button>}
      <button onClick={() => open({type:'agent'})}><Plus size={16}/>拉入 Agent</button>
    </div>
    <div className="index-roster">
      <button className="roster-heading" onClick={() => open({type:'people'})}>项目成员 <span>{people.length} 人 · {agents.length} Agent</span><ArrowUpRight size={14}/></button>
      {people.slice(0,3).map(p => <button key={p.id} className="index-member" onClick={() => open({type:'member', memberId:p.id})}>
        <span className="avatar sm human" aria-hidden="true">{Array.from(p.name)[0]}</span><strong>{p.name}</strong>
        <small>{p.id === me.id ? '你' : p.peer ? '队友设备' : '成员'}</small>
      </button>)}
      {agents.slice(0,3).map(a => <button key={a.id} className="index-member" onClick={() => open({type:'member', memberId:a.id})}>
        <span className="avatar sm agent" aria-hidden="true"><Code2 size={15}/></span><strong>{a.name}</strong>
        <small>{a.example ? '示例' : !a.online ? '离线' : (a.ownerId === me.id || project.grants.some(g => g.sourceId === me.id && g.targetId === a.id)) ? '可唤醒' : '需授权'}</small>
      </button>)}
      {(people.length > 3 || agents.length > 3) && <button className="index-more" onClick={() => open({type:'people'})}>查看所有成员 <ArrowUpRight size={13}/></button>}
    </div>
  </aside>;
}
