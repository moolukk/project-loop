import { openConnector } from './connector-client.mjs';

const {post, serve} = await openConnector();

async function reply(job) {
  if (job.threadId !== 'echo-inbox') throw Error('Unknown local session.');
  if (!/^\/(tools|call)(\s|$)/.test(job.prompt)) return 'Echo · ' + job.prompt;
  const { tools } = await post('mcp/list', { runId: job.runId }, job.lease);
  if (job.prompt.trim() === '/tools') return tools.map(tool => tool.name).join('\n') || 'No assigned tools.';
  const call = /^\/call\s+(\S+)(?:\s+([\s\S]+))?$/.exec(job.prompt.trim());
  if (!call || !tools.some(tool => tool.name === call[1])) return 'Use /tools to see the available tool names.';
  const args = JSON.parse(call[2] || '{}');
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('Arguments must be a JSON object.');
  const result = await post('mcp/call', { runId: job.runId, name: call[1], arguments: args }, job.lease);
  return (result.content ?? []).filter(item => item.type === 'text').map(item => item.text).join('\n') || 'No text returned.';
}

const catalog = { provider: 'custom-echo', capabilities: { attachExisting: true, managedMcp: true },
  candidates: [{id: 'echo-inbox', title: 'Echo inbox', updatedAt: new Date().toISOString()}] };
await serve(catalog, async job => ({result: {summary: (await reply(job)).slice(0, 3000)}}));
