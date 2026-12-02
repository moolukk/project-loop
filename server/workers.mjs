import { MAX_AGENT_TOOLS } from './project-tools.mjs';
import { bindingsFor } from './tool-gateway.mjs';
import { sessionCapabilities } from '../shared/providers.mjs';
import {
  activity, expireRuns, field, finishRun, hash, mayWake, memberOf, now, requireThat, runIsOverdue, secret, taskOf,
} from './store.mjs';

export function authenticatedBridge(req, state) {
  const token = req.headers.authorization?.match(/^Bearer ([\w-]{20,100})$/)?.[1];
  requireThat(token, 401, '缺少连接器凭证');
  const bridge = Object.values(state.bridges).find(item => item.keyHash === hash(token));
  requireThat(bridge && !bridge.revokedAt && (bridge.lastSeen || bridge.gitPairedAt || bridge.expires > Date.now()), 401, '连接器凭证已撤销或过期');
  return bridge;
}

export function handleWorker({ req, path, body, store }) {
  requireThat(req.method === 'POST', 404, '找不到这个连接器操作');
  return store.write(state => {
    const bridge = authenticatedBridge(req, state);
    const project = state.projects[bridge.projectId];
    if (path === '/worker/heartbeat' && body.candidates !== undefined) {
      requireThat((body.provider ?? 'codex') === (bridge.provider ?? 'codex'), 409, '连接器与配对指令的 Agent 工具不一致');
    }
    bridge.lastSeen = now();

    if (path === '/worker/heartbeat') {
      if (body.candidates !== undefined) {
        requireThat(Array.isArray(body.candidates) && body.candidates.length <= 60, 400, '会话列表无效');
        const declared = body.capabilities ?? {};
        requireThat(declared && typeof declared === 'object' && !Array.isArray(declared) &&
          ['createSession', 'attachExisting', 'managedMcp'].every(k => declared[k] === undefined || typeof declared[k] === 'boolean'), 400, '连接器能力声明无效');
        const provider = bridge.provider ?? 'codex';
        const caps = sessionCapabilities(provider, declared);
        requireThat(caps.attachExisting || !body.candidates.length, 400, '此连接器不支持所选会话来源');
        bridge.capabilities = caps;
        bridge.managedMcp = declared.managedMcp ?? (!provider.startsWith('custom-') && body.managedMcp === true);
        bridge.candidates = body.candidates.map(candidate => ({
          id: field(candidate?.id, 100, '会话 ID'),
          title: field(candidate?.title, 120, '会话名称', true),
          updatedAt: field(candidate?.updatedAt, 40, '更新时间', true),
        }));
      }
      return {};
    }

    if (path === '/worker/claim') {
      expireRuns(project);
      if (project.runs.some(run => run.status === 'running' && memberOf(project, run.targetId)?.bridgeId === bridge.id)) return {};
      for (const run of project.runs) {
        const target = memberOf(project, run.targetId);
        if (run.status !== 'queued' || target?.bridgeId !== bridge.id) continue;
        if (!mayWake(project, memberOf(project, run.actorId), target)) {
          run.status = 'cancelled';
          run.error = '授权已撤销';
          run.finishedAt = now();
          activity(project, 'cancelled', run.actorId, { taskId: run.taskId, runId: run.id });
          continue;
        }
        const bindings = bindingsFor(state, project, target);
        if (bindings.length && (!bridge.managedMcp || bindings.length > MAX_AGENT_TOOLS)) {
          finishRun(project, run, {error: bridge.managedMcp ? 'This agent has more than 128 assigned tools.' : 'Reconnect this agent with managed tool support.'});
          continue;
        }
        if (bindings.length) run.toolScope = Object.fromEntries(bindings.map(({alias,version}) => [alias,version]));
        run.status = 'running';
        run.startedAt = now();
        run.lease = secret();
        activity(project, 'running', run.targetId, { taskId: run.taskId, runId: run.id });
        const job = {
          ...(bindings.length ? {managedTools: bindings.map(b => b.alias)} : {}),
          runId: run.id, lease: run.lease, threadId: target.threadId, prompt: run.prompt,
          project: { name: project.name, description: project.description }, agentName: target.name,
          requester: state.people[run.actorId]?.name || memberOf(project, run.actorId).name,
        };
        if (run.roomMessageId) {
          const roomMessages = project.roomMessages.filter(m => run.sources.roomIds.includes(m.id))
            .map(m => ({ author: state.people[m.actorId]?.name || memberOf(project, m.actorId)?.name, text: m.text.slice(0, 4000) }));
          return { ...job, roomMessages, handoffTargets: [] };
        }
        const task = taskOf(project, run.taskId);
        const notes = project.notes.filter(note => note.taskId === task.id && run.sources?.noteIds.includes(note.id));
        const artifact = project.artifacts.find(item => item.taskId === task.id && item.id === run.sources?.artifactId);
        const parent = project.runs.find(item => item.taskId === task.id && item.id === run.parentRunId);
        return {
          ...job,
          task: { title: task.title, brief: task.brief, acceptance: task.acceptance },
          materials: {
            notes: notes.map(note => ({ author: state.people[note.actorId]?.name, text: note.text })),
            artifact: artifact ? { title: artifact.title, content: artifact.content,
              author: state.people[artifact.actorId]?.name || memberOf(project, artifact.actorId)?.name } : null,
            handoffSummary: parent?.summary || null,
          },
          handoffTargets: run.parentRunId ? [] : project.members.filter(member => !member.peer && !member.example && mayWake(project, target, member))
            .map(member => ({ id: member.id, kind: member.kind, name: state.people[member.id]?.name || member.name })),
        };
      }
      return {};
    }

    if (path === '/worker/bind' || path === '/worker/finish') {
      const run = project.runs.find(item => item.id === body.runId);
      const agent = run && memberOf(project, run.targetId);
      requireThat(agent?.bridgeId === bridge.id && run.lease === body.lease, 404, '找不到这个运行凭证');
      requireThat(!run.timedOut && !runIsOverdue(run), 409, '运行已超时');
      if (path === '/worker/finish' && ['completed', 'failed'].includes(run.status)) return {};
      requireThat(run.status === 'running', 409, '运行已经停止');
      if (path === '/worker/bind') {
        const threadId = field(body.threadId, 100, '会话 ID');
        requireThat(!agent.threadId || agent.threadId === threadId, 409, 'Agent 已绑定到另一条会话');
        requireThat(!project.members.some(member => member.id !== agent.id && member.ownerId === bridge.ownerId &&
          (member.provider ?? 'codex') === (agent.provider ?? 'codex') && member.threadId === threadId && !state.bridges[member.bridgeId]?.revokedAt), 409, '该会话已绑定到另一个 Agent');
        agent.threadId = threadId;
        return {};
      }
      const error = field(body.error, 400, '错误信息', true);
      const summary = field(body.summary, 3000, '结果摘要', Boolean(error));
      const content = error ? '' : field(body.content, 20_000, '交付物内容', true);
      finishRun(project, run, {
        error, summary, content,
        title: content ? field(body.title, 100, '交付物标题') : '',
        handoff: !error && body.handoff ? {
          targetId: field(body.handoff.targetId, 100, '接手人'),
          prompt: field(body.handoff.prompt, 3000, '交接说明'),
        } : null,
      });
      return {};
    }
    requireThat(false, 404, '找不到这个连接器操作');
  });
}
