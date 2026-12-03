import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { demoWorkspace, field, hash, id, now, requireThat, secret } from './store.mjs';

const exec = promisify(execFile);
const seconds = 60;
const days = 60 * 60 * 24;

function cookie(req, name) {
  return req.headers.cookie?.split(';').map(item => item.trim()).find(item => item.startsWith(`${name}=`))?.slice(name.length + 1);
}

function setCookie(res, name, value, lifetime, secure) {
  res.appendHeader('Set-Cookie', `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${lifetime}${secure ? '; Secure' : ''}`);
}

function unexpired(record) {
  return record && record.expires > Date.now();
}

function redirect(res, location) {
  res.writeHead(303, { Location: location });
  res.end();
}

function identity(state, provider, remoteId, login, name) {
  const existing = Object.values(state.people).find(person => person.provider === provider && person.remoteId === remoteId);
  if (existing) {
    Object.assign(existing, { login, name });
    return existing;
  }
  const person = { id: id(), provider, remoteId, login, name, createdAt: now() };
  state.people[person.id] = person;
  return person;
}

function establish(store, res, secure, identify) {
  const token = secret();
  const person = store.write(state => {
    const person = identify(state);
    for (const [key, session] of Object.entries(state.sessions)) {
      if (!unexpired(session)) delete state.sessions[key];
    }
    state.sessions[hash(token)] = { personId: person.id, expires: Date.now() + 7 * days * 1000 };
    return person;
  });
  setCookie(res, 'loop_session', token, 7 * days, secure);
  return person;
}

function githubIdentity(state, profile) {
  requireThat(Number.isSafeInteger(profile?.id) && typeof profile.login === 'string', 502, 'GitHub 未返回可用身份');
  return identity(state, 'github', String(profile.id), profile.login, profile.name?.trim() || profile.login);
}

export function personFor(store, req) {
  const token = cookie(req, 'loop_session');
  return token && store.read(state => {
    const session = state.sessions[hash(token)];
    return unexpired(session) ? state.people[session.personId] : null;
  });
}

export function publicPerson(person) {
  return { id: person.id, name: person.name, login: person.login, provider: person.provider };
}

