import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import Hyperswarm from 'hyperswarm';
import DHT from 'hyperdht';
import { isTeamEndpoint } from './discovery-address.mjs';
import { importMessage, importRoster, localMessage, localRoster } from './peer-room.mjs';

const frameLimit = 512 * 1024;
const receiptStates = new Set(['queued', 'running', 'completed', 'failed', 'cancelled', 'denied']);
const probeNonce = /^[A-Za-z0-9_-]{22}$/;

function session(stream, { projectId, room, store, device, online, tickMs }) {
  const remote = Buffer.from(stream.remotePublicKey).toString('base64url');
  const nonce = randomBytes(32).toString('base64url');
  const proof = (sender, receiver, challenge) => createHmac('sha256', Buffer.from(room.key, 'base64url'))
    .update(['loop-room-v1', projectId, sender, receiver, challenge].join('/')).digest();
  const send = packet => stream.write(JSON.stringify(packet) + '\n');
  const decoder = new StringDecoder();
  const receipts = new Map();
  let supportsCheck = false, pendingCheck = null;
  let input = '', verified = false, cursor = null, lastReceived = null, previousRoster, blocked = false;
  const timeout = setTimeout(() => stream.destroy(), 12000);
  const tick = setInterval(pump, tickMs);

  function finishCheck(status) {
    if (!pendingCheck) return;
    const { resolve, timer, start } = pendingCheck;
    clearTimeout(timer);
    pendingCheck = null;
    resolve(status === 'replied' ? { status, rttMs: Math.round(performance.now() - start) } : { status });
  }

  function checkConnection() {
    if (stream.destroyed) return Promise.resolve({ status: 'disconnected' });
    if (!supportsCheck) return Promise.resolve({ status: 'unsupported' });
    if (pendingCheck) return pendingCheck.result;
    const challenge = randomBytes(16).toString('base64url');
    const result = Promise.withResolvers();
    pendingCheck = { challenge, start: performance.now(), result: result.promise, resolve: result.resolve,
      timer: setTimeout(() => finishCheck('timeout'), 4000) };
    try { send({ type: 'ping', challenge }); } catch { finishCheck('disconnected'); }
    return result.promise;
  }

  function pump() {
    if (!verified || cursor === null || blocked || stream.destroyed) return;
    try {
      store.read(state => {
        const project = state.projects[projectId];
        const roster = localRoster(state, project, device, remote);
        const version = JSON.stringify(roster);
        if (previousRoster !== version) {
          previousRoster = version;
          if (!send({ type: 'roster', ...roster })) { blocked = true; return; }
        }
        const local = (project.roomMessages || []).filter(m => !m.peer && !project.members.find(p => p.id === m.actorId)?.example);
        if (lastReceived) {
          cursor = local.findIndex(m => m.id === lastReceived) + 1;
          lastReceived = null;
        }
        for (const message of local.slice(cursor, cursor + 32)) {
          cursor++;
          if (!send({ type: 'message', data: localMessage(message, device) })) { blocked = true; return; }
        }
        const statuses = new Map(project.runs.filter(r => r.roomMessageId?.startsWith(remote + '.')).map(r => [r.roomMessageId, r.status]));
        for (const m of project.roomMessages || []) {
          if (m.peer === remote && m.delivery === 'denied') statuses.set(m.id, 'denied');
        }
        for (const [ref, status] of statuses) {
          if (receipts.get(ref) === status) continue;
          receipts.set(ref, status);
          if (!send({ type: 'receipt', ref: ref.slice(remote.length + 1), status })) { blocked = true; return; }
        }
      });
    } catch { stream.destroy(); }
  }

  function receive(frame) {
    if (frame.type === 'hello' && !verified && /^[A-Za-z0-9_-]{43}$/.test(frame.nonce)) {
      supportsCheck = frame.connectionCheck === 1;
      send({ type: 'proof', value: proof(device, remote, frame.nonce).toString('base64url') });
      return;
    }
    if (!verified) {
      if (frame.type !== 'proof' || !/^[A-Za-z0-9_-]{43}$/.test(frame.value) ||
          !timingSafeEqual(proof(remote, device, nonce), Buffer.from(frame.value, 'base64url'))) throw Error('Invalid membership');
      verified = true;
      clearTimeout(timeout);
      online.set(remote, checkConnection);
      const last = store.read(s => s.projects[projectId].roomMessages?.findLast(m => m.peer === remote)?.id);
      send({ type: 'resume', after: last ? last.slice(remote.length + 1) : null });
      return;
    }
    if (supportsCheck && frame.type === 'ping' && probeNonce.test(frame.challenge)) {
      send({ type: 'pong', challenge: frame.challenge });
      return;
    }
    if (supportsCheck && frame.type === 'pong' && probeNonce.test(frame.challenge)) {
      if (pendingCheck?.challenge === frame.challenge) finishCheck('replied');
      return;
    }
    if (frame.type === 'resume' && cursor === null && (frame.after === null || typeof frame.after === 'string' && frame.after.length === 36)) {
      lastReceived = frame.after;
      cursor = 0;
      return pump();
    }
    if (frame.type === 'roster') return store.write(s => importRoster(s.projects[projectId], device, remote, frame));
    if (frame.type === 'message') return store.write(s => importMessage(s.projects[projectId], device, remote, frame.data));
    if (frame.type === 'receipt' && receiptStates.has(frame.status)) {
      const match = p => p.roomMessages?.find(m => !m.peer && m.id === frame.ref && m.targetId?.startsWith(remote + '.'));
      if (store.read(s => { const m = match(s.projects[projectId]); return m && m.delivery !== frame.status; })) {
        store.write(s => { match(s.projects[projectId]).delivery = frame.status; });
      }
      return;
    }
    throw Error('Unknown peer frame');
  }

  stream.on('error', () => {});
  stream.on('close', () => {
    clearInterval(tick);
    clearTimeout(timeout);
    finishCheck('disconnected');
    if (online.get(remote) === checkConnection) online.delete(remote);
  });
  stream.on('drain', () => { blocked = false; pump(); });
  stream.on('data', chunk => {
    try {
      input += decoder.write(Buffer.from(chunk));
      let end;
      while ((end = input.indexOf('\n')) !== -1) {
        if (end > frameLimit) throw Error('Frame too large');
        const frame = JSON.parse(input.slice(0, end));
        input = input.slice(end + 1);
        receive(frame);
      }
      if (input.length > frameLimit) throw Error('Frame too large');
    } catch { stream.destroy(); }
  });
  send({ type: 'hello', nonce, connectionCheck: 1 });
}

