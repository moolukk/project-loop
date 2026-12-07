import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { harness, projectFixture } from './harness.mjs';

const hub = await harness(), browser = await chromium.launch({channel:process.env.LOOP_BROWSER_CHANNEL || 'chrome'});
const context = await browser.newContext({viewport:{width:960,height:720}});
try {
  const {owner, teammate, id, base} = await projectFixture(hub, 'Stage rehearsal');
  const post = text => teammate.json(base+'/room', {text, clientId:crypto.randomUUID()});
  for (let i=0;i<24;i++) await post('Rehearsal note '+i);
  const origin = (await owner.json(base)).roomMessages[3];
  await context.addCookies([...owner.cookies].map(([name,value])=>({name,value,url:hub.origin})));
  const page=await context.newPage();
  await page.goto(hub.origin+'/?project='+id+'&view=room#message='+encodeURIComponent(origin.id));
  const log=page.getByRole('log'), jump=page.getByRole('button',{name:/Jump to latest messages/});
  const source=log.locator('article[data-linked=true]');
  await source.getByText(origin.text,{exact:true}).waitFor();
  const originalY=await source.evaluate(el=>el.getBoundingClientRect().top);
  assert.equal(await jump.count(),0);

  await post('The sound engineer is ready.');
  await log.getByText('The sound engineer is ready.',{exact:true}).waitFor({state:'attached'});
  await page.getByRole('button',{name:'Jump to latest messages · 1 new'}).waitFor();
  await post('The stage manager is ready.');
  await page.getByRole('button',{name:'Jump to latest messages · 2 new'}).waitFor();
  assert.ok(Math.abs(await source.evaluate(el=>el.getBoundingClientRect().top)-originalY)<2);
  await jump.focus();
  await page.keyboard.press('Enter');
  await jump.waitFor({state:'hidden'});
  assert.equal(new URL(page.url()).hash,'');
  assert.ok(await log.locator('article').last().evaluate(el=>el===document.activeElement));
  await post('Cue the lights.');
  await log.getByText('Cue the lights.',{exact:true}).waitFor({state:'attached'});
  await page.waitForFunction(()=>{const log=document.querySelector('.room-log');return log.scrollHeight-log.clientHeight-log.scrollTop<3;});
  assert.equal(await jump.count(),0);

  const field=page.getByLabel('Room message',{exact:true});
  await field.fill('联调\n从蓝色幕布开始。');
  await page.reload();
  assert.equal(await field.inputValue(),'联调\n从蓝色幕布开始。');
  const ids=[];
  await page.route('**'+base+'/room',async route=>{
    if(route.request().method()!=='POST')return route.continue();
    ids.push(route.request().postDataJSON().clientId);
    if(ids.length===1){assert.ok((await route.fetch()).ok());return route.abort('connectionreset');}
    return route.continue();
  });
  await field.press('Control+Enter');
  await log.getByText(/从蓝色幕布开始/).waitFor();
  await page.waitForFunction(()=>!document.querySelector('.room-composer textarea').disabled);
  assert.equal(await field.inputValue(),'联调\n从蓝色幕布开始。');
  await field.press('Control+Enter');
  await page.waitForFunction(()=>!document.querySelector('.room-composer textarea').value);
  assert.equal(ids.length,2);assert.equal(ids[0],ids[1]);
  assert.equal((await teammate.json(base)).roomMessages.filter(m=>m.text==='联调\n从蓝色幕布开始。').length,1);
  console.log('Reading an original stays in place while teammates post. Keyboard catch-up, live following, private draft recovery and retry after lost acknowledgement passed.');
} finally {
  await browser.close();
  await hub.close();
}