export async function handleAuth({ req, res, url, path, body, send, store, config }) {
  const { base, oauth, demo, localKey, fetcher = fetch } = config;
  const secure = base.protocol === 'https:';

  if (path === 'POST /auth/demo') {
    requireThat(demo, 404, '本服务没有启用演示身份');
    const name = field(body.name, 40, '姓名');
    const person = establish(store, res, secure, state => {
      const person = identity(state, 'demo', id(), '', name);
      demoWorkspace(state, person, body.sample === true, body.locale);
      return person;
    });
    return send(200, { person: publicPerson(person) });
  }

  if (path === 'POST /auth/logout') {
    const token = cookie(req, 'loop_session');
    if (token) store.write(state => delete state.sessions[hash(token)]);
    setCookie(res, 'loop_session', '', 0, secure);
    return send(200, {});
  }

  if (path === 'POST /auth/desktop/link') {
    const person = personFor(store, req);
    requireThat(person, 401, 'Sign in before opening this account on your Mac.');
    const session = hash(cookie(req, 'loop_session'));
    const token = secret();
    store.write(state => {
      for (const [key, entry] of Object.entries(state.tickets)) {
        if (!unexpired(entry) || entry.sourceSession === session) delete state.tickets[key];
      }
      state.tickets[hash(token)] = { sourceSession: session, expires: Date.now() + 120_000 };
    });
    const url = new URL('/', base);
    if (typeof body.project === 'string' && store.read(state => state.projects[body.project]?.members?.some(m => m.id === person.id))) {
      url.searchParams.set('project', body.project);
    }
    url.hash = 'desktop=' + token;
    return send(200, { url: url.href });
  }

  if (path === 'POST /auth/desktop/consume') {
    const key = hash(field(body.ticket, 80, 'Desktop sign-in link'));
    const person = establish(store, res, secure, state => {
      const entry = state.tickets[key];
      const source = entry && state.sessions[entry.sourceSession];
      requireThat(unexpired(entry) && unexpired(source), 401, 'Desktop link expired. Create another from My account.');
      delete state.tickets[key];
      return state.people[source.personId];
    });
    return send(200, { person: publicPerson(person) });
  }

  if (path === 'POST /auth/local/ticket') {
    requireThat(localKey && typeof body.key === 'string' && hash(body.key) === hash(localKey), 404, '本机登录入口不可用');
    let profile;
    try {
      const env = { ...process.env };
      if (process.platform === 'darwin') env.PATH = [env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':');
      const { stdout } = await exec('gh', ['api', 'user', '--jq', '{id,login,name}'], { timeout: 10_000, env });
      profile = JSON.parse(stdout);
    } catch {
      requireThat(false, 502, '本机 GitHub CLI 登录不可用，请先运行 gh auth status');
    }
    const ticket = secret();
    store.write(state => {
      for (const [key, value] of Object.entries(state.tickets)) if (!unexpired(value)) delete state.tickets[key];
      state.tickets[hash(ticket)] = { profile, expires: Date.now() + 120_000 };
    });
    return send(200, { url: new URL(`/#ticket=${ticket}`, base).href });
  }

  if (path === 'POST /auth/local/consume') {
    const ticket = field(body.ticket, 80, '本机登录凭证');
    const person = establish(store, res, secure, state => {
      const key = hash(ticket);
      const record = state.tickets[key];
      requireThat(unexpired(record) && record.profile, 401, '登录链接已失效，请重新运行 npm run login');
      delete state.tickets[key];
      return githubIdentity(state, record.profile);
    });
    return send(200, { person: publicPerson(person) });
  }

  if (path === 'GET /auth/github') {
    requireThat(oauth, 503, '网页 GitHub OAuth 尚未配置。本机可运行 npm run login');
    const challenge = secret();
    const verifier = secret();
    const provider = new URL(oauth.authorize);
    provider.search = new URLSearchParams({
      client_id: oauth.clientId, redirect_uri: new URL('/auth/github/callback', base).href,
      state: challenge, code_challenge_method: 'S256',
      code_challenge: Buffer.from(hash(verifier), 'hex').toString('base64url'),
    });
    setCookie(res, 'loop_oauth', `${challenge}.${verifier}`, 10 * seconds, secure);
    return redirect(res, provider.href);
  }

  if (path === 'GET /auth/github/callback') {
    requireThat(oauth, 503, '网页 GitHub OAuth 尚未配置');
    const [challenge, verifier] = (cookie(req, 'loop_oauth') || '').split('.');
    setCookie(res, 'loop_oauth', '', 0, secure);
    const code = url.searchParams.get('code');
    if (!code || !challenge || !verifier || url.searchParams.get('state') !== challenge) {
      return redirect(res, '/?login=github-failed');
    }
    try {
      const tokenResponse = await fetcher(oauth.token, {
        method: 'POST', signal: AbortSignal.timeout(12_000), redirect: 'error',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: oauth.clientId, client_secret: oauth.clientSecret, code, code_verifier: verifier,
          redirect_uri: new URL('/auth/github/callback', base).href,
        }),
      });
      const token = tokenResponse.ok ? (await tokenResponse.json()).access_token : null;
      if (typeof token !== 'string') return redirect(res, '/?login=github-failed');
      const profileResponse = await fetcher(oauth.user, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
        redirect: 'error', signal: AbortSignal.timeout(12_000),
      });
      if (!profileResponse.ok) return redirect(res, '/?login=github-failed');
      const profile = await profileResponse.json();
      establish(store, res, secure, state => githubIdentity(state, profile));
      return redirect(res, '/');
    } catch {
      return redirect(res, '/?login=github-failed');
    }
  }

  requireThat(false, 404, '找不到这个登录入口');
}
