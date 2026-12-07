import { createServer } from 'node:http';
import { createReadStream, existsSync, realpathSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { handleAuth, personFor, publicPerson } from './auth.mjs';
import { handleProjects } from './projects.mjs';
import { handleProjectTools } from './project-tools.mjs';
import { HttpError, openStore, projectAccess, requireThat, secret } from './store.mjs';
import { peerNetwork } from './peer-network.mjs';
import { inviteDevice, joinDevice } from './peer-room.mjs';
import { gitInspection } from './git-inspection.mjs';
import { isTeamEndpoint } from './discovery-address.mjs';
import { handleIdeReport, reporterSettings } from './ide-reporting.mjs';
import { handleManagedMcp } from './tool-gateway.mjs';
import { handleWorker } from './workers.mjs';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const types = { '.woff2': 'font/woff2', '.woff': 'font/woff', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

async function jsonBody(req) {
  if (req.method !== 'POST') return {};
  requireThat(req.headers['content-type']?.split(';')[0] === 'application/json', 415, '请求需要 JSON');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    requireThat(bytes <= 128_000, 413, '请求内容太长');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    requireThat(body && typeof body === 'object' && !Array.isArray(body), 400, 'JSON 请求内容无效');
    return body;
  } catch {
    throw new HttpError(400, 'JSON 请求内容无效');
  }
}

function serve(req, res, url) {
  const root = resolve(dist);
  const pathname = decodeURIComponent(url.pathname);
  const path = pathname.startsWith('/assets/') ? resolve(root, '.' + pathname) : resolve(root, 'index.html');
  if (!path.startsWith(root + sep) || !existsSync(path) || !statSync(path).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('请先运行 npm run build');
  }
  res.writeHead(200, {
    'Content-Type': types[extname(path)] || 'application/octet-stream',
    'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-store',
  });
  return req.method === 'HEAD' ? res.end() : createReadStream(path).pipe(res);
}

export function createHub(config, store = openStore(config.storePath)) {
  const git = gitInspection();
  const peers = peerNetwork(store, config.peerOptions);
  const local = () => !config.base || ['127.0.0.1','localhost','[::1]'].includes(config.base.hostname);
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader('Cache-Control', 'no-store');
    const send = (status, result) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(result));
    };
    try {
      const url = new URL(req.url, config.base);
      requireThat(req.headers.host === config.base.host && url.origin === config.base.origin, 421, '请使用配置中的工作台地址');
      const browserWrite = req.method === 'POST' && !url.pathname.startsWith('/worker/');
      if (browserWrite) {
        const terminalLogin = url.pathname === '/auth/local/ticket' && !req.headers.origin;
        requireThat(terminalLogin || req.headers.origin === config.base.origin, 403, '请求来源与工作台地址不一致');
      }
      const path = url.pathname;
      const localRequest = local() && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
        && !req.headers.forwarded && !req.headers['x-forwarded-for'] && !req.headers['x-real-ip'];
      const requireLocalGit = () => requireThat(localRequest, 403, 'git_local_only');
      const directLocal = localRequest && !Object.keys(req.headers).some(key => key.startsWith('x-forwarded-'));
      if (path === '/api/me' && req.method === 'GET') {
        const person = personFor(store, req);
        return send(200, { person: person ? publicPerson(person) : null,
          desktopHandoff: directLocal, windowsPortable: directLocal && config.windowsPortable === true, peerCapable: local(), demo: Boolean(config.demo), github: Boolean(config.oauth), localGithub: Boolean(config.localKey) });
      }
      if (path.startsWith('/auth/desktop/')) requireThat(directLocal, 403, 'Desktop sign-in requires a local connection.');
      if (path.startsWith('/auth/')) {
        return await handleAuth({ req, res, url, path: `${req.method} ${path}`, body: await jsonBody(req), send, store, config });
      }
      if (path.startsWith('/worker/report/')) {
        requireThat(directLocal && !req.headers.origin && !req.headers['sec-fetch-site'], 403, 'Reporting requires a local IDE connection.');
        return send(200, handleIdeReport({req, path, body:await jsonBody(req), store}));
      }
      if (path.startsWith('/worker/mcp/')) {
        requireThat(localRequest && !req.headers.origin, 403, 'Local connector required.');
        return send(200, await handleManagedMcp({req, path, body: await jsonBody(req), store}));
      }
      if (path.startsWith('/worker/git/')) {
        requireLocalGit();
        return send(200, git.worker(req, path, await jsonBody(req), store));
      }
      if (path.startsWith('/worker/')) {
        return send(200, handleWorker({ req, path, body: await jsonBody(req), store }));
      }
      if (path.startsWith('/api/')) {
        const person = personFor(store, req);
        requireThat(person, 401, '请先登录');
        const route = path.split('/');
        requireThat(route.length <= 6, 404, '找不到这个入口');
        const body = await jsonBody(req);
        const [, , resource, projectId, action] = route;
        if (resource === 'projects' && action === 'reporters' && route.length === 6) {
          requireThat(directLocal && (!req.headers.origin || req.headers.origin === config.base.origin)
            && (!req.headers['sec-fetch-site'] || ['same-origin','none'].includes(req.headers['sec-fetch-site'])), 403, 'Manage reporting on your local workbench.');
          return send(200, reporterSettings({req, store, projectId, origin:config.base.origin, agentId:route[5], ownerId:person.id, body}));
        }
        if (resource === 'projects' && action === 'tools') {
          requireThat(localRequest && !Object.keys(req.headers).some(key => key.startsWith('x-forwarded-')) &&
            (!req.headers.origin || req.headers.origin === config.base.origin) &&
            (!req.headers['sec-fetch-site'] || ['same-origin', 'none'].includes(req.headers['sec-fetch-site'])), 403, 'tools_local_only');
          return send(200, await handleProjectTools({req, store, projectId, ownerId: person.id, itemId: route[5], body}));
        }
        if (req.method === 'POST' && resource === 'projects' && action === 'changes' && route.length === 6) {
          requireLocalGit();
          const controller = new AbortController();
          res.once('close', () => controller.abort());
          return send(200, await git.inspect(store, projectId, person.id, route[5], body, controller.signal));
        }
        if (req.method === 'POST' && resource === 'peer-join' && route.length === 3) {
          requireThat(local(), 403, '请在本机工作台加入群');
          const result = joinDevice(store, person.id, body.code);
          peers.start(result.id);
          return send(200, result);
        }
        if (req.method === 'POST' && resource === 'projects' && action === 'connection-check' && route.length === 5) {
          requireThat(local(), 403, '请在本机工作台连接其他设备');
          store.read(state => projectAccess(state, projectId, person.id));
          return send(200, await peers.check(projectId));
        }
        if (req.method === 'POST' && resource === 'projects' && action === 'discovery' && route.length === 5) {
          requireThat(localRequest, 403, 'Discovery settings require a local workbench');
          const changed = store.write(state => {
            const project = projectAccess(state, projectId, person.id);
            requireThat(project.ownerId === person.id, 403, 'Only the local project owner can change discovery');
            const room = state.peerRooms?.[projectId];
            requireThat(room, 409, 'Enable room sync before changing discovery');
            requireThat(Object.keys(body).length === 1 && Object.hasOwn(body, 'address')
              && (body.address === null || isTeamEndpoint(body.address)), 400, 'Invalid team discovery address');
            if (body.address === (room.discoveryAddress ?? null)) return false;
            if (body.address === null) delete room.discoveryAddress;
            else room.discoveryAddress = body.address;
            return true;
          });
          if (changed) await peers.reconfigure(projectId);
          return send(200, { address:body.address });
        }
        if (req.method === 'POST' && resource === 'projects' && action === 'devices' && route.length === 5) {
          requireThat(local(), 403, '请在本机工作台连接其他设备');
          if (body.pause === true) {
            store.write(state => {
              const project = projectAccess(state, projectId, person.id);
              requireThat(project.ownerId === person.id && state.peerRooms?.[projectId], 403, '需要本机项目所有者暂停连接');
              state.peerRooms[projectId].paused = true;
            });
            await peers.stop(projectId);
            return send(200, {});
          }
          const result = inviteDevice(store, projectId, person.id);
          peers.start(projectId);
          return send(200, result);
        }
        const result = handleProjects({ req, route, body, store, person, localRequest, gitOnline: git.online, peerStatus: peers.status(projectId) });
        if (req.method === 'POST' && resource === 'projects' && action === 'bridges' && route[5]) git.disconnect(route[5]);
        return send(200, result);
      }
      requireThat(['GET', 'HEAD'].includes(req.method), 404, '找不到这个入口');
      return serve(req, res, url);
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      if (!res.headersSent && !res.destroyed) return send(error.status || 500, { error: error.status ? error.message : '工作台暂时不可用' });
      res.end();
    }
  });
  server.once('listening', () => { if (local()) peers.restore(); });
  server.once('close', () => { void peers.close(); });
  server.closePeers = () => peers.close();
  return server;
}

