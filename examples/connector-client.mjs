import { createHash, createHmac } from 'node:crypto';
import * as http from 'node:http';
import * as https from 'node:https';
import { setTimeout as delay } from 'node:timers/promises';

export async function jsonRequest(url, body, { token, signal = AbortSignal.timeout(30_000), limit = 512_000 } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  const transport = url.protocol === 'http:' ? http : https;
  const response = await new Promise((resolve, reject) => {
    const req = transport.request(url, { method: 'POST', agent: false, headers, signal }, resolve);
    req.once('error', reject);
    req.end(JSON.stringify(body));
  });
  if (response.statusCode < 200 || response.statusCode >= 300) {
    response.destroy();
    throw Object.assign(Error('HTTP ' + response.statusCode), {status: response.statusCode});
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > limit) throw Error('Response is too large.');
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw Error('Invalid JSON response.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected a JSON object.');
  return value;
}

export async function readToken(prompt = 'Paste the pairing token and press Enter: ') {
  const terminal = process.stdin.isTTY;
  const wasRaw = process.stdin.isRaw;
  if (terminal) {
    process.stderr.write(prompt);
    process.stdin.setRawMode(true);
  }
  try {
    let input = '';
    for await (const chunk of process.stdin.iterator({destroyOnReturn:false})) {
      input += chunk;
      if (input.length > 256 || /[\x03\x04]/.test(input)) throw Error('Pairing input cancelled.');
      if (terminal && /[\r\n]/.test(input)) break;
    }
    return input.trim();
  } finally {
    if (terminal) {
      process.stdin.setRawMode(Boolean(wasRaw));
      process.stdin.pause();
      process.stderr.write('\n');
    }
  }
}

export async function openConnector({stdinOnly = false, workbench = process.env.LOOP_ORIGIN || 'http://127.0.0.1:4738'} = {}) {
  const origin = new URL(workbench);
  if (!['http:', 'https:'].includes(origin.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) ||
    origin.username || origin.password || origin.href !== origin.origin + '/') throw Error('Use the local workbench URL.');
  const token = (!stdinOnly && process.env.LOOP_BRIDGE_TOKEN) || await readToken();
  if (!/^[\w-]{20,100}$/.test(token)) throw Error('Invalid pairing token.');
  const post = (action, body, key = token) => jsonRequest(new URL('/worker/' + action, origin), body, {token: key});
  const pairingId = createHash('sha256').update(origin.origin + '\0' + token).digest('hex');

  async function finish(receipt, result) {
    for (let attempt = 0; ; attempt++) {
      try { await post('finish', {...receipt, ...result}); return true; }
      catch (error) {
        if (error.status === 409 || error.status === 404) return false;
        if (attempt >= 2 || (error.status && error.status < 500)) throw error;
        await delay(500 * (attempt + 1));
      }
    }
  }

  async function serve(catalog, handle) {
    await post('heartbeat', catalog);
    const timer = setInterval(() => post('heartbeat', {}).catch(() => {}), 5000);
    try {
      for (;;) {
        const job = await post('claim', {});
        if (!job.runId) { await delay(600); continue; }
        if (typeof job.runId !== 'string' || !/^[\w-]{1,100}$/.test(job.runId) ||
          typeof job.lease !== 'string' || !/^[\w-]{20,100}$/.test(job.lease)) throw Error('Invalid job receipt.');
        const receipt = { runId: job.runId, lease: job.lease };
        let result, settled;
        try {
          if (typeof job.prompt !== 'string' || !job.prompt.trim() || job.prompt.length > 4000) throw Error('Invalid project request.');
          ({result, settled} = await handle(job));
        } catch (error) { result = { error: error.message.slice(0, 400) }; }
        const delivered = await finish(receipt, result);
        if (settled) await settled(delivered);
      }
    } finally { clearInterval(timer); }
  }
  return {post, pairingId, serve, finish, recoveryKey: createHmac('sha256', token).update('local-model/outbox/' + origin.origin).digest()};
}
