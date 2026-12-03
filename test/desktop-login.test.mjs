import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, projectFixture } from './harness.mjs';

test('local desktop handoff preserves the original project owner and consumes the link once', async t => {
  const hub = await harness();
  t.after(() => hub.close());
  const {owner, person, id, base} = await projectFixture(hub);
  const desktop = hub.browser();
  await desktop.json('/auth/desktop/link', {}, 401);
  await owner.json('/auth/desktop/link', {}, 403, {'X-Forwarded-For':'127.0.0.1'});
  const create = async () => new URL((await owner.json('/auth/desktop/link', {project:id})).url);
  const token = url => new URLSearchParams(url.hash.slice(1)).get('desktop');
  const old = await create();
  const url = await create();
  assert.equal(url.searchParams.get('project'), id);
  await desktop.json('/auth/desktop/consume', {ticket:token(old)}, 401);
  assert.equal((await desktop.json('/auth/desktop/consume', {ticket:token(url)})).person.id, person.id);
  assert.equal((await desktop.json(base)).ownerId, person.id);
  await desktop.json('/auth/desktop/consume', {ticket:token(url)}, 401);
  const revoked = await create();
  await owner.json('/auth/logout', {});
  await desktop.json('/auth/desktop/consume', {ticket:token(revoked)}, 401);
});
