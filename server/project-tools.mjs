import { discoverTools, validateEndpoint } from './mcp-client.mjs';
import { isOnline } from './projects.mjs';
import { HttpError, id, projectAccess, requireThat } from './store.mjs';

export const MAX_AGENT_TOOLS = 128;

function localAgents(state, project, ownerId) {
  return project.members.flatMap(member => {
    if (member.kind !== 'agent' || member.ownerId !== ownerId || member.peer || member.disabled || member.example) return [];
    const bridge = state.bridges[member.bridgeId];
    if (!bridge || bridge.revokedAt || bridge.projectId !== project.id || bridge.ownerId !== ownerId) return [];
    return [{id: member.id, name: member.name, provider: bridge.provider ?? 'codex',
      online: isOnline(bridge), supported: bridge.managedMcp === true}];
  });
}

function fields(body, allowed) {
  requireThat(Object.keys(body).every(key => allowed.includes(key)), 400, 'tools_fields');
}

function selection(values, max) {
  requireThat(Array.isArray(values) && values.length <= max &&
    values.every(value => typeof value === 'string' && value.length > 0 && value.length <= 128) &&
    new Set(values).size === values.length, 400, 'tools_selection');
  return values;
}

function serverName(value) {
  requireThat(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 60, 400, 'tools_name');
  return value.trim();
}

function endpointUrl(value) {
  try { return validateEndpoint(value); } catch { throw new HttpError(400, 'tools_endpoint'); }
}

async function catalog(endpoint) {
  try { return await discoverTools(endpoint); } catch { throw new HttpError(422, 'tools_discovery'); }
}

function pickServer(state, projectId, ownerId, serverId, revision) {
  const servers = state.projectTools?.[projectId] ?? [];
  const server = servers.find(item => item.id === serverId && item.ownerId === ownerId);
  requireThat(server, 404, 'tools_missing');
  requireThat(Number.isSafeInteger(revision) && revision === server.revision, 409, 'tools_stale');
  return server;
}

function validateAgents(state, project, ownerId, agentIds, previous = []) {
  const supported = new Set(localAgents(state, project, ownerId).filter(agent => agent.supported).map(agent => agent.id));
  requireThat(agentIds.every(agentId => supported.has(agentId) || previous.includes(agentId)), 400, 'tools_agents');
}

function publicServer({id, name, endpoint, tools, agentIds, revision}) {
  return {id, name, endpoint, tools, agentIds, revision};
}

function grantVersions(keys, previousKeys, previousVersions, previousRevision, revision) {
  return Object.fromEntries(keys.map(key => {
    if (!previousKeys?.includes(key)) return [key, revision];
    return [key, previousVersions && Object.hasOwn(previousVersions, key) ? previousVersions[key] : previousRevision];
  }));
}

export async function handleProjectTools({req, store, projectId, ownerId, itemId, body}) {
  const projectFor = state => projectAccess(state, projectId, ownerId);
  store.read(projectFor);
  if (req.method === 'GET' && !itemId) {
    return store.read(state => ({
      agents: localAgents(state, projectFor(state), ownerId),
      servers: (state.projectTools?.[projectId] ?? []).filter(item => item.ownerId === ownerId).map(publicServer),
    }));
  }
  requireThat(req.method === 'POST', 404, 'tools_missing');
  if (itemId === 'discover') {
    fields(body, ['endpoint']);
    return {tools: await catalog(endpointUrl(body.endpoint))};
  }
  if (itemId && body.remove === true) {
    fields(body, ['remove', 'revision']);
    return store.write(state => {
      projectFor(state);
      const server = pickServer(state, projectId, ownerId, itemId, body.revision);
      state.projectTools[projectId] = state.projectTools[projectId].filter(item => item.id !== server.id);
      return {removed: true};
    });
  }
  fields(body, itemId ? ['name', 'tools', 'agentIds', 'revision'] : ['name', 'endpoint', 'tools', 'agentIds']);
  const previous = itemId && store.read(state => pickServer(state, projectId, ownerId, itemId, body.revision));
  const name = serverName(body.name ?? previous?.name);
  const endpoint = previous?.endpoint ?? endpointUrl(body.endpoint);
  const tools = selection(body.tools ?? previous?.tools, 64);
  const agentIds = selection(body.agentIds ?? previous?.agentIds, 64);
  requireThat(tools.length > 0, 400, 'tools_selection');
  function validateAccess(state) {
    const project = projectFor(state);
    if (itemId) pickServer(state, projectId, ownerId, itemId, body.revision);
    const servers = (state.projectTools?.[projectId] ?? []).filter(item => item.ownerId === ownerId);
    requireThat(!servers.some(item => item.id !== itemId && item.endpoint === endpoint), 409, 'tools_duplicate');
    requireThat(itemId || servers.length < 32, 400, 'tools_limit');
    validateAgents(state, project, ownerId, agentIds, previous?.agentIds);
    for (const agentId of agentIds) {
      const otherCount = servers.filter(item => item.id !== itemId && item.agentIds.includes(agentId))
        .reduce((count, server) => count + server.tools.length, 0);
      requireThat(otherCount + tools.length <= MAX_AGENT_TOOLS, 400, 'tools_agent_limit');
    }
  }
  store.read(validateAccess);
  const expands = !previous || tools.some(tool => !previous.tools.includes(tool)) || agentIds.some(agent => !previous.agentIds.includes(agent));
  if (expands) {
    const approved = new Set((await catalog(endpoint)).filter(tool => tool.readOnly === true).map(tool => tool.name));
    requireThat(tools.every(tool => approved.has(tool)), 400, 'tools_approval');
  }
  return store.write(state => {
    validateAccess(state);
    if (previous && previous.name === name && previous.tools.length === tools.length && previous.agentIds.length === agentIds.length &&
      tools.every(tool => previous.tools.includes(tool)) && agentIds.every(agent => previous.agentIds.includes(agent))) {
      return {server: publicServer(previous)};
    }
    state.projectTools ??= {};
    const servers = state.projectTools[projectId] ??= [];
    const revision = (previous?.revision ?? 0) + 1;
    const updated = {id: itemId || id(), projectId, ownerId, name, endpoint, tools, agentIds, revision,
      agentVersions: grantVersions(agentIds, previous?.agentIds, previous?.agentVersions, previous?.revision, revision),
      toolVersions: grantVersions(tools, previous?.tools, previous?.toolVersions, previous?.revision, revision)};
    if (itemId) servers[servers.findIndex(item => item.id === itemId)] = updated;
    else servers.push(updated);
    return {server: publicServer(updated)};
  });
}
