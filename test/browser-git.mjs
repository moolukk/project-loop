import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { harness } from './harness.mjs';

const root = mkdtempSync(join(tmpdir(), 'loop-browser-git-'));
const workspace = join(root, 'launch-studio');
const repository = fileURLToPath(new URL('../', import.meta.url));
const screenshot = join(repository, 'docs/images/workbench.png');
const put = (name, contents) => writeFileSync(join(workspace, name), contents);
function git(...args) {
  execFileSync('git', ['-c', 'core.hooksPath=' + devNull, ...args], {
    cwd: workspace, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull }, stdio: 'pipe',
  });
}

const inviteBase = [
  'type Invite = { room: string; expiresAt: number };', '',
  'export function accept(invite: Invite) {',
  '  return { room: invite.room };',
  '}', '',
].join('\n');
const inviteStaged = inviteBase.replace('accept(invite: Invite)', 'accept(invite: Invite | null)').replace(
  '  return { room:', '  if (!invite) return { error: "missing_invite" };\n  return { room:');
const inviteWorking = inviteStaged.replace('  return { room:', [
  '  if (Date.now() >= invite.expiresAt) {',
  '    return { error: "expired_invite" };',
  '  }', '', '  return { room:',
].join('\n'));
const secretUntracked = 'Fixture body must stay outside the inspector.';
const errors = [];
let hub, browser, child, exited;
try {
  for (const dir of ['src', 'docs', 'tests']) mkdirSync(join(workspace, dir), { recursive: true });
  git('init', '-b', 'feature/room-invites');
  put('src/invites.ts', inviteBase); put('docs/invitations.md', '# Invitations\n');
  git('add', '.'); git('-c', 'user.name=Project Loop', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Add invite entry point');
  put('src/invites.ts', inviteStaged); git('add', 'src/invites.ts');
  put('src/invites.ts', inviteWorking);
  put('docs/invitations.md', '# Invitations\n\nAn expired invite should offer a new room code.\n');
  put('tests/invites.test.ts', secretUntracked);

  hub = await harness();
  browser = await chromium.launch({ channel: process.env.LOOP_BROWSER_CHANNEL || 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 }, locale: 'en', colorScheme: 'light' });
  page.setDefaultTimeout(12_000);
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const patch = page.getByLabel('Unified diff', { exact: true });
  const file = name => page.getByRole('button', { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
  async function contains(text) { await patch.getByText(text, { exact: false }).waitFor(); }

  await page.goto(hub.origin);
  await page.getByLabel('Demo profile').fill('Alex');
  await page.getByLabel('Include the sample project').check();
  await button('Enter demo').click();
  await button('Changes').click();
  await button('Pair a bridge').click();
  const dialog = page.getByRole('dialog', { name: 'Connect a repository' });
  assert.ok(await dialog.getByLabel('Git only · no agent required').isChecked());
  await dialog.getByRole('button', { name: 'Create pairing command' }).click();
  const command = await dialog.locator('.terminal-code').innerText();
  assert.ok(command.includes('--git-only'));
  const token = /LOOP_BRIDGE_TOKEN=([\w-]+)/.exec(command)?.[1];
  assert.ok(token, 'Pairing dialog issued a bridge token');
  child = spawn(process.execPath, [join(repository, 'bridge/index.mjs'), '--origin', hub.origin, '--git-only', '--workspace', workspace], {
    cwd: repository, env: { ...process.env, LOOP_BRIDGE_TOKEN: token }, stdio: 'ignore',
  });
  exited = once(child, 'exit');
  await dialog.getByText(/Repository connected/).waitFor();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await button('Read changes').click();
  await page.getByText('feature/room-invites', { exact: true }).waitFor();
  await file('src/invites.ts').click();
  await contains('expired_invite');
  assert.ok(!(await patch.innerText()).includes('offer a new room code'));
  if (process.env.LOOP_CAPTURE_WORKBENCH === '1') {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: screenshot, animations: 'disabled' });
  }

  await button('Staged 1').click();
  await file('src/invites.ts').click();
  await contains('+  if (!invite)');
  assert.ok(!(await patch.innerText()).includes('expired_invite'));
  await button('Working tree 3').click();
  await file('tests/invites.test.ts').click();
  await page.getByText(/Untracked file\. Stage it locally/).waitFor();
  assert.ok(!(await page.locator('body').innerText()).includes(secretUntracked));
  await file('docs/invitations.md').click(); await contains('offer a new room code');

  put('docs/invitations.md', '# Invitations\n\nRequest a fresh invite from the room owner.\n');
  await button('Refresh').click(); await contains('fresh invite from the room owner');
  await page.setViewportSize({ width: 390, height: 844 });
  await file('src/invites.ts').click(); await contains('expired_invite');
  const geometry = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth, viewport: innerWidth,
    list: document.querySelector('.changes-index').getBoundingClientRect().bottom,
    diff: document.querySelector('.changes-diff').getBoundingClientRect().top,
  }));
  assert.ok(geometry.width <= geometry.viewport, 'Phone page has no horizontal overflow');
  assert.ok(geometry.diff >= geometry.list - 1, 'Phone diff stacks below its file list');
  assert.deepEqual(errors, []);
  console.log('Git browser passed: Git-only pairing from the UI, real branch and selectable staged/working patches, refresh, untracked privacy, mobile layout.');
} finally {
  if (child && child.exitCode === null && !child.signalCode) child.kill();
  if (exited) await exited;
  await browser?.close();
  await hub?.close();
  rmSync(root, { recursive: true, force: true });
}
