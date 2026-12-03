export function assertReporterSession(profile, metadata) {
  const key = {codex:'threadId', antigravity:'antigravity.google/conversation_id'}[profile.provider];
  if (!key || typeof metadata?.[key] !== 'string' || !metadata[key] || metadata[key] !== profile.sessionId) {
    throw Error('Open the IDE conversation paired with this reporting profile.');
  }
}

export function assertNativeShellSession(profile, environment) {
  const key = {codex:'CODEX_THREAD_ID', antigravity:'ANTIGRAVITY_CONVERSATION_ID'}[profile.provider];
  if (!key || !environment[key] || environment[key] !== profile.sessionId) {
    throw Error('This native terminal does not belong to the paired IDE conversation.');
  }
}
