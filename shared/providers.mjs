export const customProvider = /^custom-[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function validProvider(id) {
  return id === 'codex' || id === 'antigravity' ||
    (typeof id === 'string' && id.length <= 48 && customProvider.test(id));
}

export function providerName(id = 'codex') {
  if (id === 'custom-local-model') return 'Local model';
  return id === 'codex' ? 'Codex' : id === 'antigravity' ? 'Antigravity' : id.replace(/^custom-/, '');
}

export function sessionCapabilities(provider = 'codex', declared = {}) {
  return {
    createSession: declared.createSession ?? provider === 'codex',
    attachExisting: declared.attachExisting ?? (provider === 'codex' || provider === 'antigravity'),
  };
}
