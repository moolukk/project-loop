import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsonRequest } from '../examples/connector-client.mjs';

export const reportTools = ['project_context', 'report_progress'];
const relayPath = fileURLToPath(new URL('./ide-reporter.mjs', import.meta.url));
const privateDir = () => join(homedir(), '.project-loop', 'reporters');
const sessionPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function profilePath(name, directory) {
  if (!/^[a-z0-9][a-z0-9_-]{0,95}$/i.test(name ?? '')) throw Error('Use an alphanumeric profile name.');
  return join(directory, name + '.json');
}

export function reporterConnection(origin, token) {
  const url = new URL(origin);
  if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.href !== url.origin + '/') throw Error('Use the origin of your local workbench.');
  if (!/^[\w-]{20,160}$/.test(token)) throw Error('Invalid reporting key.');
  return (action, body) => jsonRequest(new URL('/worker/report/' + action, url), body, {token});
}

export async function saveProfile(name, origin, token, directory = privateDir()) {
  const file = profilePath(name, directory);
  const ctx = await reporterConnection(origin, token)('context', {});
  if (!['codex', 'antigravity'].includes(ctx.agent?.provider) || !sessionPattern.test(ctx.agent?.sessionId)) {
    throw Error('Bind this agent to an existing Codex or Antigravity session first.');
  }
  await mkdir(directory, {recursive:true, mode:0o700});
  if (process.platform !== 'win32') await chmod(directory, 0o700);
  const pending = file + '.' + randomUUID();
  try {
    await writeFile(pending, JSON.stringify({origin:new URL(origin).origin, token, agentId:ctx.agent.id, provider:ctx.agent.provider,
      sessionId:ctx.agent.sessionId}), {flag:'wx', mode:0o600});
    await rename(pending, file);
  } finally { await rm(pending, {force:true}); }
  return {provider:ctx.agent.provider, project:ctx.project.name};
}

export async function loadProfile(name, directory = privateDir()) {
  const file = profilePath(name, directory);
  const stat = await lstat(file);
  const unsafeMode = process.platform !== 'win32' && ((stat.mode & 0o077) || stat.uid !== process.getuid());
  if (!stat.isFile() || unsafeMode) throw Error('Reporting profile must be a private, owner-only file.');
  const data = JSON.parse(await readFile(file, 'utf8'));
  const post = reporterConnection(data.origin, data.token);
  return {post, sessionId:data.sessionId, provider:data.provider, agentId:data.agentId};
}

export async function verifiedContext(profile) {
  const ctx = await profile.post('context', {});
  if (ctx.agent?.id !== profile.agentId || ctx.agent?.sessionId !== profile.sessionId || ctx.agent?.provider !== profile.provider) {
    throw Error('This reporting grant no longer matches the selected native session. Reconnect in the workbench.');
  }
  return ctx;
}

export function nativeReporter(name, directory) {
  return {name:'project_loop_report', command:process.execPath, args:[relayPath, '--profile', name, ...(directory ? ['--profiles-dir',directory] : [])],
    tools:reportTools, env:{}};
}
