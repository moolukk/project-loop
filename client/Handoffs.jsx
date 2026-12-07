import React,{useState} from 'react';
import {ArrowRight,ArrowUpRight,CornerDownRight,Code2,Send} from 'lucide-react';
import {formatTime,useLocale} from './i18n.jsx';
import {SelectField} from './SelectField.jsx';
import {usePost} from './team-post.js';
import './handoffs.css';

const person=(project,id)=>project.members.find(m=>m.id===id)?.name||'—';

export function TransferIdentity({project,id}){
  const m=project.members.find(m=>m.id===id),name=m?.name||'—';
  return <span className="transfer-identity" data-kind={m?.kind||'human'}><i aria-hidden="true">{m?.kind==='agent'?<Code2 size={12}/>:Array.from(name)[0]}</i><span>{name}</span></span>;
}

export function HandoffForm({work,project,me,runAction,close}){
  const {t}=useLocale(), {post,busy}=usePost(runAction,'handoffs');
  const pending=work.pendingHandoff,withdraw=!!pending && pending.from===me.id,peers=project.members.filter(m=>(m.kind==='human'||m.handoffTaskId===work.id) && !m.example && !m.disabled && m.id!==me.id);
  const [to,setTo]=useState(peers[0]?.id||''),[sourceId,setSource]=useState(work.reports.at(-1)?.messageId||''),[answer,setAnswer]=useState('take');
  const [revision]=useState(work.handoffRevision),stale=work.accepted||revision!==work.handoffRevision;
  const recent=project.roomMessages.filter(m=>m.text?.trim()).slice().reverse();
  return <form className="dialog-form transfer-form" onSubmit={async e=>{
    e.preventDefault();if(stale)return;
    const fields=new FormData(e.currentTarget),common={taskId:work.id,base:work.handoffBase,revision,text:fields.get('note')?.trim() || (withdraw?t('Offer withdrawn.','已收回邀请。'):'')};
    if(await post(pending?{...common,kind:withdraw?'withdraw':answer}:{...common,kind:'offer',to,sourceId:sourceId||null,next:fields.get('next')}))close();
  }}>
    <strong>{work.title}</strong>
    {stale?<p role="status">{t('This task changed. Close and reopen the handoff to review it.','任务情况已变化，请重新打开交接查看。')}</p>:pending?<>
      <div className="transfer-summary"><small>{person(project,pending.from)} → {person(project,pending.to)}</small><p>{pending.done}</p><p><CornerDownRight size={14}/>{pending.next}</p></div>
      {withdraw?<label>{t('Note (optional)','附言（可选）')}<textarea name="note" maxLength={2000}/></label>:<><label>{t('Your response','你的答复')}<SelectField value={answer} onValueChange={setAnswer} aria-label={t('Your response','你的答复')}>
        <option value="take">{t('Take ownership','接手任务')}</option><option value="pass">{t('Decline handoff','暂不接手')}</option></SelectField></label>
      <label>{answer==='take'?t('Your first step','你准备先做什么'):t('What needs to change?','还需要什么条件？')}<textarea name="note" required maxLength={2000}/></label></>}
    </>:<>
      <label>{t('Hand off to','交给哪位队友')}<SelectField value={to} onValueChange={setTo} aria-label={t('Hand off to','交给哪位队友')}>{peers.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</SelectField></label>
      <label>{t('Where things stand','现在做到哪里')}<textarea name="note" required maxLength={2000}/></label>
      <label>{t('Next step','下一步')}<textarea name="next" required maxLength={1200}/></label>
      <label>{t('Original room message','关联群里原话')}<SelectField value={sourceId} onValueChange={setSource} aria-label={t('Original room message','关联群里原话')}>
        <option value="">{t('No message attached','暂不关联')}</option>
        {recent.map(m=><option key={m.id} value={m.id}>{person(project,m.actorId)+' · '+m.text.slice(0,64)}</option>)}
      </SelectField></label>
    </>}
    <button className="button primary" disabled={busy||stale||(!pending&&!to)}>{pending?(withdraw?t('Withdraw offer','收回邀请'):answer==='take'?t('Accept handoff','确认接手'):t('Send response','发回答复')):t('Send handoff','发起交接')}</button>
  </form>;
}

export function HandoffTrail({work,project,me,open,enterRoom}){
  const {t,locale}=useLocale(), list=work.handoffs||[],pending=work.pendingHandoff;
  const [all,setAll]=useState(false);
  const mayOffer=!work.accepted && !pending && (work.assigneeId||work.publishedBy)===me.id && project.members.some(m=>(m.kind==='human'||m.handoffTaskId===work.id)&&!m.example&&!m.disabled&&m.id!==me.id);
  const mayAnswer=!work.accepted && pending?.to===me.id;
  const mayWithdraw=!work.accepted && pending?.from===me.id;
  if(!mayOffer&&!list.length)return null;
  const states={offered:t('Awaiting reply','等队友答复'),taken:t('Ownership transferred','已接手'),passed:t('Declined','暂不接手'),withdrawn:t('Withdrawn','已收回'),expired:t('Plan changed','分工已更新')};
  if(!list.length)return <button className="button transfer-offer" onClick={()=>open({type:'handoff',id:work.id})}><Send size={14}/>{t('Offer handoff','交接给队友')}</button>;
  return <section className="transfer-trail"><header><h3><Send size={15}/>{t('Handoff','任务交接')}</h3>
    {(mayOffer||mayAnswer||mayWithdraw)&&<button className="button" onClick={()=>open({type:'handoff',id:work.id})}>{mayWithdraw?t('Withdraw offer','收回邀请'):mayAnswer?t('Respond to handoff','回应交接'):t('Offer handoff','交接给队友')}</button>}</header>
    {(all?list:list.slice(-1)).map(h=><article key={h.id} data-state={h.state}>
      <div className="transfer-who"><TransferIdentity project={project} id={h.from}/><span className="transfer-arrow" aria-hidden="true"><ArrowRight size={14}/></span><TransferIdentity project={project} id={h.to}/><span className="transfer-state">{states[h.state]}</span></div>
      <dl><div><dt>{t('Done so far','目前进展')}</dt><dd>{h.done}</dd></div><div><dt>{t('Up next','交接事项')}</dt><dd>{h.next}</dd></div></dl>{h.response&&<blockquote className="transfer-reply"><CornerDownRight size={13}/><span>{h.response}</span></blockquote>}
      <footer><time>{formatTime(h.respondedAt||h.at,locale)}</time><button type="button" onClick={()=>enterRoom(h.sourceId||h.id)}>{h.sourceId?t('Original discussion','原始讨论'):t('Room entry','群内原话')}<ArrowUpRight size={12}/></button></footer>
    </article>)}
    {list.length>1&&<button className="source-ref" onClick={()=>setAll(!all)}>{all?t('Latest handoff','仅看最近一次'):t('Handoff history','查看交接历史')+' ('+list.length+')'}</button>}
  </section>;
}
