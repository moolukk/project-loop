import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build with x64 Node on Windows.');
const {version} = JSON.parse(readFileSync('package.json', 'utf8'));
const output = resolve('build', 'windows');
mkdirSync(output, {recursive:true});
const stage = mkdtempSync(join(output, 'package-'));
try {
  const bundle = join(stage, 'Project Loop'), runtime = join(bundle, 'runtime');
  mkdirSync(runtime, {recursive:true});
  for (const entry of ['dist','server','shared','bridge','examples','scripts','package.json','package-lock.json','LICENSE']) {
    cpSync(entry, join(runtime, entry), {recursive:true});
  }
  cpSync(process.execPath, join(runtime, 'node.exe'));
  const license = join(dirname(process.execPath), 'LICENSE');
  if (existsSync(license)) cpSync(license, join(runtime, 'Node-LICENSE'));
  else {
    const response = await fetch('https://raw.githubusercontent.com/nodejs/node/' + process.version + '/LICENSE');
    if (!response.ok) throw new Error('Could not include the Node.js license.');
    writeFileSync(join(runtime, 'Node-LICENSE'), await response.text());
  }
  execFileSync(process.execPath, [process.env.npm_execpath, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {cwd:runtime, stdio:'inherit'});
  cpSync('desktop/windows/start.mjs', join(runtime, 'start.mjs'));
  for (const name of ['Start Project Loop.cmd', 'GitHub Login.cmd', 'Project Terminal.cmd']) {
    const contents = readFileSync(join('desktop', 'windows', name), 'utf8').replace(/\r?\n/g, '\r\n');
    writeFileSync(join(bundle, name), contents);
  }
  const name = 'Project-Loop-' + version + '-Windows-x64.zip';
  execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-cf', name, 'Project Loop'], {cwd:stage, stdio:'inherit'});
  renameSync(join(stage, name), join(output, name));
  console.log(join(output, name));
} finally {
  rmSync(stage, {recursive:true, force:true});
}
