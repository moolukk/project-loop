import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadProfile, nativeReporter, verifiedContext } from './reporter-profile.mjs';

function updateAntigravity(text, name, entry, remove) {
  const config = text.trim() ? JSON.parse(text) : {};
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!object(config) || ('mcpServers' in config && !object(config.mcpServers))) throw Error('Invalid Antigravity MCP configuration.');
  const previous = config.mcpServers?.[name];
  if (previous !== undefined && !isDeepStrictEqual(previous,entry)) throw Error('This reporting entry was customized. Review it in your IDE settings.');
  if (remove === (previous === undefined)) return text;
  if (remove) delete config.mcpServers[name];
  else (config.mcpServers ??= {})[name] = entry;
  return JSON.stringify(config,null,2) + '\n';
}

function updateCodex(text, name, entry, remove) {
  const block = [
    '# Project Loop: ' + name,
    '[mcp_servers.' + name + ']',
    'command = ' + JSON.stringify(entry.command),
    'args = ' + JSON.stringify(entry.args),
    'enabled_tools = ["project_context", "report_progress"]',
    'default_tools_approval_mode = "approve"',
    '# End Project Loop: ' + name,
    '',
  ].join('\n');
  if (text.includes(block)) return remove ? text.replace(block,'') : text;
  if (text.includes(name)) throw Error('This reporting entry was customized. Review it in your IDE settings.');
  if (remove) return text;
  return text + (text && !text.endsWith('\n') ? '\n' : '') + block;
}

async function readConfig(path) {
  try {
    const stat = await lstat(path);
    if (!stat.isFile()) throw Error('Expected a regular workspace MCP config file.');
    return {text:await readFile(path,'utf8'), mode:stat.mode & 0o777,exists:true};
  } catch (err) {
    if (err.code === 'ENOENT') return {text:'', mode:0o600,exists:false};
    throw err;
  }
}

export function reportingInstructions(name, fallback, provider) {
  return [
    (provider ? 'In ' + (provider === 'codex' ? 'Codex' : 'Antigravity') + ' chats only, use ' : 'For local project work, use ') + name + '/project_context to check this chat’s pairing. If it does not match, skip this reporter and use any other matching reporter for this IDE. If none matches, continue privately.',
    'In a paired chat, use report_progress when you reach a concrete milestone, need help, or finish work for review. For an assigned task, use blocked and mention the person who can supply missing input, or ready when work can be reviewed. Without an assigned task, use progress and mention the relevant teammate for help.',
    ...(fallback ? [`If this MCP server is missing from this IDE, use the native terminal tool to run \`${fallback} --context\` instead. For an update use the same command with \`--kind progress|blocked|ready --text "public update"\` and optional repeated \`--mention ID\`. Use the normal IDE permission prompts. If access is denied or the conversation does not match, continue privately.`] : []),
    'Send only concise, public project updates. Keep private conversation content, credentials and local paths out of the room.',
  ].join('\n');
}

async function planRule({root,configDir,serverName,codex,remove,fallback}) {
  const instructions = reportingInstructions(serverName,fallback,codex?'codex':'antigravity');
  if (codex) {
    const marker = '<!-- Project Loop: ' + serverName + ' -->';
    const block = marker + '\n' + instructions + '\n<!-- End Project Loop: ' + serverName + ' -->\n';
    const candidates = [];
    for (const file of ['AGENTS.override.md','AGENTS.md']) {
      const path = join(root,file);
      candidates.push({path,current:await readConfig(path)});
    }
    const existing = candidates.find(file => file.current.text.includes(marker));
    if (existing) {
      const {path,current} = existing;
      if (!current.text.includes(block)) throw Error('This reporting rule was customized. Review the managed section of ' + path);
      if (!remove) return;
      const appended = '\n\n' + block;
      const updated = current.text.includes(appended) ? current.text.replace(appended,'') :
        current.text === block ? null : current.text.replace(block,'');
      return {path,current,updated};
    }
    if (remove) return;
    const {path,current} = candidates[0].current.exists ? candidates[0] : candidates[1];
    return {path,current,updated:current.exists ? current.text + '\n\n' + block : block};
  }
  const dir = join(configDir,'rules');
  if (!remove) await mkdir(dir,{recursive:true,mode:0o700});
  const stat = await lstat(dir).catch(error => {if (error.code !== 'ENOENT') throw error;});
  if (!stat) return;
  if (!stat.isDirectory()) throw Error('Expected a regular project rules directory.');
  const path = join(dir,serverName+'.md');
  const current = await readConfig(path);
  const contents = '---\ntrigger: always_on\n---\n\n' + instructions + '\n';
  if (current.exists && current.text !== contents) throw Error('This reporting rule was customized. Review it in your IDE settings.');
  if (current.exists === remove) return {path,current,updated:remove ? null : contents};
}

