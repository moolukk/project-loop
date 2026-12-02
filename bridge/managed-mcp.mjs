import { fileURLToPath } from 'node:url';

export function managedMcpServer(grant) {
  const origin = new URL(grant.origin);
  if (!['http:', 'https:'].includes(origin.protocol) || !['127.0.0.1','[::1]','localhost'].includes(origin.hostname)
    || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw Error('Managed tools require your local Project Loop workbench.');
  }
  if (![grant.runId, grant.lease].every(value => typeof value === 'string' && /^[\w-]{1,160}$/.test(value))
    || !Array.isArray(grant.tools) || !grant.tools.length || !grant.tools.every(name => typeof name === 'string' && /^[\w-]{1,64}$/.test(name))) {
    throw Error('Invalid project tool grant.');
  }
  return { name: 'project_loop', command: process.execPath,
    args: [fileURLToPath(new URL('./mcp-relay.mjs', import.meta.url))],
    env: { PL_MCP_ORIGIN: origin.origin, PL_MCP_RUN: grant.runId, PL_MCP_LEASE: grant.lease },
    tools: [...new Set(grant.tools)] };
}
