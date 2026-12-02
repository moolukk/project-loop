import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { linkSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { catalog } from '../server/mcp-client.mjs';

class ShareError extends Error {}

function parseCommand(argv) {
  const split = argv.indexOf('--');
  const env = Object.create(null);
  let profile;
  if (split < 0 || split % 2 || !argv[split + 1]) return null;
  for (let index = 0; index < split; index += 2) {
    const name = argv[index + 1];
    if (argv[index] === '--name') {
      if (profile || name.length > 48 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)) return null;
      profile = name;
      continue;
    }
    if (argv[index] !== '--env' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || !Object.hasOwn(process.env, name)) return null;
    env[name] = process.env[name];
  }
  return {profile, command:{command:argv[split + 1], args:argv.slice(split + 2), env, stderr:'ignore', maxBufferSize:2 * 1024 * 1024}};
}

function privateEntry(file, directory) {
  const stat = lstatSync(file);
  const correctType = directory ? stat.isDirectory() : stat.isFile();
  if (!correctType || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0))) throw Error();
}

function readEndpoint(profile) {
  const fresh = {port:0, path:'/mcp/' + randomBytes(32).toString('base64url')};
  if (!profile) return fresh;
  const directory = join(homedir(), '.project-loop', 'shared-mcp');
  const file = join(directory, profile + '.json');
  try {
    mkdirSync(directory, {recursive:true, mode:0o700});
    privateEntry(directory, true);
    try {privateEntry(file, false);} catch (error) {
      if (error.code === 'ENOENT') return {...fresh, file};
      throw error;
    }
    const {port, path} = JSON.parse(readFileSync(file, 'utf8'));
    if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof path !== 'string' || !/^\/mcp\/[\w-]{43}$/.test(path)) throw Error();
    return {port, path};
  } catch { throw new ShareError('Cannot safely read the named endpoint. Check its local profile and file permissions.'); }
}

function saveEndpoint(file, port, path) {
  const temporary = file + '.' + randomBytes(12).toString('hex') + '.tmp';
  writeFileSync(temporary, JSON.stringify({port, path}), {mode:0o600, flag:'wx'});
  try {
    linkSync(temporary, file);
  } catch (error) {
    if (error.code === 'EEXIST') throw new ShareError('Another process already reserved this named endpoint. Stop the other share before restarting.');
    throw new ShareError('Cannot save the named endpoint in your local profile.');
  } finally {unlinkSync(temporary);}
}

async function share({profile, command}) {
  const upstream = new Client({name: 'project-loop-share', version: '1.0.0'});
  const child = new StdioClientTransport(command);
  const {port, path, file} = readEndpoint(profile);
  let host, ready = false, stopping = false;
  const http = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers.origin !== undefined || req.headers.host !== host || req.socket.remoteAddress !== '127.0.0.1' ||
      Object.keys(req.headers).some(name => name === 'forwarded' || name === 'x-real-ip' || name.startsWith('x-forwarded-'))) {
      return res.writeHead(403).end();
    }
    if (req.url !== path) return res.writeHead(404).end();
    if (req.method !== 'POST') return res.writeHead(405, {Allow:'POST'}).end();
    if (!ready || stopping) return res.writeHead(503).end();
    const server = new Server({name:'local_tools', version:'1.0.0'}, {capabilities:{tools:{}}});
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      try {
        const tools = (await catalog(upstream)).filter(tool => tool.readOnly).map(({name,description,inputSchema}) => ({
          name, description, inputSchema, annotations:{readOnlyHint:true, destructiveHint:false},
        }));
        return {tools};
      } catch { throw Error('Could not read the local tool catalog.'); }
    });
    server.setRequestHandler(CallToolRequestSchema, async ({params}, context) => {
      try {
        const tools = await catalog(upstream);
        if (tools.some(tool => tool.name === params.name && tool.readOnly)) {
          return await upstream.callTool({name:params.name, arguments:params.arguments ?? {}}, undefined, {signal:context.signal});
        }
      } catch { throw Error('The local tool call failed.'); }
      throw Error('This tool is unavailable for read-only sharing.');
    });
    const transport = new StreamableHTTPServerTransport({sessionIdGenerator:undefined, enableJsonResponse:true, maxRequestBodySize:128_000});
    res.once('close', () => {void server.close().catch(() => {});});
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      if (!res.writableEnded) res.end();
    }
  });
  async function stop() {
    if (stopping) return;
    stopping = true;
    if (http.listening) {
      http.close();
      http.closeAllConnections();
    }
    await upstream.close();
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  upstream.onclose = () => {
    if (!stopping) {
      process.stderr.write('The local MCP process disconnected.\n');
      process.exitCode = 1;
      void stop();
    }
  };
  try {
    http.listen(port, '127.0.0.1');
    await once(http, 'listening');
    const assigned = http.address().port;
    host = '127.0.0.1:' + assigned;
    if (file) saveEndpoint(file, assigned, path);
    await upstream.connect(child, {timeout:30_000});
    if (stopping) return;
    if (!upstream.getServerCapabilities()?.tools) throw Error();
    ready = true;
    process.stdout.write('http://' + host + path + '\n');
  } catch (error) {
    await stop();
    if (profile && error.code === 'EADDRINUSE') throw new ShareError('The named endpoint port is already in use. Stop the other share or the process using its port.');
    throw error;
  }
}

const command = parseCommand(process.argv.slice(2));
if (!command) {
  process.stderr.write('Usage: node scripts/share-mcp.mjs [--name my-server] [--env NAME] -- <program> [args...]\n');
  process.exitCode = 2;
} else {
  try { await share(command); }
  catch (error) {
    process.stderr.write((error instanceof ShareError ? error.message : 'Could not start the local MCP server. Check the command and its tools capability.') + '\n');
    process.exitCode = 1;
  }
}
