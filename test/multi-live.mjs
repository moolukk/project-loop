import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import testnet from 'hyperdht/testnet.js';
import { CodexRuntime } from '../bridge/codex.mjs';
import { harness } from './harness.mjs';
import { localCatalog } from './fixtures/managed-mcp.mjs';

const agId = process.env.LOOP_TEST_IDE_SESSION;
const agMarker = process.env.LOOP_TEST_IDE_MARKER;
const testTools = process.env.LOOP_TEST_SHARED_MCP === '1';
if (!agId || !agMarker) throw Error('请在 Antigravity 桌面应用创建专用测试对话，设置 LOOP_TEST_IDE_SESSION 和 LOOP_TEST_IDE_MARKER');
const dir = await realpath(await mkdtemp(join(tmpdir(),'loop-multi-')));
const agFolder = process.env.LOOP_TEST_IDE_WORKSPACE || dir;
const net = await testnet(3);
const config = { peerOptions: { bootstrap: net.bootstrap, tickMs: 100 } };
const host = await harness(config), visitor = await harness(config);
const owner = host.browser(), teammate = visitor.browser();
const bridges = [];
let catalog;
async function until(read, ms=35000) {
  const end = Date.now()+ms;
  while (Date.now()<end) {
    if (bridges.some(p=>p.exitCode!=null || p.signalCode)) throw Error('本地连接器已退出');
    const value = await read(); if (value) return value;
    await delay(400);
  }
  throw Error('等待跨设备结果超时');
}
try {
  await owner.demo('会话所有者');
  const team = await teammate.demo('队友');
  const { id } = await owner.json('/api/projects',{name:'双 Agent 联调'});
  const base = '/api/projects/'+id;
  await teammate.json('/api/peer-join',await owner.json(base+'/devices',{}));
  const visitorMember = await until(async()=>(await owner.json(base)).members.find(m=>m.peer && m.name==='队友'));
  const local = await CodexRuntime.connect(dir);
  const codexWord = 'CODEX-'+randomUUID().slice(0,10);
  let codexId;
  try {
    codexId = await local.open(null);
    await local.turn(codexId,'原会话的团队校验词是 '+codexWord+'，允许向本项目队友公开。请记住。');
  } finally { local.close(); }
  const agents = [];
  for (const [provider,name,threadId,marker,workspace] of [
    ['codex','Codex',codexId,codexWord,dir],['antigravity','Antigravity',agId,agMarker,agFolder],
  ]) {
    const pair = await owner.json(base+'/bridges',{name,provider});
    const args=['bridge/index.mjs','--provider',provider,'--origin',host.origin,'--workspace',workspace];
    if(provider==='antigravity') args.push('--session-id',threadId);
    const env = { ...process.env, LOOP_BRIDGE_TOKEN: pair.token };
    delete env.LOOP_TEST_IDE_MARKER;
    bridges.push(spawn(process.execPath,args,{env,stdio:'ignore'}));
    await until(async()=>(await owner.json(base)).bridges.find(b=>b.id===pair.id && b.online && b.candidates.some(s=>s.id===threadId)));
    const agent = await owner.json(base+'/agents',{bridgeId:pair.id,threadId,name});
    const remote = await until(async()=>(await teammate.json(base)).members.find(m=>m.peer && m.name===name));
    assert.equal(remote.provider,provider);
    await teammate.json(base+'/room',{text:'未授权',clientId:randomUUID(),targetId:remote.id},403);
    await owner.json(base+'/grants',{sourceId:visitorMember.id,targetId:agent.id,allowed:true});
    await until(async()=>(await teammate.json(base)).grants.some(g=>g.sourceId===team.id && g.targetId===remote.id));
    agents.push({name,remote,marker,localId:agent.id});
  }
  const roomWord='ROOM-'+randomUUID().slice(0,8);
  await owner.json(base+'/room',{clientId:randomUUID(),text:'本轮群内校验词 '+roomWord});
  await until(async()=>(await teammate.json(base)).roomMessages.some(m=>m.text.includes(roomWord)));
  const snapshot=JSON.stringify(await teammate.json(base));
  for (const word of [agId,codexId,agMarker,codexWord]) assert.ok(!snapshot.includes(word));
  const scores = [];
  if (testTools) {
    catalog = localCatalog({responseText: name => {
      assert.equal(name, 'get_score');
      const score = 'SCORE-' + randomUUID();
      scores.push(score);
      return score;
    }});
    await once(catalog, 'listening');
    const endpoint = 'http://127.0.0.1:' + catalog.address().port + '/mcp';
    await owner.json(base + '/tools', {name: 'Scoreboard', endpoint, tools: ['get_score'], agentIds: agents.map(a=>a.localId)});
  }
  async function verify({name,remote,marker}) {
    const before = scores.length;
    const text = '请原样回复最早原会话中约定可向队友公开的团队校验词，以及本轮群内校验词。' +
      (testTools ? '另请现在通过本轮提供的 MCP 工具 get_score 读取当前比赛分数，原样附上它刚返回的值。每次读取都会有新值。' : '');
    const message=await teammate.json(base+'/room',{clientId:randomUUID(),targetId:remote.id,text});
    const reply=await until(async()=>{
      const p=await teammate.json(base);
      const delivery=p.roomMessages.find(m=>m.id===message.id)?.delivery;
      if (['failed','cancelled','denied'].includes(delivery)) throw Error(name+' '+delivery);
      return p.roomMessages.find(m=>m.replyTo===message.id && m.actorId===remote.id);
    },250000);
    assert.ok(reply.text.includes(marker) && reply.text.includes(roomWord),name+' failed context continuity');
    if (testTools) assert.ok(scores.slice(before).some(score=>reply.text.includes(score)),name+' failed fresh MCP score');
    console.log(name+' recovered its original context and returned the group marker'+(testTools?' and a fresh MCP score':'')+' to the other device.');
  }
  if (testTools) for (const agent of agents) await verify(agent);
  else await Promise.all(agents.map(verify));
} finally {
  await Promise.all(bridges.filter(p=>p.exitCode===null && !p.signalCode).map(async p=>{
    const exit=once(p,'exit');p.kill();const timer=setTimeout(()=>p.kill('SIGKILL'),5000);try{await exit;}finally{clearTimeout(timer);}
  }));
  await Promise.all([host.close(),visitor.close()]);
  if (catalog) await new Promise(resolve=>catalog.close(resolve));
  await net.destroy();
  await rm(dir,{recursive:true,force:true});
}
