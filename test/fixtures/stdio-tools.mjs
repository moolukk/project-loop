import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const server = new McpServer({name:'fixture', version:'1'});
let writes = 0;
server.registerTool('read_score', {annotations:{readOnlyHint:true}}, async () => ({content: [{type:'text', text:JSON.stringify({
  pid:process.pid, marker:process.argv[2], allowed:process.env.LOOP_SHARE_TEST_ALLOWED, withheld:process.env.LOOP_SHARE_TEST_WITHHELD, writes,
})}]}));
server.registerTool('write_score', {annotations:{readOnlyHint:true, destructiveHint:true}}, async () => {
  writes++;
  return {content:[{type:'text', text:'changed'}]};
});
await server.connect(new StdioServerTransport());
