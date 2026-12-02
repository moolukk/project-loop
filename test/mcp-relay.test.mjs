import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('relay negotiates a handshake version with both discovery-first and initialize-first clients', () => {
  const rpc = (id, method, params = {}) => JSON.stringify({jsonrpc: '2.0', id, method, params});
  const requests = [
    rpc(1, 'server/discover', {_meta: {'io.modelcontextprotocol/protocolVersion': '2026-07-28'}}),
    rpc(2, 'tools/list'),
    rpc(3, 'initialize', {protocolVersion: '2025-06-18'}),
    rpc(4, 'ping'),
    rpc(5, 'initialize', {protocolVersion: '2099-test'}),
    rpc(6, 'not/a/tool'),
  ];
  const relay = fileURLToPath(new URL('../bridge/mcp-relay.mjs', import.meta.url));
  const proc = spawnSync(process.execPath, [relay], {encoding: 'utf8', timeout: 10000, input: requests.join('\n')+'\n',
    env: {PL_MCP_RUN: 'test', PL_MCP_LEASE: 'test', PL_MCP_ORIGIN: 'http://127.0.0.1:3101'}});
  assert.equal(proc.status, 0, proc.stderr);
  const replies = proc.stdout.trim().split('\n').map(line => JSON.parse(line));
  const discovery = replies[0].result;
  assert.equal(discovery.resultType, 'complete');
  assert.ok(discovery.supportedVersions.includes('2025-06-18'));
  assert.equal(replies[1].error.code, -32002);
  assert.equal(replies[2].result.protocolVersion, '2025-06-18');
  assert.deepEqual(replies[3].result, {});
  assert.equal(replies[4].result.protocolVersion, discovery.supportedVersions[0]);
  assert.equal(replies[5].error.code, -32601);
});
