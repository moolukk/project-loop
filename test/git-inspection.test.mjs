import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { inspectWorkspace } from '../bridge/git.mjs';
import { openStore } from '../server/store.mjs';
import { harness, projectFixture } from './harness.mjs';

const cli = fileURLToPath(new URL('../bridge/index.mjs', import.meta.url));
function repository(t) {
  const root = mkdtempSync(join(tmpdir(), 'loop-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init', '-b', 'inspection');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'Fixture');
  mkdirSync(join(root, 'app'));
  writeFileSync(join(root, 'app', 'source file.ts'), 'base\n');
  writeFileSync(join(root, 'sibling.txt'), 'base\n');
  git('add', '.'); git('commit', '-m', 'initial');
  return { root, git };
}

test('real Git preserves index, scopes status and tracked patches to the paired directory', async t => {
  const { root, git } = repository(t), app = join(root, 'app'), tracked = join(app, 'source file.ts');
  writeFileSync(tracked, 'staged content\n'); git('add', 'app/source file.ts');
  writeFileSync(tracked, 'unstaged content\n');
  writeFileSync(join(app, 'new\nfile'), 'untracked body stays private');
  writeFileSync(join(root, 'sibling.txt'), 'outside subtree');
  const index = readFileSync(join(root, '.git', 'index'));
  const result = await inspectWorkspace(app);
  assert.equal(result.workspace, 'app'); assert.equal(result.branch, 'inspection'); assert.match(result.commit, /^[a-f0-9]{8}$/);
  assert.deepEqual(result.files, [
    { path: 'source file.ts', index: 'M', worktree: 'M' },
    { path: 'new\nfile', index: '?', worktree: '?' },
  ]);
  assert.deepEqual(result.staged.sections, [{ file: 0, start: 0, end: result.staged.text.length }]);
  assert.match(result.staged.text, /\+staged content/); assert.match(result.working.text, /\+unstaged content/);
  assert.doesNotMatch(JSON.stringify(result), /untracked body|outside subtree|sibling\.txt/);
  assert.deepEqual(index, readFileSync(join(root, '.git', 'index')));
  writeFileSync(tracked, 'x'.repeat(50000));
  assert.equal((await inspectWorkspace(app)).working.truncated, true);
  git('checkout', '--detach', 'HEAD');
  assert.equal((await inspectWorkspace(app)).branch, null);
});

test('each selectable file maps to its own patch, including Git-quoted Unicode and control characters', async t => {
  const { root, git } = repository(t);
  for (const name of ['note 1', 'note "中"\t', 'note\n3']) writeFileSync(join(root, name), name.replace(/\s/g, '_') + '\n');
  git('add', '.');
  const { files, staged } = await inspectWorkspace(root);
  assert.equal(staged.sections.length, 3);
  for (const { file, start, end } of staged.sections) {
    const patch = staged.text.slice(start, end);
    assert.equal(patch.split('diff --git ').length, 2);
    assert.ok(patch.includes('+' + files[file].path.replace(/\s/g, '_') + '\n'));
  }
});

test('real Git reports an unborn branch, non-repository, and custom clean filter', async t => {
  const root = mkdtempSync(join(tmpdir(), 'loop-nongit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await assert.rejects(inspectWorkspace(root), /not_repository/);
  execFileSync('git', ['init', '-b', 'new-branch'], { cwd: root });
  const result = await inspectWorkspace(root);
  assert.equal(result.branch, 'new-branch'); assert.equal(result.commit, null); assert.deepEqual(result.files, []);
  execFileSync('git', ['config', 'filter.local.clean', 'cat'], { cwd: root });
  await assert.rejects(inspectWorkspace(root), /git_filters/);
});

test('normal Git-only CLI pairs without an agent and privately serves an explicit read', async t => {
  const { root } = repository(t);
  const marker = 'private-marker-for-this-reader';
  writeFileSync(join(root, 'app', 'source file.ts'), marker + '\n');
  const store = openStore(), hub = await harness({}, store); t.after(hub.close);
  const { owner, teammate, outsider, base } = await projectFixture(hub);
  const bridge = await owner.json(base + '/bridges', { name: 'Local Git' });
  const other = await teammate.json(base + '/bridges', { name: 'Team Git' });
  const path = base + '/changes/' + bridge.id;
  await owner.json(path, {}, 409);
  const child = spawn(process.execPath, [cli, '--origin', hub.origin, '--workspace', root, '--git-only'], {
    env: { ...process.env, LOOP_BRIDGE_TOKEN: bridge.token }, stdio: ['ignore', 'ignore', 'pipe'],
  });
  const exited = once(child, 'exit');
  t.after(async () => { if (child.exitCode === null && !child.signalCode) child.kill(); await exited; });
  for (let i = 0; i < 70 && !(await owner.json(base)).bridges[0].gitOnline; i++) await sleep(70);
  const project = await owner.json(base); assert.equal(project.bridges[0].gitOnline, true);
  assert.equal(project.bridges[0].online, false);
  assert.deepEqual((await teammate.json(base)).bridges.map(b => b.id), [other.id]);
  await teammate.json(path, {}, 404); await outsider.json(path, {}, 404);
  await owner.json(path, { path: 'sibling.txt' }, 400);
  await owner.json(path, {}, 403, { 'X-Forwarded-For': '203.0.113.1' });
  const snapshot = await owner.json(path, {});
  assert.match(snapshot.working.text, new RegExp(marker));
  assert.deepEqual((await hub.worker(other.token, 'git/poll')), {});
  assert.doesNotMatch(JSON.stringify(await owner.json(base)), new RegExp(marker));
  assert.doesNotMatch(JSON.stringify(await teammate.json(base)), new RegExp(marker));
  assert.doesNotMatch(store.read(state => JSON.stringify(state)), new RegExp(marker));
  await owner.json(base + '/bridges/' + bridge.id, {});
  await owner.json(path, {}, 404);
  await hub.worker(bridge.token, 'git/poll', {}, 401);
});

test('only the claimed bridge can complete a request and revocation invalidates an in-flight read', async t => {
  const hub = await harness(); t.after(hub.close);
  const { owner, teammate, base } = await projectFixture(hub);
  const bridge = await owner.json(base + '/bridges', { name: 'One' });
  const other = await teammate.json(base + '/bridges', { name: 'Two' });
  await hub.worker(bridge.token, 'git/poll');
  const path = base + '/changes/' + bridge.id;
  const reading = owner.send(path, {});
  let request;
  for (let i = 0; i < 15 && !request?.requestId; i++) {
    await sleep(10); request = await hub.worker(bridge.token, 'git/poll');
  }
  assert.ok(request.requestId);
  const body = { ...request, error: 'not_repository' };
  await hub.worker(other.token, 'git/result', body, 404); await owner.json(path, {}, 409);
  await hub.worker(bridge.token, 'git/result', body);
  assert.equal((await reading).status, 422);
  await hub.worker(bridge.token, 'git/result', body, 404);
  const revoked = owner.send(path, {});
  let next;
  for (let i = 0; i < 15 && !next?.requestId; i++) {
    await sleep(10); next = await hub.worker(bridge.token, 'git/poll');
  }
  assert.ok(next.requestId); await owner.json(base + '/bridges/' + bridge.id, {});
  await hub.worker(bridge.token, 'git/result', { ...next, error: 'git_unavailable' }, 401);
  assert.equal((await revoked).status, 404);
});
