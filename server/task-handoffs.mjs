import {field, requireThat} from './store.mjs';

export function handoffTaskFor(state,project,member){
  if(!member || member.kind!=='agent'||member.example||member.disabled)return null;
  if(member.peer)return member.handoffTaskId||null;
  const grant=state?.ideReporters?.[member.id];
  return grant?.allowHandoff && grant.projectId===project.id && grant.sessionId===member.threadId ? grant.taskId : null;
}
export function handoffRecipient(state,project,member,taskId){
  return member && !member.example && !member.disabled && (member.kind==='human'||handoffTaskFor(state,project,member)===taskId);
}
export function handoffData(data, ref) {
  requireThat(['offer','take','pass','withdraw'].includes(data.kind),400,'Invalid handoff action');
  const taskId=ref(data.taskId),shareMessageId=ref(data.shareMessageId),base=ref(data.base),revision=ref(data.revision);
  requireThat(taskId && shareMessageId && base && revision,400,'Invalid handoff reference');
  if(data.kind !== 'offer') return {kind:data.kind,taskId,shareMessageId,base,revision};
  const to=ref(data.to);
  requireThat(to,400,'Choose a teammate');
  return {kind:'offer',taskId,shareMessageId,base,revision,to,sourceId:ref(data.sourceId)||null,next:field(data.next,1200,'Next step')};
}

// Offers can reach a third device after their answers. Follow explicit parent references.
// Only one identity can advance each step: the owner offers, the named recipient answers.
export function handoffProjection(project,tasks) {
  const messages=project.roomMessages||[], byBase=new Map(), actors=new Set((project.members||[]).filter(m=>!m.example&&['human','agent'].includes(m.kind)).map(m=>m.id));
  const epochs=new Map(), current=new Map();
  function epoch(task,id,owner){
    const item={task,id,owner:owner||null,open:true};
    epochs.set(id,item);current.set(task.id,item);
  }
  for(const task of tasks.values())epoch(task,task.shareMessageId,null);
  for(const m of messages){
    const h=m.taskHandoff;
    if(h){
      if(!byBase.has(h.base))byBase.set(h.base,new Map());
      const branches=byBase.get(h.base);if(!branches.has(h.revision))branches.set(h.revision,[]);
      branches.get(h.revision).push(m);continue;
    }
    if(m.taskPlan){
      const p=m.taskPlan,task=tasks.get(p.taskId);
      if(!task||task.publishedBy!==m.actorId||task.shareMessageId!==p.shareMessageId||p.revision!==(task._plan||task.shareMessageId))continue;
      task._plan=m.id;epoch(task,m.id,p.assigneeId);
    }
    if(m.taskReview){
      const r=m.taskReview,task=tasks.get(r.taskId);
      if(!task||r.shareMessageId!==task.shareMessageId)continue;
      const item=current.get(task.id);
      if(r.accepted)item.open=false;
      else if(!item.open)epoch(task,m.id,Object.hasOwn(r,'resumeOwner')?r.resumeOwner:item.owner);
    }
  }
  for(const e of epochs.values()){
    const {task}=e, branches=byBase.get(e.id);
    let owner=e.owner,revision=e.id,pending=null;
    const history=task.handoffs??=[];
    const visited = new Set();
    while(branches?.has(revision) && !visited.has(revision)){
      visited.add(revision);
      const valid=branches.get(revision).filter(candidate=>{
        const h=candidate.taskHandoff;
        if(h.taskId!==task.id||h.shareMessageId!==task.shareMessageId||!actors.has(candidate.actorId))return false;
        if(pending)return h.kind==='withdraw' ? candidate.actorId===pending.from : ['take','pass'].includes(h.kind) && candidate.actorId===pending.to;
        return h.kind==='offer'&&candidate.actorId===(owner||task.publishedBy)&&h.to!==candidate.actorId&&actors.has(h.to);
      });
      // A recipient who answered offline takes precedence over a simultaneous withdrawal.
      // Use the origin UUID to break ties identically on machines with different local IDs.
      valid.sort((a,b)=>Number(a.taskHandoff.kind==='withdraw')-Number(b.taskHandoff.kind==='withdraw') || a.id.slice(-36).localeCompare(b.id.slice(-36)));
      const m=valid[0];if(!m)break;
      const h=m.taskHandoff;
      if(!pending){
        pending={id:m.id,base:e.id,from:m.actorId,to:h.to,at:m.at,done:m.text,next:h.next,sourceId:h.sourceId,state:'offered'};
        history.push(pending);
      }else{
        pending.state={take:'taken',pass:'passed',withdraw:'withdrawn'}[h.kind];pending.response=m.text;pending.receipt=m.id;pending.respondedAt=m.at;
        if(h.kind==='take')owner=m.actorId;
        pending=null;
      }
      revision=m.id;
    }
    if(pending&&(current.get(task.id)!==e||!e.open))pending.state='expired';
    if(current.get(task.id)===e){
      task.handoffBase=e.id;task.handoffRevision=revision;task.pendingHandoff=pending?.state==='offered'?pending:null;
      if(e.owner || history.some(row=>row.state==='taken') || task.planRevision || e.id!==task.shareMessageId)task.assigneeId=owner;
    }
  }
  for(const task of tasks.values())delete task._plan;
}
