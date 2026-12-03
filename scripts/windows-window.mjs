import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export async function openWindowsWorkbench(link) {
  const url = new URL(link);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) {
    throw new Error('Expected a local Project Loop address.');
  }
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LocalAppData]
    .filter(Boolean).map(dir => join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find(existsSync);
  const app = edge || join(process.env.SystemRoot, 'explorer.exe');
  const child = spawn(app, [edge ? '--app=' + url.href : url.href], {detached:true, stdio:'ignore'});
  await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject));
  child.unref();
}