function readLocalKey(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (!existsSync(path)) writeFileSync(path, secret(), { flag: 'wx', mode: 0o600 });
  return readFileSync(path, 'utf8').trim();
}

export function startLocalHub({windowsPortable = false} = {}) {
  const port = Number(process.env.PORT || 4738);
  const host = process.env.LOOP_HOST || '127.0.0.1';
  const base = new URL(process.env.LOOP_ORIGIN || `http://127.0.0.1:${port}`);
  const loopback = host === '127.0.0.1' && base.hostname === '127.0.0.1';
  if (!loopback && base.protocol !== 'https:') throw new Error('多设备访问需要 HTTPS 反向代理和 LOOP_ORIGIN');
  const localKey = loopback && process.env.LOOP_LOCAL_GITHUB === '1'
    ? readLocalKey(resolve(process.env.LOOP_LOCAL_KEY_FILE || '.loop/local-login-key')) : null;
  const { GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: clientSecret } = process.env;
  const oauth = clientId && clientSecret ? {
    clientId, clientSecret, authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token', user: 'https://api.github.com/user',
  } : null;
  const demo = loopback && process.env.LOOP_DEMO === '1';
  const bootstrap = process.env.LOOP_PEER_BOOTSTRAP?.split(',').map(s => s.trim()).filter(Boolean);
  const server = createHub({ base, demo, oauth, localKey, windowsPortable, peerOptions: { bootstrap }, storePath: resolve(process.env.LOOP_STORE || '.loop/state.json') });
  return server.listen(port, host, () => console.log(`Project Loop · ${base.origin}`));
}

if (import.meta.main ?? (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)) {
  startLocalHub();
}
