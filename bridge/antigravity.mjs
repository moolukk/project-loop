import { spawnSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { managedMcpServer } from './managed-mcp.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const deniedActions = ['read_file(*)', 'write_file(*)', 'command(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)'];

function workspaces(value) {
  if (!value) return [];
  try {
    const urls = JSON.parse(value);
    if (!Array.isArray(urls)) return null;
    return urls.map(uri => realpathSync(fileURLToPath(uri)));
  } catch { return null; }
}

export function ideSessions(database, workspace, pinnedId) {
  if (pinnedId && !uuid.test(pinnedId)) throw Error('Antigravity 会话 ID 格式无效');
  if (!existsSync(database)) throw Error('找不到桌面会话索引，请先在 Antigravity 桌面应用中完成一轮对话');
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    // ACP may report its own cwd for an IDE conversation with no linked folder.
    const rows = db.prepare(`SELECT conversation_id, title, workspace_uris, last_modified_time
      FROM conversation_summaries WHERE app_data_dir = 'antigravity' AND not_fully_idle = 0
      AND coalesce(status, '') IN ('', 'CASCADE_RUN_STATUS_IDLE')
      AND (? IS NULL OR conversation_id = ?) ORDER BY last_modified_time DESC`).all(pinnedId || null, pinnedId || null);
    return rows.filter(row => {
      const folders = workspaces(row.workspace_uris);
      return uuid.test(row.conversation_id) && Number.isFinite(Date.parse(row.last_modified_time)) && folders && (folders.includes(workspace) ||
        (!folders.length && row.conversation_id === pinnedId));
    }).slice(0, 60).map(row => ({ id: row.conversation_id,
      title: (row.title || 'Antigravity ' + row.conversation_id.slice(-8)).slice(0, 120),
      updatedAt: new Date(row.last_modified_time).toISOString(),
    }));
  } finally { db.close(); }
}

function claimSession(id) {
  if (!uuid.test(id)) throw Error('Antigravity 会话 ID 格式无效');
  const dir = join(homedir(), '.local', 'state', 'project-loop', 'antigravity-locks');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(join(dir, id + '.sqlite'));
  try { lock.exec('BEGIN EXCLUSIVE'); } catch (error) {
    lock.close();
    if (error.errcode === 5) throw Error('另一连接器正在使用这条 Antigravity 会话');
    throw error;
  }
  return lock;
}

export class DesktopSession {
  constructor(workspace, server, localWork) {
    this.localWork = localWork;
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (/^(LOOP_|PL_MCP_|GH_TOKEN$|GITHUB_)/.test(key)) delete env[key];
    const tools = server?.tools ?? [];
    this.allowedTools = new Set(tools.map(tool => 'mcp_' + server.name + '_' + tool));
    this.toolCalls = new Map();
    this.localCalls = new Map();
    const permissions = tools.length ? { deny: deniedActions, allow: tools.map(tool => 'mcp(' + server.name + '/' + tool + ')') }
      : { deny: [...deniedActions, 'mcp(*)'] };
    const policy = { toolPermission: 'strict', allowNonWorkspaceAccess: false, permissions: localWork
      ? {allow: tools.map(tool => 'mcp(' + server.name + '/' + tool + ')')} : permissions };
    this.pending = new Map();
    this.sequence = 0;
    this.text = '';
    this.child = spawn('agy', ['--settings', JSON.stringify(policy), 'acp', '--app-data-dir', 'antigravity',
      '--include-default-customizations=' + Boolean(localWork?.projectCustomizations), '--disable-telemetry', '--sandbox'], { cwd: workspace, env, stdio: ['pipe','pipe','ignore'] });
    this.child.on('error', error => this.close(error));
    this.child.on('exit', () => this.close(Error('Antigravity 连接已关闭')));
    this.child.stdin.on('error', error => this.close(error));
    createInterface({ input: this.child.stdout }).on('line', line => {
      try { this.receive(JSON.parse(line)); } catch (error) { this.close(error); }
    });
  }
  send(message) { if (!this.closed) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n'); }
  receive(message) {
    if (message.method && message.id != null) {
      if (message.method === 'session/request_permission') {
        const { sessionId, toolCall, options } = message.params ?? {};
        const approved = this.turnId && sessionId === this.turnId && this.allowedTools.has(toolCall?.name)
          && this.toolCalls.get(toolCall.toolCallId) === toolCall.name
          && options?.find(option => option.kind === 'allow_once' && typeof option.optionId === 'string');
        if (!approved && this.localWork && this.turnId && sessionId === this.turnId && options?.some(o=>o.kind==='allow_once')) {
          const operation = this.toolCalls.get(toolCall?.toolCallId);
          if (operation && (!toolCall.name || operation === toolCall.name)) {
            const details = {...this.localCalls.get(toolCall.toolCallId), ...toolCall};
            void this.localWork.approve(operation, details).then(allowed => this.send({id: message.id,result:{outcome:allowed
              ? {outcome:'selected',optionId:options.find(o=>o.kind==='allow_once').optionId} : {outcome:'cancelled'}}}),
            () => this.send({id:message.id,result:{outcome:{outcome:'cancelled'}}}));
            return;
          }
        }
        this.send({ id: message.id, result: { outcome: approved
          ? { outcome: 'selected', optionId: approved.optionId } : { outcome: 'cancelled' } } });
      }
      else this.send({ id: message.id, error: { code: -32601, message: 'Unsupported client operation' } });
      return;
    }
    if (message.method === 'session/update' && this.turnId && message.params?.sessionId === this.turnId) {
      const update = message.params.update;
      if (update.sessionUpdate === 'tool_call') {
        if ((!this.localWork && !this.allowedTools.has(update.name)) || !update.toolCallId || this.toolCalls.has(update.toolCallId)) {
          this.close(Error('Antigravity 请求了此轮未授权的工具')); return;
        }
        this.toolCalls.set(update.toolCallId, update.name);
        if (this.localWork) {
          this.localCalls.set(update.toolCallId,update);
          this.localWork.onTool?.(update.name);
        }
      }
      if (update.sessionUpdate === 'tool_call_update') this.localWork?.onToolUpdate?.(update);
      if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
        this.localWork?.onText(update.content.text);
        this.text += update.content.text;
        if (this.text.length > 64000) this.close(Error('Antigravity 回复过长'));
      }
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(Error('Antigravity ' + pending.method + ' 失败：' + message.error.message));
    else pending.resolve(message.result);
  }
  request(method, params, ms = 30000) {
    if (this.closed) return Promise.reject(Error('Antigravity 连接已关闭'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.close(Error('Antigravity ' + method + ' 超时')), ms);
      this.pending.set(id, { resolve, reject, timer, method });
      this.send({ id, method, params });
    });
  }
  close(error = Error('本地连接已停止')) {
    if (this.closed) return;
    if (this.turnId) this.send({ method: 'session/cancel', params: { sessionId: this.turnId } });
    this.closed = true;
    this.child.kill();
    for (const op of this.pending.values()) { clearTimeout(op.timer); op.reject(error); }
    this.pending.clear();
  }
}

