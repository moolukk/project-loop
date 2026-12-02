import { spawn } from 'node:child_process';
import { basename } from 'node:path';
import { devNull } from 'node:os';

const gitOptions = ['--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false',
  '-c', 'core.untrackedCache=false', '-c', 'core.hooksPath=' + devNull, '-c', 'core.quotePath=false'];
const safeEnv = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, LC_ALL: 'C',
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' };

function git(cwd, args, limit = 16000) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', [...gitOptions, ...args], { cwd, env: safeEnv, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    let size = 0, truncated = false;
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(Error('git_timeout')); }, 4000);
    child.stdout.on('data', chunk => {
      if (size >= limit) return;
      const part = chunk.subarray(0, limit - size);
      chunks.push(part);
      size += part.length;
      if (size >= limit) { truncated = true; child.kill('SIGKILL'); }
    });
    child.on('error', () => { clearTimeout(timer); reject(Error('git_unavailable')); });
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ text: Buffer.concat(chunks).toString('utf8'), code, truncated });
    });
  });
}

function fileRecord(record, prefix) {
  let index, worktree, path;
  if (record.startsWith('? ')) { index = '?'; worktree = '?'; path = record.slice(2); }
  else {
    const match = /^(?:1 (..)(?: [^ ]+){6}|u (..)(?: [^ ]+){8}) ([\s\S]+)$/.exec(record);
    if (!match) return null;
    [index, worktree] = match[1] || match[2];
    path = match[3];
  }
  if (!path.startsWith(prefix)) return null;
  return { index, worktree, path: path.slice(prefix.length) };
}

function gitPath(path) {
  const escaped = { '"': '\\"', '\\': '\\\\', '\x07': '\\a', '\b': '\\b', '\t': '\\t', '\n': '\\n', '\v': '\\v', '\f': '\\f', '\r': '\\r' };
  if (!/["\\\x00-\x1F\x7F]/.test(path)) return path;
  return '"' + path.replace(/["\\\x00-\x1F\x7F]/g, char => escaped[char] || '\\' + char.charCodeAt(0).toString(8).padStart(3, '0')) + '"';
}

function patchPreview(result, files) {
  const text = result.text.replace(/[\x00-\x08\x0B-\x1F\x7F]/g, '�');
  const headers = new Map();
  files.forEach(({ path }, file) => {
    headers.set('diff --git ' + gitPath('a/' + path) + ' ' + gitPath('b/' + path), file);
    headers.set('diff --cc ' + gitPath(path), file);
    headers.set('diff --combined ' + gitPath(path), file);
  });
  const markers = [...text.matchAll(/^diff --(?:git|cc|combined) .*$/gm)];
  const sections = markers.flatMap((match, i) => headers.has(match[0])
    ? [{ file: headers.get(match[0]), start: match.index, end: markers[i + 1]?.index ?? text.length }] : []);
  return { text, truncated: result.truncated, sections };
}

export async function inspectWorkspace(cwd) {
  const scope = await git(cwd, ['rev-parse', '--is-inside-work-tree', '--show-prefix']);
  if (scope.code !== 0 || !scope.text.startsWith('true\n') || scope.truncated) throw Error('not_repository');
  const prefix = scope.text.slice(5, -1);
  // Status and diff can invoke repository-defined clean filters even with external diff disabled.
  const filters = await git(cwd, ['config', '--name-only', '--get-regexp', '^filter\\..*\\.(process|clean)$']);
  if (filters.code !== 1) throw Error('git_filters');
  const diffArgs = ['--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--relative',
    '--ignore-submodules=all', '--src-prefix=a/', '--dst-prefix=b/', '--unified=3', '--', '.'];
  const [status, staged, working] = await Promise.all([
    git(cwd, ['status', '--porcelain=v2', '--branch', '-z', '--no-renames', '--ignore-submodules=all', '--untracked-files=all', '--', '.'], 128000),
    git(cwd, ['diff', '--cached', ...diffArgs], 10000),
    git(cwd, ['diff', ...diffArgs], 10000),
  ]);
  if ([status, staged, working].some(result => result.code !== 0 && !result.truncated)) throw Error('git_unavailable');
  const records = status.text.split('\0');
  records.pop();
  const files = [];
  let branch = '', oid = '', fileBytes = 0, filesTruncated = status.truncated;
  for (const record of records) {
    if (record.startsWith('# branch.head ')) { branch = record.slice(14); continue; }
    if (record.startsWith('# branch.oid ')) { oid = record.slice(13); continue; }
    const file = fileRecord(record, prefix);
    if (!file) continue;
    fileBytes += Buffer.byteLength(JSON.stringify(file));
    if (files.length >= 120 || fileBytes > 22000) { filesTruncated = true; break; }
    files.push(file);
  }
  return { workspace: basename(cwd), branch: branch === '(detached)' ? null : branch,
    commit: /^[\da-f]{40,64}$/.test(oid) ? oid.slice(0, 8) : null,
    files, filesTruncated, staged: patchPreview(staged, files), working: patchPreview(working, files) };
}
