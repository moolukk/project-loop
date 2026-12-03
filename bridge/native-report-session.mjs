export function assertReporterSession(profile, metadata) {
  const key = {codex:'threadId', antigravity:'antigravity.google/conversation_id'}[profile.provider];
  if (!key || typeof metadata?.[key] !== 'string' || !metadata[key] || metadata[key] !== profile.sessionId) {
    throw Error('Open the IDE conversation paired with this reporting profile.');
  }
}
