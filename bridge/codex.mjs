import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { realpathSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { managedMcpServer } from './managed-mcp.mjs';

const sourceKinds = ['cli', 'vscode', 'exec', 'appServer'];
const args = [
  'app-server', '--listen', 'stdio://', '-c', 'web_search="disabled"',
  '--disable', 'plugins', '--disable', 'remote_plugin', '--disable', 'shell_tool',
  '--disable', 'unified_exec', '--disable', 'multi_agent_v2', '--disable', 'skill_search',
  '--disable', 'skill_mcp_dependency_install', '--disable', 'hooks', '--disable', 'apps',
];

const outputSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    summary: { type: 'string' }, title: { type: 'string' }, content: { type: 'string' },
    handoff: { anyOf: [{ type: 'null' }, {
      type: 'object', additionalProperties: false,
      properties: { targetId: { type: 'string' }, prompt: { type: 'string' } },
      required: ['targetId', 'prompt'],
    }] },
  },
  required: ['summary', 'title', 'content', 'handoff'],
};

function workspaceMatches(path, workspace) {
  try { return realpathSync(path) === workspace; } catch { return false; }
}

export class CodexRuntime extends EventEmitter {
  static async connect(workspace, grant) {
    const probe = new CodexRuntime(workspace);
    let external;
    try {
      await probe.initialize();
      const configured = await probe.configuredServers();
      if (grant && Object.hasOwn(configured, 'project_loop')) {
        throw new Error('Codex already has an MCP server named project_loop. Rename it before using project tools.');
      }
      external = Object.keys(configured).filter(name => configured[name].enabled !== false);
    } finally {
      probe.close();
    }
    const runtime = new CodexRuntime(workspace, external, grant);
    try {
      await runtime.initialize();
      const configured = await runtime.configuredServers();
      const enabled = Object.keys(configured).filter(name => configured[name].enabled !== false);
      if (enabled.some(name => name !== runtime.relayName)) throw new Error('无法停用 Codex 的外部 MCP 服务');
      if (grant && !enabled.includes(runtime.relayName)) throw new Error('Codex could not enable project tools.');
      return runtime;
    } catch (error) {
      runtime.close();
      throw error;
    }
  }

  constructor(workspace, disabledServers = [], grant) {
    super();
    this.workspace = realpathSync(workspace);
    this.pending = new Map();
    this.sequence = 0;
    const env = { ...process.env };
    for (const name of Object.keys(env)) {
      if (/^(LOOP_|PL_MCP_|GH_TOKEN$|GITHUB_)/.test(name)) delete env[name];
    }
    if (disabledServers.some(name => !/^[\w-]+$/.test(name))) throw new Error('Codex 包含无法停用的 MCP 服务名称');
    const overrides = disabledServers.flatMap(name => ['-c', `mcp_servers.${name}.enabled=false`]);
    const relay = grant ? managedMcpServer(grant) : null;
    this.relayName = relay?.name;
    if (relay) {
      Object.assign(env, relay.env);
      const config = {
        command: relay.command, args: relay.args, env_vars: Object.keys(relay.env),
        enabled_tools: relay.tools, enabled: true, required: true,
      };
      for (const [key, value] of Object.entries(config)) {
        overrides.push('-c', `mcp_servers.${relay.name}.${key}=${JSON.stringify(value)}`);
      }
    }
    this.child = spawn('codex', [...args, ...overrides], { cwd: this.workspace, env, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child.on('error', error => this.stopped(error));
    this.child.on('exit', (code, signal) => this.stopped(new Error(`Codex 连接关闭 (${signal || code})`)));
    this.child.stdin.on('error', error => this.stopped(error));
    createInterface({ input: this.child.stdout }).on('line', line => this.receive(line));
  }

  receive(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method && message.id !== undefined) {
      this.write({ id: message.id, error: { code: -32601, message: 'Project Loop does not grant tool approvals' } });
    } else if (message.id !== undefined) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    } else if (message.method) {
      this.emit('notification', message);
    }
  }

  stopped(error) {
    if (this.failure) return;
    this.failure = error;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
    this.emit('stopped', error);
  }

