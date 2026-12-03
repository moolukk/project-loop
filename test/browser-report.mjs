import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import testnet from 'hyperdht/testnet.js';
import { harness } from './harness.mjs';

const network = await testnet(3);
const peerOptions = {tickMs:80, bootstrap:network.bootstrap};
const [studio, team] = await Promise.all([harness({peerOptions}), harness({peerOptions})]);
const errors = [];
let browser;
const button = (page, name) => page.getByRole('button', {name, exact:true});

async function workbench(hub, identity) {
  const context = await browser.newContext({viewport:{width:1150,height:800}});
  await context.addCookies([...identity.cookies].map(([name,value]) => ({name,value,url:hub.origin})));
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(hub.origin);
  await button(page,'Workbench').click();
  return page;
}

try {
  const alice = studio.browser(), bob = team.browser();
  await Promise.all([alice.demo('Lin'),bob.demo('Chris')]);
  const {id} = await alice.json('/api/projects', {name:'Weekend competition'});
  const base = '/api/projects/' + id;
  await bob.json('/api/peer-join', await alice.json(base + '/devices', {}));
  const title = 'Verify tournament scoring';
  await bob.json(base + '/tasks', {title, brief:'Local notes on the judging fixture'});
  const agentName = 'Scoring assistant';
  const bridge = await alice.json(base + '/bridges', {provider:'codex',name:agentName});
  const threadId = 'scoring-ide-fixture';
  await studio.worker(bridge.token,'heartbeat',{provider:'codex',candidates:[{id:threadId,title:agentName}]});
  const agent = await alice.json(base + '/agents', {bridgeId:bridge.id,threadId,name:agentName});

  browser = await chromium.launch({channel:process.env.LOOP_BROWSER_CHANNEL || 'chrome'});
  const [home, peer] = await Promise.all([workbench(studio,alice),workbench(team,bob)]);
  const peerBoard = peer.getByRole('list').filter({has:button(peer, title)});
  await button(peer,title).click();
  await button(peer,'Share task title and status with room').click();
  await button(peer,'Shared in room').waitFor();
  await button(peer,'Workbench').click();
  assert.equal(await peerBoard.getByRole('button',{name:title,exact:true}).count(),1);
  await button(home,title).click();
  await home.getByRole('heading',{name:title}).waitFor();
  assert.equal(await home.getByText('Local notes on the judging fixture').count(),0);
  assert.equal(await button(home,'Accept task').count(),0);

  const settings = home.getByRole('dialog');
  const agentButton = home.getByRole('button',{name:new RegExp(agentName)});
  await agentButton.click();
  await settings.getByText('IDE progress reports',{exact:true}).click();
  await settings.getByLabel('Reporting scope').selectOption({label:title});
  await button(settings,'Enable reporting').click();
  const keyField = settings.getByLabel('Reporting key',{exact:true});
  assert.equal(await keyField.getAttribute('type'),'password');
  const oldKey = await keyField.inputValue();
  const installerPath = fileURLToPath(new URL('../scripts/install-reporter.mjs', import.meta.url));
  const command = await settings.locator('.report-command code').textContent();
  const quotedPath = "'" + (process.platform === 'win32'
    ? installerPath.replace(/['\u2018\u2019\u201a\u201b]/gu, quote => quote + quote)
    : installerPath.replaceAll("'", "'\\''")) + "'";
  assert.equal(command, `node ${quotedPath} --workspace . --profile '${agent.id}' --origin '${studio.origin}'`);
  assert.ok(!command.includes(oldKey));
  await settings.getByText(/Reload the project’s MCP tools/).waitFor();
  await button(settings,'Replace reporting key').click();
  await home.waitForFunction(previous => {
    const input = document.querySelector('.report-install input');
    return input?.value && input.value !== previous;
  },oldKey);
  const key = await keyField.inputValue();
  await studio.worker(oldKey,'report/context',{},401);
  const context = await studio.worker(key,'report/context');
  assert.deepEqual(context.tasks.map(task => task.title),[title]);
  assert.ok(!JSON.stringify(context).includes('install-reporter.mjs'));
  assert.ok(!JSON.stringify(await bob.json(base)).includes('install-reporter.mjs'));
  const teammate = context.teammates.find(person => person.name === 'Chris');
  assert.ok(teammate);
  await home.keyboard.press('Escape');
  await button(home,'Workbench').click();
  await peer.goto('about:blank');
  const blocker = 'Which tie-break rule applies to the final round?';
  await studio.worker(key,'report/publish',{eventId:randomUUID(),kind:'blocked',text:blocker,mentionIds:[teammate.id]});
  await button(home,title).getByText('Blocked').waitFor();
  assert.equal(await button(home,'Mentions').count(),0);
  await button(home,'Project room').click();
  const ownMessage = home.locator('article').filter({hasText:blocker});
  assert.equal(await ownMessage.getAttribute('data-side'),'mine');
  await ownMessage.getByText('@Chris').waitFor();
  await button(home,'Workbench').click();
  await peer.goto(team.origin);
  await button(peer,title).getByText('Blocked').waitFor();
  const mentions = button(peer,'Mentions');
  await mentions.waitFor();
  assert.equal(await mentions.getAttribute('title'),'1 unread mentions');
  await mentions.click();
  await peer.getByRole('button',{name:new RegExp(blocker.replace('?','\\?'))}).click();
  const reply = peer.locator('article[data-linked="true"]');
  await reply.getByText(blocker).waitFor();
  assert.equal(await reply.getAttribute('data-side'),'theirs');
  assert.equal(await reply.getAttribute('data-author'),'agent');
  assert.equal(await reply.locator('[data-personal]').textContent(),'@you');
  assert.ok(await reply.evaluate(node => node === document.activeElement));
  await peer.reload();
  await reply.getByText(blocker).waitFor();
  await peer.waitForFunction(() => document.querySelector('.mentions-tab')?.title === 'Mentions');
  await button(reply,title).click();
  await peer.getByRole('heading',{name:title}).waitFor();
  await peer.getByText(blocker).waitFor();
  await studio.worker(key,'report/publish',{eventId:randomUUID(),kind:'ready',text:'Tie-break decision recorded.'});
  await peer.locator('.status-line').getByText('In review').waitFor();
  await button(home,title).getByText('In review').waitFor();
  await button(peer,'Accept task').click();
  await button(home,title).getByText('Accepted').waitFor();
  await button(peer,'Reopen').click();
  await button(home,title).getByText('Open').waitFor();
  await peer.locator('.status-line').getByText('Open').waitFor();
  await button(peer,'中文').click();
  await button(peer,'提到我').click();
  await peer.getByText(blocker).waitFor();
  await peer.setViewportSize({width:390,height:844});
  assert.ok(await peer.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await peer.locator('.mentions-panel button').click();
  await peer.locator('[data-linked=true]').getByText('@你').waitFor();
  await agentButton.click();
  await settings.getByText('IDE progress reports',{exact:true}).click();
  await button(settings,'Revoke access').click();
  await button(settings,'Enable reporting').waitFor();
  await studio.worker(key,'report/context',{},401);
  assert.deepEqual(errors, []);
  console.log('Report browser passed: two independent workbenches, explicit share, scoped grant/rotation/revocation, offline recipient, attributed mentions, task review and reopening, Chinese mobile navigation.');
} finally {
  await browser?.close();
  await Promise.all([studio.close(),team.close()]);
  await network.destroy();
}
