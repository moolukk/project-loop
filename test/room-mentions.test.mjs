import test from 'node:test';
import assert from 'node:assert/strict';
import { roomAgentLabels, roomMention } from '../client/room-mentions.js';

const agent = (id,name,ownerId,extra = {}) => ({ id,name,ownerId,kind:'agent',...extra });
const codex = agent('codex-00000001','Codex','alex');
const scout = agent('scout-00000002','Scout','jo');

test('typed agent mentions accept Chinese punctuation, whitespace and composed names without changing the message body', () => {
  const body = '保留代码 ::after 和 cafe\u0301。';
  const preflight = agent('preflight','Codex QA','jo');
  for (const prefix of ['@Codex ', '@codex，', '＠CoDeX：', '@CODEX,\t', '@Codex\n', '@Codex、']) {
    assert.deepEqual(roomMention(prefix + body, '', [codex]),{targetId:codex.id,text:body});
  }
  assert.deepEqual(roomMention('@codex qa: '+body, '', [codex,preflight]),{targetId:preflight.id,text:body});
  const reviewer = agent('review','Café','alex');
  assert.deepEqual(roomMention('@Cafe\u0301，'+body,'',[reviewer]),{targetId:reviewer.id,text:body});
  for (const text of ['meet @Codex here','@codex.dev','@CodexBuilder 改一下','@Jo 你好']) {
    assert.deepEqual(roomMention(text,'',[codex,{id:'jo',name:'Jo',kind:'human'}]), {text,targetId:null});
  }
  assert.deepEqual(roomMention('@Codex，','',[codex]),{error:'empty'});
});

test('ambiguous recipients require a selection and matching typed prefixes are removed exactly once', () => {
  const twin = agent('second','CODEX','jo');
  const roster = [codex,twin,scout];
  assert.deepEqual(roomMention('@Codex，继续','',roster),{error:'ambiguous'});
  assert.deepEqual(roomMention('@Codex，继续',twin.id,roster),{text:'继续',targetId:twin.id});
  assert.deepEqual(roomMention('@Codex，继续',scout.id,roster),{error:'conflict'});
  assert.deepEqual(roomMention('继续',scout.id,roster),{text:'继续',targetId:scout.id});
  assert.deepEqual(roomMention('@Codex 继续','',[codex,{...twin,disabled:true}]),{text:'继续',targetId:codex.id});
  assert.deepEqual(roomMention('@Codex 继续','',[{...codex,example:true}]),{error:'unavailable'});
});

test('same-name agent labels distinguish owners and individual agents sharing an owner', () => {
  const twin = agent('agent-00000003','Codex','jo');
  const another = agent('agent-00000004','Codex','jo');
  const people = new Map([['alex',{name:'Alex'}],['jo',{name:'Jo'}]]);
  const labels = roomAgentLabels([codex,scout,twin],people,'alex','You');
  assert.equal(labels.get(codex.id),'Codex · You');
  assert.equal(labels.get(twin.id),'Codex · Jo');
  assert.equal(labels.get(scout.id),'Scout');
  const duplicates = roomAgentLabels([twin,another],people,'alex','You');
  assert.equal(duplicates.get(twin.id),'Codex · Jo · 00000003');
  assert.equal(duplicates.get(another.id),'Codex · Jo · 00000004');
});