  write(message) {
    if (!this.failure) this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  request(method, params, timeout = 20_000) {
    if (this.failure) return Promise.reject(this.failure);
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex 请求超时 (${method})`));
      }, timeout);
      this.pending.set(id, {
        resolve(data) { clearTimeout(timer); resolve(data); },
        reject(error) { clearTimeout(timer); reject(error); },
      });
      this.write({ id, method, params });
    });
  }

  async initialize() {
    await this.request('initialize', {
      clientInfo: { name: 'project_loop', title: 'Project Loop', version: '0.1.0' },
      capabilities: { experimentalApi: false },
    });
    this.write({ method: 'initialized' });
  }

  async configuredServers() {
    const { config } = await this.request('config/read', { cwd: this.workspace });
    return config.mcp_servers || {};
  }

  async list() {
    const { data } = await this.request('thread/list', {
      cwd: this.workspace, limit: 50, sourceKinds, sortKey: 'updated_at',
    });
    return data.filter(thread => workspaceMatches(thread.cwd, this.workspace) && thread.status?.type !== 'active')
      .map(thread => ({
        id: thread.id,
        title: (thread.name || `Codex 会话 ${thread.id.slice(-8)}`).slice(0, 120),
        updatedAt: new Date(thread.updatedAt * 1000).toISOString(),
      }));
  }

  async verifyThread(threadId) {
    const {thread} = await this.request('thread/read', {threadId, includeTurns:false});
    if (!workspaceMatches(thread.cwd, this.workspace) || thread.status?.type === 'active') {
      throw new Error('会话不属于配对目录，或正在运行');
    }
  }

  async open(threadId) {
    const policy = { cwd: this.workspace, approvalPolicy: 'never', sandbox: 'read-only' };
    let response;
    if (threadId) {
      await this.verifyThread(threadId);
      response = await this.request('thread/resume', { ...policy, threadId, excludeTurns: true });
    } else {
      response = await this.request('thread/start', policy);
    }
    if ((threadId && response.thread.id !== threadId) || !workspaceMatches(response.thread.cwd, this.workspace) || response.approvalPolicy !== 'never' ||
      response.sandbox?.type !== 'readOnly' || response.sandbox.networkAccess) {
      throw new Error('Codex 会话未使用指定目录和只读权限');
    }
    return response.thread.id;
  }

  async turn(threadId, prompt) {
    const turns = new Map();
    let resolveCompleted, rejectCompleted, turnId;
    const completed = new Promise((resolve, reject) => { resolveCompleted = resolve; rejectCompleted = reject; });
    // The subprocess can close before turn/start replies.
    completed.catch(() => {});
    const accept = ({ method, params }) => {
      if (params?.threadId !== threadId) return;
      const key = method === 'turn/completed' ? params.turn.id : params.turnId;
      if (!key) return;
      const turn = turns.get(key) || { answer: '', status: null };
      turns.set(key, turn);
      if (method === 'item/completed' && params.item?.type === 'agentMessage') turn.answer = params.item.text;
      if (method === 'turn/completed') {
        turn.status = params.turn.status;
        const last = params.turn.items?.findLast(item => item.type === 'agentMessage');
        if (last) turn.answer = last.text;
      }
      if (key === turnId && turn.status) resolveCompleted(turn);
    };
    const timer = setTimeout(() => rejectCompleted(new Error('Codex 运行超时')), 240_000);
    this.on('notification', accept);
    this.on('stopped', rejectCompleted);
    try {
      const { turn } = await this.request('turn/start', {
        threadId, input: [{ type: 'text', text: prompt, text_elements: [] }], approvalPolicy: 'never',
        sandboxPolicy: { type: 'readOnly', networkAccess: false }, outputSchema,
      }, 35_000);
      turnId = turn.id;
      if (turns.get(turnId)?.status) resolveCompleted(turns.get(turnId));
      const result = await completed;
      if (result.status !== 'completed' || !result.answer) throw new Error(`Codex 未返回完成结果 (${result.status})`);
      const output = JSON.parse(result.answer);
      if (!output || typeof output.summary !== 'string' || !output.summary.trim()) throw new Error('Codex 未返回有效摘要');
      return {
        summary: output.summary.trim().slice(0, 3000),
        content: String(output.content || '').slice(0, 20_000),
        title: String(output.title || 'Agent 交付物').trim().slice(0, 100) || 'Agent 交付物',
        handoff: output.handoff?.targetId && output.handoff?.prompt?.trim() ? {
          targetId: String(output.handoff.targetId).slice(0, 100),
          prompt: output.handoff.prompt.slice(0, 3000),
        } : null,
      };
    } catch (error) {
      if (turnId) await this.request('turn/interrupt', { threadId, turnId }, 4000).catch(() => {});
      throw error;
    } finally {
      clearTimeout(timer);
      this.off('notification', accept);
      this.off('stopped', rejectCompleted);
    }
  }

  close() {
    this.child.kill();
  }
}
