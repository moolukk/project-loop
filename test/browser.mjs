import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import testnet from 'hyperdht/testnet.js';
import { harness } from './harness.mjs';

// Exercise two signed-in people at the same time, including fresh-page navigation.
const net = await testnet(3);
const deviceOptions = { peerOptions: { bootstrap: net.bootstrap } };
const hub = await harness(deviceOptions);
const remoteHub = await harness(deviceOptions);
const browser = await chromium.launch({ channel: process.env.LOOP_BROWSER_CHANNEL || 'chrome' });
const leadContext = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const writerContext = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const lead = await leadContext.newPage();
const writer = await writerContext.newPage();
const errors = [];
for (const page of [lead, writer]) page.on('pageerror', error => errors.push(error.message));
const button = (page, name) => page.getByRole('button', { name, exact: true });
const dialog = page => page.getByRole('dialog');
const headed = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor();

async function checkMessageSide(page, text, side) {
  const bubble = page.getByRole('log').locator('.message-bubble').filter({has: page.getByText(text, {exact:true})});
  await bubble.waitFor();
  const actual = await bubble.evaluate(el => {
    const room = el.closest('[role="log"]').getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return box.left - room.left < room.right - box.right ? 'left' : 'right';
  });
  assert.equal(actual, side, text);
}

async function signIn(page, name) {
  await page.locator('#demo-name').fill(name);
  await page.getByRole('checkbox').uncheck();
  await button(page, '进入演示').click();
}

async function textForm(page, fields, submit) {
  const modal = dialog(page);
  for (const [name, value] of Object.entries(fields)) await modal.locator('[name="' + name + '"]').fill(value);
  await button(modal, submit).click();
  await modal.waitFor({ state: 'hidden' });
}

