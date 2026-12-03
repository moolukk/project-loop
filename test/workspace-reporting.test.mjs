import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { installIdeIntegration } from '../bridge/ide-integration.mjs';
import { nativeReporter, saveProfile } from '../bridge/reporter-profile.mjs';

for (const provider of ['antigravity','codex']) {
  test(provider + ' project installation preserves other tools and only the original chat can read or publish', async t => {
    const root = await mkdtemp(join(tmpdir(),'loop-config-'));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const workspace = join(root,'repo'), directory = join(root,'profiles');
    const configDir = join(workspace,provider === 'codex' ? '.codex' : '.agents');
    const configPath = join(configDir,provider === 'codex' ? 'config.toml' : 'mcp_config.json');
    await mkdir(configDir,{recursive:true});
    const previousRules = '# Original rules\r\nKeep existing terminology.';
    if (provider === 'codex') await writeFile(join(workspace,'AGENTS.md'),previousRules);
    const previous = provider === 'codex' ? 'model = "example"\n[mcp_servers.local]\ncommand = "test"\n' : '{"mcpServers":{"local":{"command":"test"}}}';
    await writeFile(configPath,previous);
    const name='reviewer', sessionId=randomUUID(), foreignId=randomUUID(), key=randomUUID();
    const calls=[];
    const hub=createServer((req,res)=>{
      calls.push(req.url);
      res.end(JSON.stringify(req.url.endsWith('context')
        ? {project:{id:'r',name:'Example'},agent:{id:'a',name:'Reviewer',sessionId,provider},tasks:[],teammates:[],taskId:null}
        : {messageId:'published'}));
    });
    hub.listen(0,'127.0.0.1'); await once(hub,'listening'); t.after(()=>new Promise(resolve=>hub.close(resolve)));
    await saveProfile(name,'http://127.0.0.1:'+hub.address().port,key,directory);
    const options = {name,workspace,directory};
    const installed = await installIdeIntegration(options);
    assert.equal(installed.path,await realpath(configPath));
    assert.ok(installed.changed);
    assert.equal((await installIdeIntegration(options)).changed,false);
    const rulesPath = provider === 'codex' ? join(workspace,'AGENTS.md') : join(configDir,'rules',installed.serverName+'.md');
    let rule = await readFile(rulesPath,'utf8');
    assert.ok(rule.includes('Without an assigned task, use progress') && rule.includes(installed.serverName));
    if (provider === 'codex') {
      assert.ok(rule.startsWith(previousRules));
      rule += '\nKeep this later rule.';
      await writeFile(rulesPath,rule);
    }
    const config=await readFile(configPath,'utf8');
    assert.ok(config.includes('--require-session-meta') && config.includes('local') && !config.includes(key) && !config.includes(sessionId));
    await assert.rejects(installIdeIntegration({...options,workspace:homedir()}),/project directory/);

    const relay = nativeReporter(name,directory);
    const client = new Client({name:'native-session-test',version:'1'});
    await client.connect(new StdioClientTransport({command:relay.command,args:[...relay.args,'--require-session-meta']}));
    t.after(()=>client.close());
    const expected = provider === 'codex' ? 'threadId' : 'antigravity.google/conversation_id';
    const start = calls.length;
    for (const meta of [{},{[expected]:foreignId},{sessionId,'antigravity.google/root_conversation_id':sessionId}]) {
      for (const tool of ['project_context','report_progress']) {
        const result=await client.callTool({name:tool,_meta:meta,arguments:{kind:'progress',text:'hello',threadId:sessionId}});
        assert.ok(result.isError);
      }
    }
    assert.equal(calls.length,start);
    for (const tool of ['project_context','report_progress']) {
      const result=await client.callTool({name:tool,_meta:{[expected]:sessionId},arguments:tool==='project_context'?{}:{kind:'progress',text:'hello'}});
      assert.ok(!result.isError);
    }
    assert.equal(calls.length,start+2);

    await writeFile(configPath,config.replace('--require-session-meta','--changed-by-owner'));
    await assert.rejects(installIdeIntegration({...options,remove:true}),/customized/);
    await writeFile(configPath,config);
    assert.ok((await installIdeIntegration({...options,remove:true})).changed);
    if (provider === 'codex') assert.equal(await readFile(rulesPath,'utf8'),previousRules+'\nKeep this later rule.');
    else await assert.rejects(readFile(rulesPath), {code:'ENOENT'});
    const after = await readFile(configPath,'utf8');
    if (provider === 'codex') assert.equal(after,previous);
    else assert.deepEqual(JSON.parse(after),JSON.parse(previous));
    assert.equal((await installIdeIntegration({...options,remove:true})).changed,false);
    await rm(configPath); await symlink(join(root,'unrelated-file'),configPath);
    await assert.rejects(installIdeIntegration(options),/regular workspace/);
  });
}