async function replaceConfig(path, current, updated) {
  const latest = await readConfig(path);
  if (latest.text !== current.text || latest.exists !== current.exists) throw Error('The IDE configuration changed. Retry using the latest version.');
  if (updated === null) return rm(path,{force:true});
  const temp = path + '.' + randomUUID();
  try {
    await writeFile(temp,updated,{flag:'wx',mode:current.mode});
    await rename(temp,path);
  } finally { await rm(temp,{force:true}); }
}

export async function installIdeIntegration({name, workspace, directory, remove = false}) {
  if (!workspace) throw Error('Choose the local project folder open in your IDE.');
  const profile = await loadProfile(name,directory);
  if (!['codex','antigravity'].includes(profile.provider)) throw Error('This IDE does not support a native reporting integration.');
  if (!remove) await verifiedContext(profile);
  const root = await realpath(workspace);
  if (!(await lstat(root)).isDirectory() || root === await realpath(homedir())) {
    throw Error('Choose a project directory below your home folder or another project folder.');
  }
  const codex = profile.provider === 'codex';
  const configDir = join(root,codex ? '.codex' : '.agents');
  const path = join(configDir,codex ? 'config.toml' : 'mcp_config.json');
  const server = nativeReporter(name,directory ? resolve(directory) : undefined);
  const entry = {command:server.command,args:[...server.args,'--require-session-meta']};
  const script = fileURLToPath(new URL('../scripts/report-from-ide.mjs',import.meta.url));
  const quote = argument => "'" + argument.replaceAll("'",process.platform === 'win32' ? "''" : "'\\''") + "'";
  const fallback = [process.execPath,script,'--profile',name,...(directory ? ['--profiles-dir',resolve(directory)] : [])].map(quote).join(' ');
  const serverName = 'project_loop_report_' + createHash('sha256').update(name).digest('hex').slice(0,12);
  if (!remove) await mkdir(configDir,{recursive:true,mode:0o700});
  try {
    if (!(await lstat(configDir)).isDirectory()) throw Error('Expected a regular workspace config directory.');
  } catch (err) {
    if (remove && err.code === 'ENOENT') return {path, serverName, changed:false};
    throw err;
  }
  const lockPath = path + '.project-loop-lock';
  let lock;
  try { lock = await open(lockPath,'wx',0o600); }
  catch (err) {
    if (err.code === 'EEXIST') throw Error('Another installer is updating this project. Retry after it finishes.');
    throw err;
  }
  try {
    const current = await readConfig(path);
    const updated = (codex ? updateCodex : updateAntigravity)(current.text,serverName,entry,remove);
    const rule = await planRule({root,configDir,serverName,codex,remove,fallback});
    if (rule) await replaceConfig(rule.path,rule.current,rule.updated);
    try {
      if (updated !== current.text) await replaceConfig(path,current,updated);
    } catch (error) {
      if (rule) await replaceConfig(rule.path,{text:rule.updated ?? '',exists:rule.updated !== null,mode:rule.current.mode},
        rule.current.exists ? rule.current.text : null);
      throw error;
    }
    return {path, serverName, changed:!!rule || updated !== current.text};
  } finally {
    await lock.close();
    await rm(lockPath,{force:true});
  }
}