try {
  await lead.goto(hub.origin);
  await signIn(lead, '产品负责人');
  await button(lead.locator('main'), '创建项目').click();
  await textForm(lead, { name: '通勤记事', description: '在断网时保存记录，回到线上继续编辑。' }, '创建项目');
  await headed(lead, '通勤记事');
  await button(lead.locator('main'), '新建任务').click();
  await textForm(lead, { title: '制定离线草稿验收标准', brief: '整理通勤者访谈中的断网场景', acceptance: '有可执行的步骤和预期结果' }, '创建任务');
  const taskUrl = lead.url();
  assert.ok(new URL(taskUrl).searchParams.get('task'));
  await button(lead, '展开项目成员').click();
  await button(dialog(lead), '邀请成员').click();
  await dialog(lead).getByText('同一工作台的邀请链接').click();
  await button(dialog(lead), '生成邀请链接').click();
  const invitation = await dialog(lead).getByLabel('项目邀请链接').inputValue();
  await button(dialog(lead), '关闭').click();
  await writer.goto(invitation);
  await signIn(writer, '研究员');
  await headed(writer, '群会话');
  await writer.getByLabel('群消息', {exact:true}).fill('大家好，我来整理离线访谈。');
  await button(writer,'发送').click();
  await button(lead,'项目概览').click();
  await button(lead,'进入群会话').click();
  await lead.getByRole('log').getByText('大家好，我来整理离线访谈。').waitFor();
  await lead.getByLabel('群消息',{exact:true}).fill('收到，访谈材料可以放到任务里。');
  await button(lead,'发送').click();
  await writer.getByRole('log').getByText('收到，访谈材料可以放到任务里。').waitFor();
  for (const [page, mine, theirs] of [[lead, '收到，访谈材料可以放到任务里。', '大家好，我来整理离线访谈。'], [writer, '大家好，我来整理离线访谈。', '收到，访谈材料可以放到任务里。']]) {
    await checkMessageSide(page, mine, 'right');
    await checkMessageSide(page, theirs, 'left');
  }
  await writer.reload();
  await headed(writer, '群会话');
  await writer.getByRole('log').getByText('大家好，我来整理离线访谈。').waitFor();
  await button(writer,'项目概览').click();
  await headed(writer, '通勤记事');
  await button(writer.locator('main'), '制定离线草稿验收标准').click();
  await button(writer, '接手任务').click();
  await writer.getByText('负责人 · 研究员').waitFor();
  await button(writer, '提交交付物').click();
  await dialog(writer).getByLabel('仅作为参考材料，无需验收').check();
  await textForm(writer, {title:'地铁访谈', content:'进隧道后我写的三行字消失了。'}, '提交交付物');
  await writer.getByLabel('任务消息').fill('恢复网络后只提交一次。');
  await button(writer, '发送').click();
  await writer.getByRole('tabpanel').getByText('恢复网络后只提交一次。').waitFor();
  await writer.getByLabel('任务消息').fill('明天补第二份访谈');
  await writer.reload();
  await headed(writer, '制定离线草稿验收标准');
  assert.equal(await writer.getByLabel('任务消息').inputValue(), '明天补第二份访谈');
  await button(writer, '项目概览').click();
  await button(writer, '我负责').click();
  await button(writer.locator('.task-list'), '制定离线草稿验收标准').waitFor();
  assert.equal(await writer.locator('.task-phase').innerText(), '进行中');
  await button(lead, '展开项目成员').click();
  await button(dialog(lead), '接入 Agent').click();
  await dialog(lead).getByLabel('Agent 工具').selectOption('antigravity');
  const ideSession = crypto.randomUUID();
  await dialog(lead).getByLabel(/指定 IDE 会话 ID/).fill(ideSession);
  await button(dialog(lead), '生成配对指令').click();
  const desktopCommand = await dialog(lead).locator('.terminal-code').innerText();
  assert.ok(desktopCommand.includes('--provider antigravity --session-id ' + ideSession));
  const desktopToken = desktopCommand.match(/LOOP_BRIDGE_TOKEN=([\w-]+)/)[1];
  await hub.worker(desktopToken, 'heartbeat', { provider: 'antigravity', candidates: [
    {id: ideSession, title: '桌面讨论', updatedAt: new Date().toISOString()},
  ] });
  await dialog(lead).getByLabel('本地会话').selectOption(ideSession);
  await dialog(lead).getByLabel('Agent 名称').fill('Antigravity');
  await button(dialog(lead), '加入项目').click();
  await button(lead, '展开项目成员').click();
  await lead.locator('.member-row').filter({hasText:'Antigravity 桌面会话'}).waitFor();
  await button(dialog(lead), '接入 Agent').click();
  await button(dialog(lead), '生成配对指令').click();
  const command = await dialog(lead).locator('.terminal-code').innerText();
  const token = command.match(/LOOP_BRIDGE_TOKEN=([\w-]+)/)[1];
  await hub.worker(token, 'heartbeat', {candidates: [{id: crypto.randomUUID(), title: '已有的 Codex 会话'}]});
  await dialog(lead).getByLabel('本地会话').waitFor();
  assert.equal(await dialog(lead).getByLabel('会话来源').inputValue(), 'existing');
  assert.ok(await button(dialog(lead), '加入项目').isDisabled());
  await dialog(lead).getByLabel('会话来源').selectOption('new');
  await dialog(lead).getByLabel('Agent 名称').fill('质检员');
  await button(dialog(lead), '加入项目').click();
  await button(lead, '展开项目成员').click();
  await lead.locator('.member-row').filter({hasText:'质检员'}).click();
  await dialog(lead).getByLabel('允许 研究员 发起请求').check();
  await button(dialog(lead), '关闭').click();

  await button(writer,'群会话').click();
  await writer.getByLabel('群内唤醒 Agent').selectOption({label:'质检员'});
  await writer.getByLabel('群消息',{exact:true}).fill('总结一下刚才群里说了什么');
  await button(writer,'发送').click();
  await writer.getByRole('log').getByText('等待回复',{exact:true}).waitFor();
  const roomJob = await hub.worker(token,'claim');
  assert.ok(roomJob.roomMessages.some(m=>m.author==='产品负责人' && m.text.includes('收到')));
  await hub.worker(token,'finish',{runId:roomJob.runId,lease:roomJob.lease,summary:'访谈材料将放在任务里。'});
  await button(lead,'群会话').click();
  await lead.getByRole('log').getByText('访谈材料将放在任务里。',{exact:true}).waitFor();
  await checkMessageSide(lead, '访谈材料将放在任务里。', 'right');
  await checkMessageSide(writer, '访谈材料将放在任务里。', 'left');
  await writer.goto(taskUrl);
  await writer.getByLabel('选择请求对象').selectOption({ label: '唤醒 质检员' });
  await writer.getByLabel('引用交付物').selectOption({ index: 1 });
  await writer.getByLabel('任务消息').fill('用这份访谈整理验收条件');
  await button(writer, '发送请求').click();
  await writer.locator('.run-card').getByText('等待执行', { exact: true }).waitFor();
  const job = await hub.worker(token, 'claim');
  assert.equal(job.materials.artifact.content, '进隧道后我写的三行字消失了。');
  assert.equal(job.materials.notes[0].text, '恢复网络后只提交一次。');
  await hub.worker(token, 'finish', {runId:job.runId, lease:job.lease, title:'离线草稿验收清单', summary:'补齐断网、重连两种场景。', content:'断网后记录三行，重启恢复原文。重连后重复点击，服务端仅接收一次。'});
  await button(lead, '项目概览').click();
  await button(lead, '待验收').click();
  await button(lead.locator('.task-list'), '制定离线草稿验收标准').waitFor();
  await button(lead, '离线草稿验收清单').click();
  await dialog(lead).getByText('断网后记录三行', {exact:false}).waitFor();
  await button(dialog(lead), '关闭').click();
  await button(lead.locator('.task-list'), '制定离线草稿验收标准').click();
  await button(lead, '验收任务').click();
  await lead.locator('.review-by').getByText('产品负责人 已验收', {exact:false}).waitFor();
  // A phone-sized participant can still find the overview and members.
  await writer.emulateMedia({ colorScheme: 'dark' });
  await writer.setViewportSize({ width: 390, height: 844 });
  await button(writer, '项目概览').click();
  await headed(writer, '通勤记事');
  await button(writer, '展开项目成员').click();
  await headed(writer, '项目成员');
  assert.ok(await writer.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await writer.keyboard.press('Escape');
  await button(writer, '活动记录').click();
  await headed(writer, '活动记录');
  await button(writer, '切换或创建项目').click();
  await button(dialog(writer), '通勤记事').click();
  await headed(writer, '通勤记事');
  await button(writer, '我的账户').click();
  await dialog(writer).getByText('研究员').waitFor();
  await writer.keyboard.press('Escape');
  const remoteContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const remote = await remoteContext.newPage();
  remote.on('pageerror', error => errors.push(error.message));
  await button(lead, '群会话').click();
  await button(lead, '邀请队友').click();
  await button(dialog(lead), '生成群码').click();
  const code = await dialog(lead).getByLabel('跨设备群码').inputValue();
  await lead.keyboard.press('Escape');
  await remote.goto(remoteHub.origin);
  await signIn(remote, '另一台电脑');
  await button(remote, '输入群码').click();
  await textForm(remote, { code }, '加入群会话');
  await headed(remote, '群会话');
  assert.equal(new URL(remote.url()).searchParams.get('project'), new URL(lead.url()).searchParams.get('project'));
  await remote.getByLabel('群消息', { exact:true }).fill('我从自己的工作台进群了。');
  await button(remote, '发送').click();
  await lead.getByRole('log').getByText('我从自己的工作台进群了。').waitFor();
  await remote.getByRole('log').getByText('大家好，我来整理离线访谈。').waitFor();
  await checkMessageSide(remote, '我从自己的工作台进群了。', 'right');
  await checkMessageSide(remote, '访谈材料将放在任务里。', 'left');
  assert.ok(await remote.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log('Browser passed: two separate participants, invite, task ownership, shared sources, refresh and draft recovery, wake grant, human review, narrow screen.');
} finally {
  await browser.close();
  await Promise.all([hub.close(), remoteHub.close()]);
  await net.destroy();
}
