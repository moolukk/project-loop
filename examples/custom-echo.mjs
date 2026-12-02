import { setTimeout as delay } from 'node:timers/promises';

const origin = new URL(process.env.LOOP_ORIGIN || 'http://127.0.0.1:4738');
if (!['http:', 'https:'].includes(origin.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) ||
  origin.username || origin.password || origin.href !== origin.origin + '/') throw Error('Use the local workbench URL.');
let token = process.env.LOOP_BRIDGE_TOKEN;
if (!token) {
  if (process.stdin.isTTY) throw Error('Pipe the copied pairing token to stdin.');
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 256) throw Error('Invalid pairing token.');
  }
  token = input.trim();
}
if (!/^[\w-]{20,100}$/.test(token)) throw Error('Invalid pairing token.');

async function post(action, body, key = token) {
  const response = await fetch(new URL('/worker/' + action, origin), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw Error(action + ' failed (HTTP ' + response.status + ')');
  return response.json();
}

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
await post('heartbeat', catalog);
const timer = setInterval(() => post('heartbeat', {}).catch(() => {}), 5000);
try {
  for (;;) {
    const job = await post('claim', {});
    if (!job.runId) { await delay(700); continue; }
    const receipt = { runId: job.runId, lease: job.lease };
    let output;
    try { output = { summary: (await reply(job)).slice(0, 3000) }; }
    catch (error) { output = { error: String(error.message).slice(0, 400) }; }
    await post('finish', { ...receipt, ...output });
  }
} finally { clearInterval(timer); }
