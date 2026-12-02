import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { localCatalog } from './fixtures/managed-mcp.mjs';
import { harness, projectFixture } from './harness.mjs';

const hub = await harness();
const upstream = localCatalog();
await once(upstream, 'listening');
const endpoint = 'http://127.0.0.1:' + upstream.address().port + '/mcp';
let browser;
try {
  const {owner, teammate, base} = await projectFixture(hub);
  for (const [name, provider] of [['Stats agent', 'codex'], ['Match analyst', 'antigravity']]) {
    const bridge = await owner.json(base + '/bridges', {name, provider});
    const threadId = 'fixture-' + provider;
    await hub.worker(bridge.token, 'heartbeat', {provider, managedMcp: true, candidates: [{id: threadId, title: name}]});
    await owner.json(base + '/agents', {bridgeId: bridge.id, threadId, name});
  }
  browser = await chromium.launch({channel: process.env.LOOP_BROWSER_CHANNEL || 'chrome'});
  const context = await browser.newContext({viewport: {width: 1150, height: 800}});
  await context.addCookies([...owner.cookies].map(([name,value]) => ({name,value,url:hub.origin})));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const button = name => page.getByRole('button', {name, exact: true});
  await page.goto(hub.origin);
  await button('Workbench').click();
  await button('Connect agent').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Agent provider').selectOption('custom-local-model');
  await dialog.getByRole('button', {name:'Create pairing token'}).click();
  await dialog.getByText('node examples/local-model.mjs', {exact:false}).waitFor();
  assert.equal(await dialog.getByLabel('Connector token').getAttribute('type'), 'password');
  await page.keyboard.press('Escape');
  await button('Tools').click();
  await button('Add server').click();
  await page.getByText('Connect a command-based MCP (stdio)').click();
  await page.getByText('node scripts/share-mcp.mjs', {exact:false}).waitFor();
  await page.getByLabel('Display name').fill('Tournament board');
  await page.getByLabel('Local server URL').fill(endpoint);
  await button('Read tool list').click();
  await page.getByRole('checkbox', {name: 'get_score', exact: true}).check();
  assert.equal(await page.getByRole('checkbox', {name: /delete_score/}).count(), 0);
  for (const name of [/Stats agent/, /Match analyst/]) {
    const checkbox = page.getByRole('checkbox', {name});
    assert.ok(!await checkbox.isChecked());
    await checkbox.check();
  }
  await button('Save access').click();
  await button('Edit Tournament board').waitFor();
  const list = await owner.json(base + '/tools');
  assert.equal(list.servers[0].agentIds.length, 2);
  assert.deepEqual(list.servers[0].tools, ['get_score']);
  assert.deepEqual((await teammate.json(base + '/tools')).servers, []);
  await button('中文').click();
  await page.setViewportSize({width: 390, height: 844});
  await button('编辑 Tournament board').click();
  await page.getByRole('checkbox', {name: /Stats agent/}).uncheck();
  await button('保存授权').click();
  await button('编辑 Tournament board').click();
  assert.ok(await page.getByRole('checkbox', {name: /Match analyst/}).isChecked());
  assert.ok(!await page.getByRole('checkbox', {name: /Stats agent/}).isChecked());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button('移除服务').click();
  await button('确认移除').click();
  await page.getByText('尚未连接工具服务。').waitFor();
  assert.deepEqual((await owner.json(base + '/tools')).servers, []);
  assert.deepEqual(errors, []);
  console.log('Tools browser passed: English discovery, explicit grants to two fixture bridges, teammate privacy, Chinese mobile edit/revoke/remove.');
} finally {
  await browser?.close();
  await new Promise(resolve => upstream.close(resolve));
  await hub.close();
}