async function resumeDesktop(session, workspace, server, id) {
  const hello = await session.request('initialize', { protocolVersion: 1, clientCapabilities: {},
    clientInfo: { name: 'project-loop', version: '1' } });
  if (!hello.agentCapabilities?.sessionCapabilities?.resume) throw Error('当前 Antigravity 不支持原会话续聊');
  const mcpServers = server ? [{ name: server.name, command: server.command, args: server.args,
    env: Object.entries(server.env).map(([name, value]) => ({ name, value })) }] : [];
  const resumed = await session.request('session/resume', { cwd: workspace, sessionId: id, mcpServers });
  if (resumed.sessionId !== id) throw Error('Antigravity 没有恢复所选会话');
  session.turnId = id;
}

export async function localDesktopTurn(workspace, id, server, prompt, localWork) {
  const lock = claimSession(id);
  let session;
  try {
    const runtime = new AntigravityRuntime(workspace, id);
    await runtime.open(id);
    session = new DesktopSession(runtime.workspace, server, localWork);
    await resumeDesktop(session, runtime.workspace, server, id);
    const result = await session.request('session/prompt', {sessionId:id,prompt:[{type:'text',text:prompt}]}, 600000);
    if (result.stopReason !== 'end_turn') throw Error('Antigravity did not finish the local turn.');
    session.turnId = null;
    return session.text;
  } finally { session?.close(); lock.close(); }
}

export class AntigravityRuntime {
  static async connect(workspace, pinnedId, grant) {
    const runtime = new AntigravityRuntime(workspace, pinnedId, grant);
    const probe = spawnSync('agy', ['acp', '--help'], { encoding: 'utf8', timeout: 8000, stdio: ['ignore','pipe','pipe'] });
    if (probe.error || probe.status !== 0) throw Error('无法启动 agy acp，请检查本机 Antigravity CLI');
    const help = probe.stdout + probe.stderr;
    if (!help.includes('--app-data-dir') || !help.includes('--sandbox')) throw Error('请更新 Antigravity CLI 以使用桌面会话');
    runtime.list();
    return runtime;
  }
  constructor(workspace, pinnedId, grant) {
    this.workspace = realpathSync(workspace);
    this.pinnedId = pinnedId;
    this.server = grant ? managedMcpServer(grant) : null;
    this.database = join(homedir(), '.gemini', 'antigravity', 'conversation_summaries.db');
  }
  list() { return ideSessions(this.database, this.workspace, this.pinnedId); }
  async open(id) {
    if (!id || !this.list().some(s => s.id === id)) throw Error('桌面会话正在使用，或不属于此连接器');
    return id;
  }
  async turn(id, prompt, { room = false } = {}) {
    const lock = claimSession(id);
    try {
      await this.open(id);
      const server = this.server;
      const session = this.session = new DesktopSession(this.workspace, server);
      await resumeDesktop(session, this.workspace, server, id);
      const instruction = room ? 'Answer the group message in plain text, directly in the language of the requester.' :
        'Return a JSON object with string fields summary, content, title and optional handoff {targetId,prompt}.';
      const scope = server ? 'You may use the project_loop MCP tools assigned to this turn when relevant. Use no other tools.' :
        'Answer from conversation context only. Do not use tools.';
      const done = await session.request('session/prompt', { sessionId: id, prompt: [{ type: 'text',
        text: prompt + '\n' + instruction + ' ' + scope }] }, 230000);
      if (done.stopReason !== 'end_turn' || !session.text.trim()) throw Error('Antigravity 未返回完整答复');
      session.turnId = null;
      if (room) return { summary: session.text.trim().slice(0,3000), content: '', title: '', handoff: null };
      const result = JSON.parse(session.text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g, ''));
      if (typeof result.summary !== 'string' || !result.summary.trim()) throw Error('Antigravity 交付物缺少摘要');
      return { summary: result.summary.slice(0,3000), content: String(result.content || '').slice(0,20000),
        title: String(result.title || 'Agent 交付物').slice(0,100), handoff: result.handoff || null };
    } finally { this.session?.close(); this.session = null; lock.close(); }
  }
  close() { this.session?.close(); }
}
