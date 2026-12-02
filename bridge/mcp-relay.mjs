import { createInterface } from 'node:readline';
import { managedMcpServer } from './managed-mcp.mjs';

const { env } = managedMcpServer({ origin: process.env.PL_MCP_ORIGIN, runId: process.env.PL_MCP_RUN,
  lease: process.env.PL_MCP_LEASE, tools: ['relay'] });
const supportedVersions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const capabilities = { tools: {} };
const serverInfo = { name: 'project_loop', version: '1.0.0' };
let initialized = false;

async function invoke(action, payload) {
  const res = await fetch(new URL('/worker/mcp/' + action, env.PL_MCP_ORIGIN), {
    method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(25000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.PL_MCP_LEASE },
    body: JSON.stringify({ runId: env.PL_MCP_RUN, ...payload }),
  });
  if (!res.ok) throw Error('Project tool request failed (' + res.status + '). Check the local workbench.');
  return res.json();
}

function send(id, response) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...response }) + '\n');
}

async function handle(line) {
  let request;
  try { request = JSON.parse(line); } catch { return send(null, {error: {code: -32700, message: 'Invalid JSON'}}); }
  if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    return send(null, {error: {code: -32600, message: 'Invalid JSON-RPC request'}});
  }
  const {id, method, params = {}} = request;
  if (id === undefined) return;
  try {
    let result;
    switch (method) {
      case 'server/discover':
        result = {supportedVersions, capabilities, resultType: 'complete', _meta: {'io.modelcontextprotocol/serverInfo': serverInfo}};
        break;
      case 'initialize':
        if (typeof params?.protocolVersion !== 'string') return send(id, {error: {code: -32602, message: 'Missing protocol version'}});
        initialized = true;
        result = {protocolVersion: supportedVersions.includes(params.protocolVersion) ? params.protocolVersion : supportedVersions[0],
          capabilities, serverInfo};
        break;
      case 'ping':
        result = {};
        break;
      case 'tools/list':
      case 'tools/call':
        if (!initialized) return send(id, {error: {code: -32002, message: 'Initialize the relay first'}});
        if (method === 'tools/list') result = await invoke('list', {});
        else {
          if (typeof params?.name !== 'string') return send(id, {error: {code: -32602, message: 'Missing tool name'}});
          result = await invoke('call', {name: params.name, arguments: params.arguments ?? {}});
        }
        break;
      default:
        return send(id, {error: {code: -32601, message: 'Method not found'}});
    }
    send(id, {result});
  } catch (error) {
    send(id, {error: {code: -32603, message: error.message}});
  }
}

createInterface({input: process.stdin}).on('line', line => { void handle(line); });
