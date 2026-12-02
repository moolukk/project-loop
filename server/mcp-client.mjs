import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export function validateEndpoint(input) {
  if (typeof input !== 'string' || input.length > 1024 || !/^https?:\/\/(?:127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(input)
    || /[?#\\\s]/.test(input)) throw Error('Use a literal loopback MCP endpoint.');
  const url = new URL(input);
  if (!['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) throw Error('Invalid loopback endpoint.');
  return url.href;
}

const sizeLimit = 2 * 1024 * 1024;
async function withClient(endpoint, action, timeoutMs = 10000) {
  const url = validateEndpoint(endpoint);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const client = new Client({name: 'project-loop', version: '1.0.0'});
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    fetch: async (input, options = {}) => {
      const target = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
      if (target !== url) throw Error('Unexpected MCP destination.');
      const res = await fetch(input, {...options, redirect: 'error', credentials: 'omit',
        signal: AbortSignal.any([controller.signal, ...(options.signal ? [options.signal] : [])])});
      if (!res.body) return res;
      let bytes = 0;
      const stream = res.body.pipeThrough(new TransformStream({
        transform(chunk, sink) {
          bytes += chunk.byteLength;
          if (bytes > sizeLimit) { controller.abort(); throw Error('MCP response too large.'); }
          sink.enqueue(chunk);
        },
      }));
      return new Response(stream, {headers: res.headers, status: res.status, statusText: res.statusText});
    },
  });
  try {
    await client.connect(transport);
    return await action(client);
  } finally {
    if (transport.sessionId && !controller.signal.aborted) await transport.terminateSession().catch(() => {});
    controller.abort();
    clearTimeout(timeout);
    await client.close();
  }
}

export async function catalog(client) {
  const tools = [];
  const names = new Set();
  let cursor;
  for (let page = 0; page < 12; page++) {
    const result = await client.listTools(cursor ? {cursor} : {});
    for (const tool of result.tools) {
      if (!/^[\w.:-]{1,128}$/.test(tool.name) || names.has(tool.name) || names.size >= 256) throw Error('Unsupported tool catalog.');
      names.add(tool.name);
      tools.push({name: tool.name, description: (tool.description || '').slice(0, 1500), inputSchema: tool.inputSchema,
        readOnly: tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint !== true});
    }
    cursor = result.nextCursor;
    if (!cursor) return tools;
  }
  throw Error('Too many MCP catalog pages.');
}

export const catalogFor = (endpoint, timeoutMs) => withClient(endpoint, catalog, timeoutMs);
export const discoverTools = async endpoint => (await catalogFor(endpoint)).map(({name, description, readOnly}) => ({name, description, readOnly}));

export function callSelectedTool(endpoint, name, args, authorize) {
  return withClient(endpoint, async client => {
    const tools = await catalog(client);
    if (!tools.some(tool => tool.name === name && tool.readOnly)) throw Error('Tool is no longer available for this grant.');
    authorize();
    const response = await client.callTool({name, arguments: args});
    const content = (response.content ?? []).filter(item => item.type === 'text').map(item => item.text);
    if (response.structuredContent) content.push(JSON.stringify(response.structuredContent));
    if (!content.length) throw Error('This tool returned an unsupported content type.');
    return { content: [{type: 'text', text: content.join('\n').slice(0, 24000)}], isError: response.isError === true };
  });
}
