import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHub } from '../server/index.mjs';

export async function harness(options = {}, store) {
  const config = { demo: true, ...options, base: null };
  const server = createHub(config, store);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  config.base = new URL(`http://127.0.0.1:${server.address().port}`);
  return httpHarness(config.base.origin, async () => {
    await server.closePeers();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
}

export function httpHarness(origin, close) {
  const raw = (path, options) => fetch(origin + path, { redirect: 'manual', ...options });

  function browser(cookies = new Map()) {
    return {
      cookies,
      async send(path, body, extraHeaders = {}) {
        const headers = new Headers(extraHeaders);
        if (cookies.size) headers.set('Cookie', [...cookies].map(pair => pair.join('=')).join('; '));
        if (body !== undefined) {
          if (!headers.has('Origin')) headers.set('Origin', origin);
          headers.set('Content-Type', 'application/json');
        }
        const response = await raw(path, {
          headers, method: body === undefined ? 'GET' : 'POST',
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        for (const cookie of response.headers.getSetCookie()) {
          const [pair, ...attrs] = cookie.split(';');
          const split = pair.indexOf('=');
          if (attrs.some(attr => attr.trim() === 'Max-Age=0')) cookies.delete(pair.slice(0, split));
          else cookies.set(pair.slice(0, split), pair.slice(split + 1));
        }
        return response;
      },
      async json(path, body, status = 200, headers) {
        return check(await this.send(path, body, headers), status);
      },
      async demo(name, sample = false) {
        return (await this.json('/auth/demo', { name, sample })).person;
      },
    };
  }

  async function worker(token, path, body = {}, status = 200) {
    return check(await raw(`/worker/${path}`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    }), status);
  }

  return {browser, worker, raw, origin, close};
}

async function check(response, status) {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

export async function projectFixture(hub, label = 'Launch Studio', getOwner) {
  const owner = hub.browser(), teammate = hub.browser(), outsider = hub.browser();
  const person = getOwner ? await getOwner(owner) : await owner.demo('Lin');
  const teammatePerson = await teammate.demo('Chris');
  const outsiderPerson = await outsider.demo('Outsider');
  const { id } = await owner.json('/api/projects', { name: label, description: 'QA workspace' });
  const base = `/api/projects/${id}`;
  const task = await owner.json(`${base}/tasks`, { title: 'Verify the loop', brief: 'Produce the project verification note', acceptance: 'A short and attributed result' });
  const invite = await owner.json(`${base}/invite`, {});
  assert.equal((await teammate.json('/api/join', invite)).id, id);
  return { owner, person, teammate, teammatePerson, outsider, outsiderPerson, id, base, task, invite };
}
