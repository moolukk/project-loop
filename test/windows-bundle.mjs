import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { httpHarness } from './harness.mjs';
import { isPrivateAddress, startDiscovery } from '../scripts/discovery.mjs';

export async function teamDiscovery() {
  const nic = Object.values(networkInterfaces()).flat().find(n => !n.internal && isPrivateAddress(n.address));
  assert.ok(nic, 'A private IPv4 interface is required for the Windows networking test.');
  const port = 32741;
  const service = await startDiscovery(nic.address, port);
  return {bootstrap:[{host:nic.address,port}], destroy:service.close};
}

export async function packagedWorkbench({peerOptions}) {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const {port} = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const data = mkdtempSync(join(tmpdir(), 'Project Loop test '));
  const env = {...process.env};
  for (const key of Object.keys(env)) if (['path','localappdata'].includes(key.toLowerCase())) delete env[key];
  Object.assign(env, {
    Path:join(env.SystemRoot, 'System32'), LOCALAPPDATA:data,
    PROJECT_LOOP_DESKTOP_PORT:String(port), PROJECT_LOOP_DESKTOP_NO_OPEN:'1',
    LOOP_PEER_BOOTSTRAP:peerOptions.bootstrap.map(({host,port}) => host + ':' + port).join(','),
    NODE_OPTIONS:'--require="' + fileURLToPath(new URL('./routed-diagnostics.cjs',import.meta.url)).replaceAll('\\','/') + '"',
  });
  const origin = 'http://127.0.0.1:' + port;
  function launch() {
    return spawn(process.env.ComSpec, ['/d','/c','call "Start Project Loop.cmd"'], {
      cwd:process.env.LOOP_WINDOWS_BUNDLE, env, windowsVerbatimArguments:true, stdio:['ignore','inherit','inherit'],
    });
  }
  let child;
  const stop = () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      execFileSync('taskkill.exe', ['/pid',String(child.pid),'/t','/f'], {stdio:'ignore'});
    }
  };
  async function run() {
    child = launch();
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw new Error('Packaged workbench stopped at startup: ' + child.exitCode);
      const info = await fetch(origin + '/api/me').then(r => r.json()).catch(() => null);
      if (info?.windowsPortable && info.localGithub && info.demo) return;
      await delay(150);
    }
    throw new Error('Packaged workbench did not start.');
  }
  try {
    await run();
    const duplicate = launch();
    const [code] = await once(duplicate, 'exit', {signal:AbortSignal.timeout(12000)});
    assert.equal(code, 0, 'Opening twice must reuse the running workbench.');
    const hub = httpHarness(origin, async () => {
      stop();
      rmSync(data, {recursive:true, force:true, maxRetries:6, retryDelay:200});
    });
    const owner = hub.browser();
    const person = await owner.demo('Restart check');
    assert.ok(existsSync(join(data, 'Project Loop', 'state.json')));
    stop();
    await run();
    assert.equal((await owner.json('/api/me')).person.id, person.id);
    return hub;
  } catch (error) {
    stop();
    throw error;
  }
}
