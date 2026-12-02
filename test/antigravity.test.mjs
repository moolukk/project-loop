import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { ideSessions } from '../bridge/antigravity.mjs';
import { harness, projectFixture } from './harness.mjs';

test('IDE catalog respects native folder and idle metadata; standalone chats require exact local selection', t => {
  const dir = mkdtempSync(join(tmpdir(),'loop-ide-catalog-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const filename = join(dir,'index.db'), db = new DatabaseSync(filename);
  db.exec('CREATE TABLE conversation_summaries (app_data_dir, conversation_id, title, workspace_uris, status, not_fully_idle, last_modified_time)');
  const add = (roots,busy=0,status='') => {
    const id = randomUUID();
    db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?,?,?,?,?)').run('antigravity',id,'本机会话',roots,status,busy,'2026-12-02T00:00:00Z');
    return id;
  };
  const folder = JSON.stringify([pathToFileURL(process.cwd()).href]);
  const local = add(folder), loose = add(''), other = add(JSON.stringify([pathToFileURL('/').href]));
  const busy = add(folder,1), running = add(folder,0,'CASCADE_RUN_STATUS_RUNNING');
  const invalid = add('bad uri');
  db.close();
  assert.deepEqual(ideSessions(filename,process.cwd()).map(s=>s.id),[local]);
  assert.equal(ideSessions(filename,process.cwd(),loose)[0].id,loose);
  for (const id of [busy,running,invalid,other]) assert.deepEqual(ideSessions(filename,process.cwd(),id),[]);
  assert.throws(()=>ideSessions(filename,process.cwd(),'bad ID'));
});

test('bridge provider is bound at pairing and the IDE session stays private', async t => {
  const hub = await harness(); t.after(()=>hub.close());
  const {owner,teammate,base} = await projectFixture(hub);
  const ag = await owner.json(base+'/bridges',{name:'桌面',provider:'antigravity'});
  const id = randomUUID();
  await hub.worker(ag.token,'heartbeat',{provider:'codex',candidates:[]},409);
  await hub.worker(ag.token,'heartbeat',{provider:'antigravity',candidates:[{id,title:'局部标题'}]});
  await owner.json(base+'/agents',{name:'AG',bridgeId:ag.id},400);
  await owner.json(base+'/agents',{name:'AG',bridgeId:ag.id,threadId:id});
  const cx = await owner.json(base+'/bridges',{name:'旧版连接器'});
  await hub.worker(cx.token,'heartbeat',{candidates:[{id,title:'another'}]});
  await owner.json(base+'/agents',{name:'CX',bridgeId:cx.id,threadId:id});
  const p = await teammate.json(base);
  assert.equal(p.members.find(m=>m.name==='AG').provider,'antigravity');
  assert.ok(!JSON.stringify(p).includes(id) && !JSON.stringify(p).includes('局部标题'));
});
