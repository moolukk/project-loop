import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { chmod, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadProfile, nativeReporter, reporterConnection, saveProfile } from '../bridge/reporter-profile.mjs';

const key = 'test-key-'.repeat(5);
const sessionId = '00000000-0000-4000-8000-000000000001';
test('native reporting MCP keeps the grant and original session off the model surface and retries the same event UUID', async t => {
  const dir = await mkdtemp(join(tmpdir(),'reporter-mcp-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const bodies = [];
  let requests = 0;
  const workbench = createServer(async(req,res)=>{
    requests++;
    assert.equal(req.headers.authorization,'Bearer '+key);
    const chunks=[]; for await (const chunk of req) chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    if (req.url === '/worker/report/context') return res.end(JSON.stringify({agent:{id:'a',name:'Dev',sessionId,provider:'codex'},project:{id:'p',name:'Room'},tasks:[{id:'t',title:'Code review'}],teammates:[{id:'m',name:'Morgan'}],taskId:'t'}));
    assert.equal(req.url,'/worker/report/publish');
    bodies.push(body);
    if (bodies.length===1) return res.writeHead(503).end();
    return res.end(JSON.stringify({messageId:'published'}));
  });
  workbench.listen(0,'127.0.0.1'); await once(workbench,'listening');
  t.after(()=>new Promise(resolve=>workbench.close(resolve)));
  const origin='http://127.0.0.1:'+workbench.address().port;
  await saveProfile('qa',origin,key,dir);
  if (process.platform !== 'win32') assert.equal((await stat(join(dir,'qa.json'))).mode & 0o777,0o600);
  const server = nativeReporter('qa',dir);
  assert.ok(!JSON.stringify(server).includes(key));
  const transport = new StdioClientTransport({command:server.command,args:server.args});
  const client = new Client({name:'test',version:'1'});
  await client.connect(transport); t.after(()=>client.close());
  assert.deepEqual((await client.listTools()).tools.map(tool=>tool.name),server.tools);
  const context = (await client.callTool({name:'project_context',arguments:{}})).content[0].text;
  assert.ok(context.includes('Morgan') && !context.includes(key) && !context.includes(sessionId));
  const report = {kind:'blocked',text:'Need the signed release packet.',mentionIds:['m']};
  assert.ok(!(await client.callTool({name:'report_progress',arguments:report})).isError);
  assert.equal(bodies.length,2); assert.deepEqual(bodies[0],bodies[1]);
  const {eventId,...sent} = bodies[0]; assert.match(eventId,/^[a-f\d-]{36}$/); assert.deepEqual(sent,report);
  const checked = new Client({name:'native-chat',version:'1'});
  await checked.connect(new StdioClientTransport({command:server.command,args:[...server.args,'--require-session-meta']}));
  t.after(()=>checked.close());
  const before = requests;
  for (const name of ['project_context','report_progress']) {
    const denial = await checked.callTool({name,arguments:{},_meta:{threadId:'other-session'}});
    assert.equal(denial.isError,true);
    assert.match(denial.content[0].text,/different IDE chat/);
  }
  assert.equal(requests,before);
  const bound = await checked.callTool({name:'project_context',arguments:{},_meta:{threadId:sessionId}});
  assert.ok(!bound.isError && bound.content[0].text.includes('Morgan'));
  if (process.platform !== 'win32') {
    await chmod(join(dir,'qa.json'),0o644);
    await assert.rejects(loadProfile('qa',dir),/owner-only/);
  }
});

test('grants stay on loopback, profiles cannot be read via relative paths', async () => {
  for (const addr of ['https://example.org','http://127.0.0.1:3000/t','http://localhost?x','http://user:pass@localhost']) {
    assert.throws(()=>reporterConnection(addr,key),/local workbench/);
  }
  await assert.rejects(loadProfile('../other'),/alphanumeric/);
});
