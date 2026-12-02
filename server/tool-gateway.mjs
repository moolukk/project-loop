import { createHash } from 'node:crypto';
import { catalogFor, callSelectedTool } from './mcp-client.mjs';
import { HttpError, mayWake, memberOf, now, requireThat, runIsOverdue } from './store.mjs';

export function bindingsFor(state, project, agent) {
  return (state.projectTools?.[project.id] || []).filter(server => server.ownerId === agent.ownerId && server.agentIds.includes(agent.id))
    .flatMap(server => server.tools.map(name => {
      const suffix = createHash('sha256').update(server.id + '\0' + name).digest('hex').slice(0, 12);
      const alias = name.replace(/\W/g, '_').slice(0, 30) + '_' + suffix;
      const versionOf = (map, key) => map && Object.hasOwn(map, key) ? map[key] : server.revision;
      const version = versionOf(server.agentVersions, agent.id) + '/' + versionOf(server.toolVersions, name);
      return {alias, name, server, version};
    }));
}

function activeScope(state, runId, token) {
  for (const project of Object.values(state.projects)) {
    const run = project.runs.find(item => item.id === runId);
    if (!run) continue;
    requireThat(token && run.lease === token && run.status === 'running' && !runIsOverdue(run), 403, 'Inactive tool grant.');
    const target = memberOf(project, run.targetId);
    const source = memberOf(project, run.actorId);
    const bridge = target && state.bridges[target.bridgeId];
    requireThat(bridge?.managedMcp && !bridge.revokedAt && bridge.ownerId === target.ownerId && bridge.projectId === project.id
      && source && mayWake(project, source, target), 403, 'Tool access revoked.');
    const bindings = bindingsFor(state, project, target).filter(({alias,version}) => run.toolScope?.[alias] === version);
    return {run, bindings};
  }
  throw new HttpError(403, 'Inactive tool grant.');
}

export async function handleManagedMcp({ req, path, body, store }) {
  requireThat(req.method === 'POST' && ['/worker/mcp/list','/worker/mcp/call'].includes(path), 404, 'Unknown tool operation.');
  const token = req.headers.authorization?.match(/^Bearer ([\w-]{20,100})$/)?.[1];
  requireThat(token && typeof body.runId === 'string', 403, 'Invalid tool grant.');
  const scope = state => activeScope(state, body.runId, token);
  const bindings = store.read(scope).bindings;
  const current = () => store.read(scope).bindings;
  if (path.endsWith('/list')) {
    const endpoints = [...new Set(bindings.map(b => b.server.endpoint))];
    const settled = await Promise.allSettled(endpoints.map(async url => [url, await catalogFor(url, 2800)]));
    const catalogs = new Map(settled.filter(item => item.status === 'fulfilled').map(item => item.value));
    requireThat(!endpoints.length || catalogs.size, 502, 'The assigned MCP services are unavailable.');
    const tools = current().flatMap(({alias, name, server}) => {
      const entry = catalogs.get(server.endpoint)?.find(t => t.name === name && t.readOnly);
      return entry ? [{name: alias, description: entry.description, inputSchema: entry.inputSchema, annotations: {readOnlyHint: true, destructiveHint: false}}] : [];
    });
    return {tools};
  }
  const selected = bindings.find(b => b.alias === body.name);
  requireThat(selected, 403, 'Tool access revoked.');
  const args = body.arguments ?? {};
  requireThat(typeof args === 'object' && args !== null && !Array.isArray(args), 400, 'Invalid tool arguments.');
  const authorize = () => requireThat(current().some(b => b.alias === selected.alias), 403, 'Tool access revoked.');
  function record(state, status) {
    const {run} = scope(state);
    run.toolCalls ??= [];
    if (run.toolCalls.length < 128) run.toolCalls.push({name: selected.name, at: now(), status});
  }
  try {
    const result = await callSelectedTool(selected.server.endpoint, selected.name, args, authorize);
    authorize();
    store.write(state => record(state, result.isError ? 'error' : 'ok'));
    return result;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    authorize();
    store.write(state => record(state, 'error'));
    throw new HttpError(502, 'Local MCP tool did not return a usable result.');
  }
}
