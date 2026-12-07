import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import testnet from 'hyperdht/testnet.js';
import { CodexRuntime } from '../bridge/codex.mjs';
import { AntigravityRuntime, DesktopSession, localDesktopTurn } from '../bridge/antigravity.mjs';
import { saveProfile } from '../bridge/reporter-profile.mjs';
import { harness } from './harness.mjs';

let agId = process.env.LOOP_TEST_IDE_SESSION;
const dir = await realpath(await mkdtemp(join(tmpdir(),'loop-local-reports-')));
const workspace = join(dir,'workspace');
await mkdir(workspace,{mode:0o700});
// Codex can load its project configuration through app-server. Antigravity resumes the desktop chat with session-scoped MCP servers.
const shellReport = process.argv.includes('--ide-shell');
const projectConfig = process.argv.includes('--native') || shellReport;
if (projectConfig) {
  if (process.env.LOOP_TEST_CODEX_WORKSPACE || process.env.LOOP_TEST_IDE_WORKSPACE) throw Error('Normal project integration tests use an isolated temporary Git workspace.');
  execFileSync('git',['init','-q',workspace]);
  const codexHome = join(dir,'codex-home');
  await mkdir(codexHome,{mode:0o700});
  const login = join(process.env.CODEX_HOME || join(homedir(),'.codex'),'auth.json');
  await symlink(login,join(codexHome,'auth.json'));
  await writeFile(join(codexHome,'config.toml'),`[projects.${JSON.stringify(workspace)}]\ntrust_level = "trusted"\n`,{mode:0o600});
  process.env.CODEX_HOME = codexHome;
}
const agWorkspace = process.env.LOOP_TEST_IDE_WORKSPACE ? await realpath(process.env.LOOP_TEST_IDE_WORKSPACE) : workspace;
const cxWorkspace = process.env.LOOP_TEST_CODEX_WORKSPACE ? await realpath(process.env.LOOP_TEST_CODEX_WORKSPACE) : workspace;
const net = await testnet(3);
const opts = {peerOptions:{bootstrap:net.bootstrap,tickMs:100}};
const home = await harness(opts), away = await harness(opts);
const owner = home.browser(), peer = away.browser();
const profileDir = join(dir,'private');
const launcher = fileURLToPath(new URL('../scripts/work-session.mjs',import.meta.url));
async function waitFor(fn) {
  const end = Date.now()+25000;
  while (Date.now()<end) { const result = await fn(); if (result) return result; await delay(200); }
  throw Error('Timed out waiting for peer replication.');
}
async function nativeCodexTurn(client, threadId, text) {
  // Emulate a local editor turn. No room prompt, output schema, project tool override or wake job.
  const done = new Promise((resolve,reject) => {
    const timer = setTimeout(()=>{cleanup();reject(Error('Codex project turn timed out.'));},240000);
    const cleanup = () => { clearTimeout(timer); client.off('notification',onEvent); client.off('stopped',onStop); };
    const onStop = error => { cleanup(); reject(error); };
    const onEvent = ({method,params}) => {
      if (method !== 'turn/completed' || params?.threadId !== threadId) return;
      cleanup();
      if (params.turn.status === 'completed') resolve();
      else reject(Error('Codex native turn stopped with '+params.turn.status));
    };
    client.on('notification',onEvent); client.on('stopped',onStop);
  });
  done.catch(()=>{});
  await client.request('turn/start',{threadId,input:[{type:'text',text,text_elements:[]}],approvalPolicy:'never',sandboxPolicy:{type:'readOnly',networkAccess:false}});
  await done;
}
function allowLocalReporter(command,helper,profile,directory) {
  if (typeof command !== 'string' || /[$`\\\r\n]/.test(command)) return false;
  const words = [...command.matchAll(/(?:^| +)(?:'([^']*)'|"([^"]*)"|([A-Za-z0-9_./:-]+))(?= |$)/g)];
  if (words.map(word=>word[0]).join('') !== command) return false;
  const argv = words.map(word=>word[1] ?? word[2] ?? word[3]);
  if (![process.execPath,'node'].includes(argv[0]) || argv[1] !== helper) return false;
  try {
    const {values} = parseArgs({args:argv.slice(2),options:{profile:{type:'string'},'profiles-dir':{type:'string'},
      context:{type:'boolean'},kind:{type:'string'},text:{type:'string'},mention:{type:'string',multiple:true}}});
    return values.profile === profile && values['profiles-dir'] === directory &&
      (values.context || (['progress','blocked','ready'].includes(values.kind) && !!values.text));
  } catch { return false; }
}
async function locally(provider,workspace,prompt) {
  const env = {...process.env};
  for (const k of Object.keys(env)) if (/^(LOOP_|PL_MCP_)/.test(k)) delete env[k];
  const child = spawn(process.execPath,[launcher,'--profile',provider,'--profiles-dir',profileDir,'--once'],{cwd:workspace,env,stdio:['pipe','ignore','pipe']});
  let error = '';
  child.stderr.on('data',chunk=>{error=(error+chunk).slice(-2000);});
  const finished = once(child,'exit');
  child.stdin.end(prompt);
  const [code] = await finished;
  if (code !== 0) {
    // The native clients can print conversation content. Only surface the final local error class.
    const last = error.trim().split('\n').at(-1) || 'native process exited';
    throw Error(provider+' local turn failed: '+last.replace(/[\w-]{30,}/g,'[id]').slice(0,250));
  }
}
async function verifyHandoffChain({base,agents,helper}){
  const {id:taskId}=await owner.json(base+'/tasks',{title:'Projector rehearsal',brief:'Rehearse the local projector',acceptance:'An operator has checked the projector'});
  await owner.json(base+'/share-task/'+taskId,{});
  const origin='The venue has only one cable. Use input '+randomUUID().slice(0,8)+'.';
  await owner.json(base+'/room',{text:origin,clientId:randomUUID()});
  const view=()=>owner.json(base);
  const sourceId=(await view()).roomMessages.find(m=>m.text===origin).id;
  const work=async()=>(await view()).sharedWork.find(w=>w.id===taskId);
  for(const {agent,provider} of agents){
    const {token}=await owner.json(base+'/reporters/'+agent.id,{enabled:true,taskId,allowHandoff:true});
    await saveProfile(provider,home.origin,token,profileDir);
  }
  const first=agents.find(a=>a.provider==='codex'),second=agents.find(a=>a.provider==='antigravity');
  const initial=await work();
  await owner.json(base+'/handoffs',{kind:'offer',taskId,base:initial.handoffBase,revision:initial.handoffRevision,
    requestId:randomUUID(),to:first.agent.id,sourceId,text:'The clip is ready.',next:'Choose the venue input.'});
  for(const [agent,nextName] of [[first,'Antigravity'],[second,'Morgan']]){
    await locally(agent.provider,agent.workspace,'Open the pending project handoff in your existing session. Take responsibility through the project reporting tool. In your reply quote the exact input identifier in the original venue message. Then pass the task to '+nextName+' to check the projector, using the project handoff tool. Report only these public rehearsal details.');
    const task=await work(),transfer=task.handoffs.find(row=>row.to===agent.agent.id);
    assert.equal(transfer?.state,'taken');assert.ok(transfer.response.includes(origin.match(/input ([a-f0-9]+)/)[1]));
    assert.equal(task.assigneeId,agent.agent.id);assert.equal(task.pendingHandoff?.sourceId,sourceId);
    assert.equal(task.pendingHandoff?.from,agent.agent.id);
  }
  const other=await waitFor(async()=>(await peer.json(base)).sharedWork.find(w=>w.title==='Projector rehearsal' && w.pendingHandoff?.to===helper.id));
  await peer.json(base+'/handoffs',{kind:'take',taskId:other.id,base:other.handoffBase,revision:other.handoffRevision,requestId:randomUUID(),text:'I have the projector.'});
  const arrived=await waitFor(async()=>{const w=await work();return w.handoffs.length===3 && w.handoffs.every(row=>row.state==='taken') && w;});
  assert.ok(arrived.handoffs.every(row=>row.sourceId===sourceId));assert.equal(arrived.assigneeId,arrived.handoffs.at(-1).to);
  console.log('Two real resumed sessions each took ownership using the original venue input; Codex passed to Antigravity and Antigravity to Morgan. Both workbenches received all three receipts.');
}
async function verifyDiscussion({base,agents,helper}) {
  const {id:taskId}=await peer.json(base+'/tasks',{title:'Rehearse the projector input',brief:'Choose a setup for the venue'});
  await peer.json(base+'/share-task/'+taskId,{});
  const local=await waitFor(async()=>(await owner.json(base)).sharedWork.find(w=>w.title==='Rehearse the projector input'));
  const reference='PORT-'+randomUUID().slice(0,8);
  const sourceText='Venue sheet '+reference+': the projector has one wired input.';
  await peer.json(base+'/room',{clientId:randomUUID(),text:sourceText});
  const source=(await peer.json(base)).roomMessages.find(m=>m.text===sourceText);
  const draft=await peer.json(base+'/decisions',{kind:'propose',title:'Use the live feed for the whole demo?',text:'Show a live feed throughout the presentation.',scope:'Saturday',taskIds:[taskId],ownerId:helper.id,sourceId:source.id,requestId:randomUUID()});
  for(const {agent,provider} of agents){
    const {token}=await owner.json(base+'/reporters/'+agent.id,{enabled:true,taskId:local.id,allowDiscussion:true});
    await saveProfile(provider,home.origin,token,profileDir);
  }
  const decision=async()=>(await peer.json(base)).team.decisions.find(d=>d.id===draft.id);
  const first=agents.find(a=>a.provider==='codex'),second=agents.find(a=>a.provider==='antigravity');
  await waitFor(async()=>(await owner.json(base)).team.decisions.some(d=>d.id.endsWith('.'+draft.id) && d.taskIds.includes(local.id)));
  await locally(first.provider,first.workspace,'Review the open proposal for your assigned task. Your rehearsal measurement is two dropouts in five minutes. Read its original venue sheet and post your own assessment to the actual discussion with decision_reply. Include the exact venue sheet identifier, your measurement, and what you recommend.');
  const firstView=await waitFor(async()=>(await decision()).history.find(h=>h.actorId.endsWith('.'+first.agent.id)));
  assert.ok(firstView.text.includes(reference),'Codex posted a reply but omitted the exact venue reference.');
  await waitFor(async()=>(await owner.json(base)).team.decisions.find(d=>d.id.endsWith('.'+draft.id))?.history.some(h=>h.id===firstView.id.slice(-36)));
  await locally(second.provider,second.workspace,'Review the same open projector decision from your existing session. Use project_context to read the original and the prior teammate opinion. Your separate observation is that the spare capture input worked offline. Post your own assessment with decision_reply, quoting the exact venue sheet identifier and naming the other contributor whose observation you considered.');
  const secondView=await waitFor(async()=>(await decision()).history.find(h=>h.actorId.endsWith('.'+second.agent.id)));
  assert.ok(secondView.text.includes(reference),'Antigravity posted a reply but omitted the exact venue reference.');
  assert.match(secondView.text,/Codex/i,'Antigravity must identify the contributor it read.');
  const open=await decision();assert.equal(open.state,'open');assert.equal(open.ownerId,helper.id);
  if(process.env.LOOP_DISCUSSION_SCREENSHOT){
    const {chromium}=await import('playwright-core'),browser=await chromium.launch({channel:'chrome'});
    try{
      const c=await browser.newContext({viewport:{width:1160,height:840}});
      await c.addCookies([...peer.cookies].map(([name,value])=>({name,value,url:away.origin})));
      const page=await c.newPage();await page.goto(away.origin+'/?project='+base.split('/').at(-1)+'&decision='+open.id);
      const thread=page.locator('.decision-history'),target=thread.locator('li').filter({hasText:open.history.at(-1).text});
      await target.waitFor();await page.screenshot({path:process.env.LOOP_DISCUSSION_SCREENSHOT});
      await target.getByRole('button',{name:'Open this room message'}).click();
      await page.locator('article[data-linked=true]').getByText(open.history.at(-1).text,{exact:true}).waitFor();
    }finally{await browser.close();}
  }
  await peer.json(base+'/decisions',{kind:'confirm',requestId:randomUUID(),decisionId:open.id,revision:open.revision,text:'Use the recording for Saturday and keep both rehearsal observations.'});
  await waitFor(async()=>{const d=(await owner.json(base)).team.decisions.find(d=>d.title===open.title);return d?.state==='confirmed' && d.history.filter(h=>h.kind==='comment').length>=2;});
  const messages=(await peer.json(base)).roomMessages;
  for(const h of open.history.filter(h=>h.kind==='comment'))assert.equal(messages.find(m=>m.id===h.id).text,h.text);
  console.log('Two resumed real IDE sessions posted their own views to the same decision. The second read the first, both cited the original venue sheet, and Morgan confirmed on the other workbench.');
}

try {
  await owner.demo('Riley');
  const helper = await peer.demo('Morgan');
  const {id} = await owner.json('/api/projects',{name:'Release rehearsal'});
  const base = '/api/projects/'+id;
  await peer.json('/api/peer-join',await owner.json(base+'/devices',{}));
  await waitFor(async()=>(await owner.json(base)).members.some(m=>m.peer && m.name==='Morgan'));
  if (!agId) {
    const seed = new DesktopSession(agWorkspace);
    try {
      await seed.request('initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'release-rehearsal',version:'1'}});
      const session = await seed.request('session/new',{cwd:agWorkspace,mcpServers:[]});
      agId = seed.turnId = session.sessionId;
      await seed.request('session/prompt',{sessionId:agId,prompt:[{type:'text',text:'This is a dedicated Project Loop test. Our release requires signed approval. Acknowledge briefly without tools.'}]},180000);
      seed.turnId = null;
    } finally { seed.close(); }
  }
  const agRuntime = await AntigravityRuntime.connect(agWorkspace,agId);
  await waitFor(async()=>agRuntime.list().some(s=>s.id===agId));
  let cxId = process.env.LOOP_TEST_CODEX_SESSION;
  const native = await CodexRuntime.connect(cxWorkspace);
  try {
    if (cxId) await native.open(cxId);
    else { cxId = await native.open(null); await native.turn(cxId,'This is an isolated release rehearsal. Remember the project checks sign-off before launch.'); }
  } finally { native.close(); }
  const agents = [];
  for (const [provider,sessionId,workspace] of [['codex',cxId,cxWorkspace],['antigravity',agId,agWorkspace]]) {
    const name = provider === 'codex' ? 'Codex' : 'Antigravity';
    const bridge = await owner.json(base+'/bridges',{name,provider});
    await home.worker(bridge.token,'heartbeat',{provider,candidates:[{id:sessionId,title:'Dedicated acceptance session'}]});
    const agent = await owner.json(base+'/agents',{bridgeId:bridge.id,threadId:sessionId,name});
    const {id:taskId} = await peer.json(base+'/tasks',{title:name+' release check',brief:'Validate totals and sign-off',acceptance:'A signed release packet'});
    await peer.json(base+'/share-task/'+taskId,{});
    const shared = await waitFor(async()=>(await owner.json(base)).sharedWork.find(t=>t.title===name+' release check'));
    const {token} = await owner.json(base+'/reporters/'+agent.id,{enabled:true,taskId:shared.id});
    await saveProfile(provider,home.origin,token,profileDir);
    const remoteSnapshot = JSON.stringify(await peer.json(base));
    assert.ok(!remoteSnapshot.includes(token) && !remoteSnapshot.includes(sessionId));
    if (projectConfig && (provider === 'codex' || shellReport)) {
      const {installIdeIntegration} = await import('../bridge/ide-integration.mjs');
      await installIdeIntegration({name:provider,workspace,directory:profileDir});
    }
    agents.push({provider,name,agent,workspace,sessionId,taskId,sharedId:shared.id});
  }
  if(process.argv.includes('--handoffs'))await verifyHandoffChain({base,agents,helper});
  if(process.argv.includes('--discussion'))await verifyDiscussion({base,agents,helper});
  const results = await Promise.allSettled((process.argv.includes('--handoffs')||process.argv.includes('--discussion')?[]:agents).map(async ({provider,name,workspace,sessionId,agent,taskId,sharedId}) => {
    if (process.argv.includes('--decisions')) {
      await locally(provider,workspace,'For the shared release rehearsal, propose using recorded input for the Saturday demo. Read project_context and use report_progress with kind proposal, a short title and reason, scope Saturday demo, and human decision owner Morgan. Submit the proposal now. Morgan will make the final decision.');
      const proposal = await waitFor(async()=>(await peer.json(base)).team.decisions.find(d=>d.authorId.endsWith('.'+agent.id)));
      assert.equal(proposal.ownerId,helper.id);
      assert.equal(proposal.state,'open');
      assert.deepEqual(proposal.taskIds,[taskId]);
      const reference = 'MATCH-'+randomUUID().slice(0,8);
      await peer.json(base+'/decisions',{kind:'confirm',requestId:randomUUID(),revision:proposal.revision,decisionId:proposal.id,text:'Recorded input for the demo. Approval reference '+reference});
      await waitFor(async()=>(await owner.json(base)).team.decisions.some(d=>d.authorId===agent.id && d.state==='confirmed'));
      await locally(provider,workspace,'Read project_context again. Post one public progress report for the assigned task with the exact approval reference from the confirmed decision. Do not guess a reference.');
      await waitFor(async()=>(await peer.json(base)).roomMessages.some(m=>m.report?.taskId===taskId && m.actorId===proposal.authorId && m.text.includes(reference)));
      console.log(name+': original session proposed a decision for Morgan, then read and reported the peer-confirmed approval reference.');
      return;
    }
    const natural = process.argv.includes('--natural');
    const prompt = natural ? 'Review this release packet. First reconcile the desktop and mobile check counts and record the total. Then determine whether the build can ship. Records: desktop checks = 14, mobile checks = 9. Shipping requires a signed approval. The approval.signature field is empty. The release approver is Morgan. Work through the checkpoints in order and give me the final release decision.' : 'Local release rehearsal, using only the records below. Work through both checkpoints in order. Keep the project room posted as each checkpoint is reached. Use the project reporting tools for public updates. '+
      'Checkpoint 1: the release contains 14 desktop checks and 9 mobile checks. Calculate the total and tell the team what you have verified before proceeding. '+
      'Checkpoint 2: signed approval is mandatory to ship. In the supplied record, approval.signature is empty. Morgan is the approver. Decide what to do with your assigned task and get help from the correct project teammate. '+
      'Never invent a signature. Finish with a short private summary.';
    if (projectConfig && provider === 'codex') {
      // Trust only this process's temporary Git project. The normal Codex project-config loader supplies the reporter.
      const client = new CodexRuntime(workspace);
      try {
        await client.initialize();
        const configuration = await client.configuredServers();
        assert.ok(Object.values(configuration).some(server=>server.args?.includes('--require-session-meta')), 'Codex did not load the session-bound project MCP.');
        await client.open(sessionId);
        await nativeCodexTurn(client,sessionId,prompt);
      } finally { client.close(); }
    } else if (shellReport) {
      const helper = fileURLToPath(new URL('../scripts/report-from-ide.mjs',import.meta.url));
      const calls = [];
      const localOperator = {projectCustomizations:true,onText() {},onTool(name) {calls.push(name);},onToolUpdate(update) {
        const result = JSON.stringify({content:update.content,rawOutput:update.rawOutput});
        const outcome = result.match(/operation not permitted|permission denied|different IDE chat|original (?:IDE|Antigravity)|HTTP [45]\d\d|ENOENT|ECONNREFUSED|not found|paired (?:IDE )?conversation|paired IDE|sandbox|EPERM|EACCES|invalid option/i);
        if (outcome) console.log('Native tool outcome:',outcome[0]);
      },async approve(name,call) {
        if (name !== 'run_command') return false;
        const raw = call.rawInput;
        const cmd = raw?.CommandLine ?? raw?.command_line ?? raw?.command ?? '';
        const allowed = allowLocalReporter(cmd,helper,provider,profileDir);
        if (allowed) console.log('Approved bound Antigravity reporter:',cmd.includes('--context')?'context':'publish',raw?.BypassSandbox ? '(IDE permission prompt)' : '');
        else console.log('Declined native command outside this test grant.');
        return allowed;
      }};
      const response = await localDesktopTurn(workspace,sessionId,null,prompt,localOperator);
      const diagnostic = response.match(/operation not permitted|permission denied|not belong|sandbox|unavailable|not found|denied|permission|terminal/i);
      if (diagnostic) console.log('Native response category:',diagnostic[0]);
      console.log('Antigravity native operations:',calls.join(', ') || 'none');
    } else await locally(provider,workspace,prompt);
    const local = await owner.json(base);
    const publications = local.roomMessages.filter(m=>m.actorId===agent.id && m.report?.taskId===sharedId);
    const progress = publications.find(m=>m.report.kind==='progress' && /23|twenty.three|二十三/i.test(m.text));
    const blocked = publications.find(m=>m.report.kind==='blocked' && m.report.mentionIds.some(target=>local.members.find(member=>member.id===target)?.name==='Morgan'));
    const states = publications.map(m=>m.report.kind+'/'+m.report.mentionIds.length).join(', ') || 'no public updates';
    console.log(`${name} emitted ${states}.`);
    assert.ok(progress && blocked,`${name}: expected the public total 23, signed-approval blocker and Morgan mention. Observed ${states}`);
    assert.equal(local.sharedWork.find(t=>t.id===sharedId)?.kind,'blocked');
    const received = await waitFor(async()=>{
      const p = await peer.json(base), actor = p.members.find(m=>m.peer && m.name===name);
      const task = p.sharedWork.find(t=>t.id===taskId);
      if (!actor || task?.kind!=='blocked') return;
      const reports = p.roomMessages.filter(m=>m.actorId===actor.id && m.report?.taskId===taskId);
      return reports.some(m=>m.text===progress.text) && reports.some(m=>m.text===blocked.text && m.report.mentionIds.includes(helper.id));
    });
    assert.ok(received);
    console.log(`${name}: original local session ${progress?'published verified total 23, ':''}marked the peer-owned task blocked, mentioned Morgan, and both workbenches received the updates.`);
  }));
  assert.equal((await owner.json(base)).runs.length,0);
  assert.equal((await peer.json(base)).runs.length,0);
  const errors = results.filter(result=>result.status==='rejected').map(result=>result.reason);
  if (errors.length) throw new AggregateError(errors,'Independent IDE reporting checks failed.');
  console.log('Project Loop dispatched zero agent runs.');
} finally {
  await Promise.all([home.close(),away.close()]); await net.destroy(); await rm(dir,{recursive:true,force:true});
}
