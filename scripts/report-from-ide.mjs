import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { assertNativeShellSession } from '../bridge/native-report-session.mjs';
import { loadProfile, verifiedContext } from '../bridge/reporter-profile.mjs';

try {
  const {values} = parseArgs({options:{profile:{type:'string'},'profiles-dir':{type:'string'},context:{type:'boolean'},
    kind:{type:'string'},title:{type:'string'},scope:{type:'string'},decision:{type:'string'},revision:{type:'string'},after:{type:'string'},owner:{type:'string'},text:{type:'string'},mention:{type:'string',multiple:true}}});
  const profile = await loadProfile(values.profile,values['profiles-dir']);
  assertNativeShellSession(profile,process.env);
  if (values.context) {
    if (values.kind || values.text || values.mention) throw Error('Choose to read context or publish one update.');
    const {project,agent,tasks,teammates,taskId,decisions,discussions} = await verifiedContext(profile);
    if(values.decision)console.log(JSON.stringify(await profile.post('discussion',{decisionId:values.decision,after:values.after})));
    else console.log(JSON.stringify({project,agent:{id:agent.id,name:agent.name},tasks,teammates,taskId,decisions,...(discussions?{discussions}:{})}));
  } else {
    if (!['progress','blocked','ready','proposal','decision_reply'].includes(values.kind) || !values.text?.trim()) throw Error('Provide a progress kind and public update text.');
    const body = {eventId:randomUUID(),kind:values.kind,text:values.text,...(values.kind==='proposal' ? {title:values.title,scope:values.scope,ownerId:values.owner} : values.kind==='decision_reply'?{decisionId:values.decision,revision:values.revision}:{mentionIds:values.mention??[]})};
    let result;
    try { result = await profile.post('publish',body); }
    catch (error) {if (error.status && error.status<500) throw error; result=await profile.post('publish',body);}
    console.log(JSON.stringify({delivered:true,messageId:result.messageId}));
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
