import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { isPrivateAddress, startDiscovery } from '../scripts/discovery.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
async function until(read) {
  const start = Date.now();
  while (Date.now() - start < 17000) {
    const found = await read();
    if (found) return found;
    await delay(100);
  }
  throw Error('Timed out waiting for a local workbench.');
}

async function device(t, directory, bootstrap) {
  const port = randomInt(22000,38000);
  const origin = 'http://127.0.0.1:' + port;
  const store = join(directory, randomUUID()+'.json');
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd:root, env:{...process.env, PORT:String(port), LOOP_HOST:'127.0.0.1', LOOP_ORIGIN:origin,
      LOOP_LOCAL_GITHUB:'0', LOOP_DEMO:'1', GITHUB_CLIENT_ID:'', GITHUB_CLIENT_SECRET:'', LOOP_STORE:store, LOOP_PEER_BOOTSTRAP:bootstrap},
    stdio:'ignore',
  });
  const ended = once(child,'exit');
  t.after(async () => { if (child.exitCode === null && !child.signalCode) child.kill(); await ended; });
  await until(async () => {
    if (child.exitCode !== null) throw Error('The test workbench did not start.');
    try { return (await fetch(origin+'/api/me')).ok; } catch { return false; }
  });
  let cookie = '';
  async function request(path, body) {
    const res = await fetch(origin+path, { method:body ? 'POST':'GET', headers:{
      'Content-Type':'application/json', Origin:origin, ...(cookie && {Cookie:cookie}),
    }, body:body && JSON.stringify(body) });
    assert.equal(res.status,200,path);
    const setCookie = res.headers.getSetCookie()[0];
    if (setCookie) cookie = setCookie.split(';')[0];
    return res.json();
  }
  return { request, store };
}

test('team discovery accepts only loopback and private LAN or overlay IPv4 bindings', () => {
  for (const host of ['127.0.0.1','10.1.2.3','192.168.1.2','172.31.0.3','100.101.0.8']) assert.ok(isPrivateAddress(host));
  for (const host of ['0.0.0.0','8.8.8.8','172.32.0.3','100.128.0.8','host.invalid']) assert.ok(!isPrivateAddress(host));
});

test('two independent server processes exchange messages through the team discovery helper', {timeout:30000}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'loop-match-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const port = randomInt(39000,47000);
  const service = await startDiscovery('127.0.0.1',port);
  t.after(service.close);
  const [a,b] = await Promise.all([device(t,dir,service.endpoint),device(t,dir,service.endpoint)]);
  await Promise.all([a.request('/auth/demo',{name:'Host'}),b.request('/auth/demo',{name:'Guest'})]);
  const {id} = await a.request('/api/projects',{name:'Offline practice'});
  const base = '/api/projects/' + id;
  const invite = await a.request(base+'/devices',{});
  await b.request('/api/peer-join',invite);
  await until(async () => (await b.request(base)).members.some(member => member.peer && member.name === 'Host'));
  const sample = randomUUID();
  await a.request(base+'/room',{text:sample,clientId:randomUUID()});
  await until(async () => (await b.request(base)).roomMessages.some(m => m.text === sample));
  await b.request(base+'/room',{text:'Received '+sample,clientId:randomUUID()});
  await until(async () => (await a.request(base)).roomMessages.some(m => m.text === 'Received '+sample));
  for (const device of [a,b]) {
    const state = JSON.parse(await readFile(device.store,'utf8'));
    assert.equal(state.projects[id].roomMessages.length,2);
  }
});
