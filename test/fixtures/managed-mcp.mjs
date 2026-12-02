import { createServer } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

export function localCatalog({responseText = 'fixture', onCall = () => {}} = {}) {
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/mcp') return res.writeHead(405).end();
    const mcp = new McpServer({name: 'fixture', version: '1'});
    for (const [name, annotations] of [['get_score', {readOnlyHint: true}], ['other_score', {readOnlyHint: true}],
      ['delete_score', {readOnlyHint: true, destructiveHint: true}], ['unknown', {}]]) {
      mcp.registerTool(name, {annotations}, async () => {
        onCall(name);
        return {content: [{type: 'text', text: typeof responseText === 'function' ? responseText(name) : responseText}]};
      });
    }
    const transport = new StreamableHTTPServerTransport({sessionIdGenerator: undefined, enableJsonResponse: true});
    res.on('close', () => void mcp.close());
    await mcp.connect(transport);
    await transport.handleRequest(req, res);
  });
  server.listen(0, '127.0.0.1');
  return server;
}
