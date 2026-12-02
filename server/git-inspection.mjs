import { HttpError, id, projectAccess, requireThat } from './store.mjs';
import { authenticatedBridge } from './workers.mjs';

const lifetime = 16_000;
function validPatch(patch, fileCount) {
  return typeof patch?.text === 'string' && patch.text.length <= 10_000 && typeof patch.truncated === 'boolean'
    && Array.isArray(patch.sections) && patch.sections.length <= 120 && patch.sections.every(part =>
      part && Number.isInteger(part.file) && part.file >= 0 && part.file < fileCount
      && Number.isInteger(part.start) && Number.isInteger(part.end) && part.start >= 0
      && part.end > part.start && part.end <= patch.text.length);
}

function validSnapshot(data) {
  return data && typeof data.workspace === 'string' && data.workspace.length <= 1024
    && !data.workspace.includes('/') && (typeof data.branch === 'string' || data.branch === null)
    && (data.commit === null || /^[\da-f]{8}$/.test(data.commit)) && typeof data.filesTruncated === 'boolean'
    && Array.isArray(data.files) && data.files.length <= 120 && data.files.every(file =>
      typeof file?.path === 'string' && file.path.length && !file.path.startsWith('/') && !file.path.split('/').includes('..')
      && /^[.MADUT?]$/.test(file.index) && /^[.MADUT?]$/.test(file.worktree))
    && validPatch(data.staged, data.files.length) && validPatch(data.working, data.files.length);
}

export function gitInspection() {
  const clients = new Map(), pending = new Map();
  const online = bridgeId => Date.now() - (clients.get(bridgeId) || 0) < 8_000;

  function ownedBridge(state, projectId, ownerId, bridgeId) {
    projectAccess(state, projectId, ownerId);
    const bridge = state.bridges[bridgeId];
    requireThat(bridge && bridge.projectId === projectId && bridge.ownerId === ownerId && !bridge.revokedAt, 404, 'git_bridge_missing');
    return bridge;
  }

  async function inspect(store, projectId, ownerId, bridgeId, body, signal) {
    store.read(state => ownedBridge(state, projectId, ownerId, bridgeId));
    requireThat(!Object.keys(body).length, 400, 'git_invalid_request');
    requireThat(online(bridgeId), 409, 'git_bridge_offline');
    requireThat(!pending.has(bridgeId), 409, 'git_busy');
    const data = await new Promise((resolve, reject) => {
      const key = id();
      const close = () => reject(new HttpError(408, 'git_cancelled'));
      const timer = setTimeout(() => reject(new HttpError(504, 'git_timeout')), lifetime);
      signal.addEventListener('abort', close, { once: true });
      pending.set(bridgeId, { key, resolve, reject, cleanup() {
        clearTimeout(timer); signal.removeEventListener('abort', close);
      } });
      if (signal.aborted) close();
    }).finally(() => { pending.get(bridgeId)?.cleanup(); pending.delete(bridgeId); });
    store.read(state => ownedBridge(state, projectId, ownerId, bridgeId));
    return data;
  }

  function worker(req, route, body, store) {
    requireThat(req.method === 'POST', 404, 'git_invalid_request');
    const bridge = store.read(state => authenticatedBridge(req, state));
    if (route === '/worker/git/poll') {
      if (!bridge.gitPairedAt) store.write(state => { state.bridges[bridge.id].gitPairedAt = new Date().toISOString(); });
      const now = Date.now();
      for (const [clientId, lastSeen] of clients) if (now - lastSeen >= 8000) clients.delete(clientId);
      clients.set(bridge.id, now);
      const request = pending.get(bridge.id);
      if (!request || request.claimed) return {};
      request.claimed = true;
      return { requestId: request.key };
    }
    requireThat(route === '/worker/git/result', 404, 'git_invalid_request');
    const request = pending.get(bridge.id);
    requireThat(request && request.claimed && request.key === body.requestId, 404, 'git_request_expired');
    if (['not_repository', 'git_filters', 'git_timeout', 'git_unavailable'].includes(body.error)) {
      request.reject(new HttpError(422, body.error));
    } else {
      const data = body.snapshot;
      requireThat(validSnapshot(data), 400, 'git_invalid_result');
      request.resolve(data);
    }
    return {};
  }

  function disconnect(bridgeId) {
    clients.delete(bridgeId);
    pending.get(bridgeId)?.reject(new HttpError(404, 'git_bridge_missing'));
  }

  return { online, inspect, worker, disconnect };
}
