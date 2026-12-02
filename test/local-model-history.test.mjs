import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openHistory } from '../examples/model-history.mjs';

test('interrupted deliveries are reconciled separately from retained model context', async t => {
  const root = await mkdtemp(join(tmpdir(), 'loop-history-'));
  const previous = process.env.LOOP_MODEL_STATE_DIR;
  process.env.LOOP_MODEL_STATE_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.LOOP_MODEL_STATE_DIR;
    else process.env.LOOP_MODEL_STATE_DIR = previous;
    await rm(root, {recursive:true, force:true});
  });
  const key = randomBytes(32), session = randomUUID(), scope = 'pair-test';
  let store = openHistory(scope, key);
  const stage = n => {
    const job = {runId:'run-' + n, lease: 'lease-' + n, prompt:'query-' + n};
    return store.stage(job, session, {summary:'reply-' + n});
  };
  store.create(session);
  for (let n = 0; n < 14; n++) stage(n)(true);
  stage(14);
  stage(15);
  assert.equal(store.read(session).at(-1).content, 'reply-13');
  store.close();
  store = openHistory(scope, key);
  try {
    const sent = [];
    await store.recover(async (receipt, result) => {
      sent.push(receipt.runId);
      assert.equal(result.summary, receipt.runId.replace('run-', 'reply-'));
      assert.equal(receipt.lease, receipt.runId.replace('run-', 'lease-'));
      return receipt.runId === 'run-14';
    });
    assert.deepEqual(sent, ['run-14', 'run-15']);
    await store.recover(async () => assert.fail('completed recovery ran again'));
    const messages = store.read(session);
    assert.equal(messages.length, 24);
    assert.equal(messages[0].content, 'query-3');
    assert.equal(messages.at(-1).content, 'reply-14');
    if (process.platform !== 'win32') {
      assert.equal((await stat(join(root, scope))).mode & 0o777, 0o700);
      assert.equal((await stat(join(root, scope, 'sessions.sqlite'))).mode & 0o777, 0o600);
    }
  } finally { store.close(); }
});
