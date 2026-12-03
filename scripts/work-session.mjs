import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { CodexRuntime } from '../bridge/codex.mjs';
import { reportingInstructions } from '../bridge/ide-integration.mjs';
import { localDesktopTurn } from '../bridge/antigravity.mjs';
import { loadProfile, nativeReporter, verifiedContext } from '../bridge/reporter-profile.mjs';

async function codexTurn(sessionId, server, prompt) {
  const native = new CodexRuntime(process.cwd());
  try { await native.initialize(); await native.verifyThread(sessionId); }
  finally { native.close(); }
  const config = {command:server.command,args:server.args,enabled:true,required:true,enabled_tools:server.tools};
  const overrides = Object.entries(config).flatMap(([key,value])=>['-c',`mcp_servers.${server.name}.${key}=${JSON.stringify(value)}`]);
  const child = spawn('codex',[...overrides,'exec','resume','--skip-git-repo-check',sessionId,'-'],{stdio:['pipe','inherit','inherit']});
  const finished = once(child, 'exit');
  child.stdin.on('error', () => {});
  child.stdin.end(prompt);
  const [code] = await finished;
  if (code !== 0) throw Error('Codex local turn failed.');
}

const {values} = parseArgs({options:{profile:{type:'string'},'profiles-dir':{type:'string'},once:{type:'boolean'}}});
let terminal;
try {
  const profile = await loadProfile(values.profile, values['profiles-dir']);
  const server = nativeReporter(values.profile,values['profiles-dir']);
  const ctx = await verifiedContext(profile);
  if (!values.once && !process.stdin.isTTY) throw Error('Open this chat in an IDE terminal or use --once with a prompt on stdin.');
  if (!values.once) {
    terminal = createInterface({input:process.stdin, output:process.stdout});
    console.log(`${ctx.agent.name} · ${ctx.project.name}\nContinue your original local conversation here. Type /exit to close.`);
  }
  do {
    let prompt;
    if (terminal) { prompt = (await terminal.question('You › ')).trim(); if (prompt === '/exit') break; }
    else { const parts=[]; for await (const chunk of process.stdin) parts.push(chunk); prompt=Buffer.concat(parts).toString('utf8').trim(); }
    if (!prompt) continue;
    const request = `${reportingInstructions(server.name)}\n\nLocal request:\n${prompt}`;
    if (profile.provider === 'codex') await codexTurn(profile.sessionId,server,request);
    else {
      const localWork = terminal ? {onText:text=>process.stdout.write(text), approve:async (name,call) => {
        const detail = JSON.stringify(call.rawInput ?? call.title ?? name).slice(0,1200).replaceAll(/[\x00-\x1f\x7f]/g,' ');
        return (await terminal.question(`\nAllow ${name} ${detail} once? [y/N] `)).trim().toLowerCase()==='y';
      }} : undefined;
      const answer = await localDesktopTurn(process.cwd(),profile.sessionId,server,request,localWork);
      console.log(terminal?'':answer);
    }
  } while (!values.once);
} catch (error) { console.error(error.message); process.exitCode=1; } finally { terminal?.close(); }
