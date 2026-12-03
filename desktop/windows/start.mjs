import { once } from 'node:events';
import { join } from 'node:path';
import { startLocalHub } from './server/index.mjs';
import { openWindowsWorkbench } from './scripts/windows-window.mjs';

const data = process.env.PROJECT_LOOP_DESKTOP_DATA || join(process.env.LOCALAPPDATA, 'Project Loop');
const port = Number(process.env.PROJECT_LOOP_DESKTOP_PORT || 4738);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid workbench port.');
const origin = 'http://127.0.0.1:' + port;
Object.assign(process.env, {
  LOOP_HOST:'127.0.0.1', LOOP_ORIGIN:origin, PORT:String(port),
  LOOP_LOCAL_GITHUB:'1', LOOP_DEMO:'1', LOOP_STORE:join(data, 'state.json'),
  LOOP_LOCAL_KEY_FILE:join(data, 'local-login-key'),
});

async function start() {
  const server = startLocalHub({windowsPortable:true});
  try {
    await once(server, 'listening');
    console.log('Keep this window open while using Project Loop. Press Ctrl+C to stop.');
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    const response = await fetch(origin + '/api/me', {redirect:'error', signal:AbortSignal.timeout(2500)});
    const info = response.ok && await response.json().catch(() => null);
    if (!info || info.peerCapable !== true || info.desktopHandoff !== true || typeof info.demo !== 'boolean') {
      throw new Error('Another application is using port ' + port + '.');
    }
    console.log('Opening the running Project Loop workbench.');
  }
  if (process.env.PROJECT_LOOP_DESKTOP_NO_OPEN !== '1') {
    await openWindowsWorkbench(origin).catch(() => console.log('Open this address in your browser: ' + origin));
  }
}

try {
  if (process.argv[2] === '--github') {
    process.argv.push('--open');
    await import('./scripts/login.mjs');
  } else {
    await start();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
