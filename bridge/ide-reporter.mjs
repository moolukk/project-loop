import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { assertReporterSession } from './native-report-session.mjs';
import { loadProfile, verifiedContext } from './reporter-profile.mjs';

const {values} = parseArgs({options:{profile:{type:'string'},'profiles-dir':{type:'string'},'require-session-meta':{type:'boolean'}}});
const profile = await loadProfile(values.profile, values['profiles-dir']);
const versions = ['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
const info = {name:'project_loop_report',version:'1.0.0'};
const instructions = 'While working locally, proactively share concrete milestones in the project room. Report a blocker as soon as you need a teammate and mention the person who can unblock you. The team receives only the explicit report. Use project_context for task and teammate IDs. With a room-only grant, post progress and mention the person needed for help; blocked and ready require a bound task. Read confirmed decisions for the assigned task in project_context. To suggest a choice, use proposal with title, scope and a human ownerId; only that person can confirm it. For a task handoff offered to you, use take_handoff or decline_handoff with taskId, base and revision from project_context plus a public reply. When you own the task, offer_handoff also needs a listed recipient (to) and next step (next). When project_context returns withdraw:true you may withdraw your outstanding offer with withdraw_handoff, base, revision and a short public reason.';
const tools = [
  {name:'project_context',description:'Read the room, assigned task and teammates you can mention when reporting local work.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
  {name:'report_progress',description:instructions+' Publish one update per milestone. Use ready when the result is ready to review.',inputSchema:{type:'object',additionalProperties:false,properties:{base:{type:'string',description:'Handoff base from project_context.'},revision:{type:'string',description:'Current handoff revision.'},to:{type:'string',description:'Recipient ID when offering a handoff.'},next:{type:'string',description:'Next step for a handoff offer.'},kind:{type:'string',enum:['progress','blocked','ready','proposal','take_handoff','decline_handoff','offer_handoff','withdraw_handoff']},title:{type:'string',description:'Proposal question.'},ownerId:{type:'string',description:'Human decision owner for a proposal.'},scope:{type:'string',description:'Where a proposal applies.'},text:{type:'string',description:'A short public update for project teammates.'},taskId:{type:'string',description:'Optional assigned task ID from project_context.'},mentionIds:{type:'array',items:{type:'string'},description:'Project human member IDs from project_context.'}},required:['kind','text']}},
];
let initialized = false;
const send = (id, body) => process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,...body})+'\n');
const content = data => ({content:[{type:'text',text:JSON.stringify(data)}]});

async function call({name, arguments:args = {}}) {
  if (name === 'project_context') {
    const {agent,project,tasks,teammates,taskId,decisions,handoff} = await verifiedContext(profile);
    return content({...(handoff?{handoff}:{}),agent:{id:agent.id,name:agent.name},project:{id:project.id,name:project.name},taskId,decisions,
      tasks:tasks.map(({id,title,kind,accepted})=>({id,title,kind,accepted})),
      teammates:teammates.map(({id,name})=>({id,name}))});
  }
  if (name !== 'report_progress') throw Error('Unknown reporting tool.');
  const {kind,text,taskId,mentionIds,title,scope,ownerId,base,revision,to,next} = args;
  const body = {eventId:randomUUID(),kind,text,taskId,mentionIds,title,scope,ownerId,base,revision,to,next};
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await profile.post('publish', body);
      return content({delivered:true,messageId:result.messageId});
    } catch (error) {
      if (attempt || (error.status && error.status < 500)) throw error;
    }
  }
}

async function handle(line) {
  let req;
  try { req = JSON.parse(line); } catch { return send(null,{error:{code:-32700,message:'Invalid JSON'}}); }
  if (!req || req.jsonrpc !== '2.0' || typeof req.method !== 'string') return send(null,{error:{code:-32600,message:'Invalid request'}});
  if (req.id === undefined) return;
  const {id,method,params = {}} = req;
  if (method === 'server/discover') return send(id,{result:{supportedVersions:versions,capabilities:{tools:{}},resultType:'complete',_meta:{'io.modelcontextprotocol/serverInfo':info}}});
  if (method === 'initialize' && typeof params?.protocolVersion === 'string') {
    initialized = true;
    return send(id,{result:{protocolVersion:versions.includes(params.protocolVersion)?params.protocolVersion:versions[0],serverInfo:info,capabilities:{tools:{}},instructions}});
  }
  if (method === 'ping') return send(id,{result:{}});
  if (!initialized) return send(id,{error:{code:-32002,message:'Initialize first'}});
  if (method === 'tools/list') return send(id,{result:{tools}});
  if (method !== 'tools/call') return send(id,{error:{code:-32601,message:'Method not found'}});
  if (values['require-session-meta']) {
    try { assertReporterSession(profile, params?._meta); }
    catch { return send(id,{result:{isError:true,content:[{type:'text',text:'This reporter belongs to a different IDE chat. Use the reporting tool paired with this conversation.'}]}}); }
  }
  try { send(id,{result:await call(params)}); }
  catch (error) {
    const message = error.status ? `Workbench rejected this request (${error.status}). Check the grant, selected task and teammate IDs.` : 'Could not reach the bound local workbench or read its response.';
    send(id,{result:{isError:true,content:[{type:'text',text:message}]}});
  }
}
createInterface({input:process.stdin}).on('line',line=>{void handle(line);});