export function peerNetwork(store, options = {}) {
  const networks = new Map(), closing = new Map();
  let closed = false;
  function start(projectId) {
    if (closed || networks.has(projectId)) return;
    if (closing.has(projectId)) {
      void closing.get(projectId).then(() => start(projectId)).catch(() => {});
      return;
    }
    const room = store.read(s => s.peerRooms?.[projectId]);
    if (!room || room.paused) return;
    const seed = Buffer.from(room.seed, 'base64url');
    const bootstrap = room.discoveryAddress ? [room.discoveryAddress] : options.bootstrap;
    // A team-selected private network is directly routed. Public discovery keeps NAT detection.
    const isTeamNetwork = bootstrap?.length && bootstrap.every(address => typeof address === 'string' && isTeamEndpoint(address));
    const dht = isTeamNetwork ? new DHT({ bootstrap, ephemeral:true, firewalled:false }) : undefined;
    const swarm = new Hyperswarm({ seed, maxPeers: 32, bootstrap, dht });
    const device = Buffer.from(swarm.keyPair.publicKey).toString('base64url');
    const online = new Map();
    swarm.on('connection', stream => session(stream, { store, room, projectId, device, online, tickMs: options.tickMs || 500 }));
    const topic = createHash('sha256').update('project-loop/group/v1/' + projectId + '/' + room.key).digest();
    const discovery = swarm.join(topic);
    networks.set(projectId, { swarm, online, discovery, retriedAt: 0 });
    // Simultaneous joiners can finish their first lookup before either announcement is visible.
    void discovery.flushed().then(() => {
      if (!swarm.destroyed) return discovery.refresh();
    }).catch(error => {
      if (!swarm.destroyed) console.warn('Project room discovery refresh failed:', error.message);
    });
  }
  function stop(id) {
    if (closing.has(id)) return closing.get(id);
    const entry = networks.get(id);
    if (!entry) return Promise.resolve();
    networks.delete(id);
    const done = entry.swarm.destroy().finally(() => closing.delete(id));
    closing.set(id, done);
    return done;
  }
  return {
    start,
    restore() { for (const id of store.read(s => Object.keys(s.peerRooms || {}))) start(id); },
    status(projectId) {
      const devices = new Set(networks.get(projectId)?.online.keys());
      return { count: devices.size, devices };
    },
    async check(projectId) {
      const entry = networks.get(projectId);
      const room = store.read(s => s.peerRooms?.[projectId]);
      const state = !room ? 'local' : room.paused ? 'paused' : entry?.online.size ? 'checked' : 'waiting';
      if (state === 'waiting' && entry && Date.now() - entry.retriedAt > 10000) {
        entry.retriedAt = Date.now();
        void entry.discovery.refresh().catch(() => {});
      }
      const devices = state === 'checked' ? await Promise.all(Array.from(entry.online, async ([id, check]) =>
        ({ id, ...await check() }))) : [];
      return { state, devices, checkedAt: new Date().toISOString() };
    },
    stop,
    async reconfigure(id) { await stop(id); start(id); },
    async close() {
      closed = true;
      await Promise.all([...new Set([...networks.keys(), ...closing.keys()])].map(stop));
    },
  };
}
