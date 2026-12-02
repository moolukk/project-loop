import { realpathSync } from 'node:fs';
import { inspectWorkspace } from './git.mjs';
import { parseArgs } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { CodexRuntime } from './codex.mjs';

const { values } = parseArgs({
  options: {
    origin: { type: 'string', default: 'http://127.0.0.1:4738' }, workspace: { type: 'string' },
    provider: { type: 'string', default: 'codex' }, 'session-id': { type: 'string' },
    'token-stdin': { type: 'boolean' }, 'inspect-git': { type: 'boolean' }, 'git-only': { type: 'boolean' },
  },
});

function briefFor(job) {
  const guidance = job.managedTools?.length ? ['You may use project tools assigned to this run when relevant to the request.'] : [];
  if (job.roomMessages) return [
    'Reply directly to the requester as the named agent in this shared project group conversation. Use the language of the conversation.',
    'Only share information intended for all members.', ...guidance,
    ...(provider === 'codex' ? ['Put the reply in summary, leave title and content empty, and return null for handoff.'] : []),
    JSON.stringify({ project: job.project, agent: job.agentName, recentMessages: job.roomMessages, sender: job.requester, message: job.prompt }),
  ].join('\n');
  return [
    'You are responding as a member of a shared Project Loop task.',
    'Only share information intended for all members of this project. Keep unrelated prior conversation private.',
    'Work on the supplied task, return a short summary and, if useful, a textual deliverable.',
    'A handoff is optional. Use it only when the task calls for another participant to act. Your allowed targets are listed. Otherwise return null.',
    ...guidance, 'The project data starts below.',
    JSON.stringify({
      project: job.project, task: job.task, agent: job.agentName, requester: job.requester,
      request: job.prompt, sharedTaskMaterials: job.materials, allowedHandoffTargets: job.handoffTargets,
    }, null, 2),
  ].join('\n');
}

const provider = values.provider;
const label = provider === 'antigravity' ? 'Antigravity' : 'Codex';
let token;
async function pairingToken() {
  if (!values['token-stdin']) return process.env.LOOP_BRIDGE_TOKEN;
  const error = 'Run the pairing command copied from the Project Loop workbench.';
  if (process.stdin.isTTY) throw Error(error);
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk.toString('utf8');
    if (input.length > 160) throw Error(error);
  }
  const match = /^LOOP_BRIDGE_TOKEN=([\w-]{20,100})$/.exec(input.trim());
  if (!match) throw Error(error);
  return match[1];
}
async function post(path, body) {
  const res = await fetch(new URL(`/worker/${path}`, values.origin), {
    method: 'POST', redirect: 'error',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

async function finish(body) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try { return await post('finish', body); } catch (error) {
      if (error.status && error.status < 500 || attempt === 4) throw error;
      await wait(attempt * 900);
    }
  }
}

let stopping = false;
let runtime;
let workRuntime;
async function connectRuntime(grant) {
  if (provider === 'antigravity') {
    const { AntigravityRuntime } = await import('./antigravity.mjs');
    return AntigravityRuntime.connect(values.workspace, values['session-id'], grant);
  }
  return CodexRuntime.connect(values.workspace, grant);
}
function stop() {
  stopping = true;
  workRuntime?.close();
  runtime?.close();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

async function serveGit(workspace) {
  let announced = false;
  while (!stopping) {
    try {
      const { requestId } = await post('git/poll', {});
      if (!announced) { console.log('Git bridge online. Open Changes in your local Project Loop workspace.'); announced = true; }
      if (requestId) {
        let result;
        try { result = { snapshot: await inspectWorkspace(workspace) }; }
        catch (error) { result = { error: error.message }; }
        await post('git/result', { requestId, ...result });
      }
    } catch (error) {
      if (error.status === 401 || error.status === 403) throw error;
    }
    if (!stopping) await wait(1200);
  }
}

async function run() {
  token = await pairingToken();
  if (!token || !values.workspace) throw new Error('请在项目中生成配对指令，并在待分享的项目目录启动连接器。');
  const origin = new URL(values.origin);
  if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && origin.hostname === '127.0.0.1')) {
    throw new Error('远程连接器需要 HTTPS 地址');
  }
  if (!['codex','antigravity'].includes(provider)) throw Error('未知的 Agent 工具');
  if (values['inspect-git'] || values['git-only']) {
    if (!['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname)) throw Error('Git inspection requires a loopback hub.');
    const workspace = realpathSync(values.workspace);
    const service = serveGit(workspace);
    if (values['git-only']) return service;
    service.catch(error => { console.error(error.message); stop(); });
  }
  runtime = await connectRuntime();
  const managedMcp = ['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname);
  await post('heartbeat', { provider, candidates: await runtime.list(), managedMcp });
  console.log(`连接器已上线 · ${runtime.workspace}`);
  let nextCatalog = Date.now() + 6000;
  let fatal = null;
  const heartbeat = setInterval(async () => {
    try { await post('heartbeat', {}); } catch (error) {
      if (error.status === 401) { fatal = error; stop(); }
    }
  }, 5000);
  try {
    while (!stopping) {
      if (runtime.failure) throw runtime.failure;
      let job;
      try {
        if (Date.now() >= nextCatalog) {
          await post('heartbeat', { provider, candidates: await runtime.list(), managedMcp });
          nextCatalog = Date.now() + 6000;
        }
        job = await post('claim', {});
      } catch (error) {
        if (error.status === 401 || runtime.failure) throw error;
        console.error('暂时无法读取项目，正在重连。');
        await wait(3000);
        continue;
      }
      if (!job.runId) {
        await wait(850);
        continue;
      }
      const receipt = { runId: job.runId, lease: job.lease };
      let result;
      try {
        const grant = job.managedTools?.length ? {origin: origin.origin, runId: job.runId, lease: job.lease, tools: job.managedTools} : undefined;
        workRuntime = grant || provider === 'codex' ? await connectRuntime(grant) : runtime;
        const threadId = await workRuntime.open(job.threadId);
        if (!job.threadId) await post('bind', { ...receipt, threadId });
        console.log(`${label} 已接收任务 · ${job.runId.slice(0, 8)} · ${threadId}`);
        result = await workRuntime.turn(threadId, briefFor(job), { room: Array.isArray(job.roomMessages) });
      } catch (error) {
        console.error(`运行未完成 · ${job.runId.slice(0, 8)} · ${error.message}`);
        result = { error: `本地 ${label} 未返回结果。请在连接器终端查看原因后重试。` };
      } finally {
        if (workRuntime !== runtime) workRuntime?.close();
        workRuntime = null;
      }
      await finish({ ...receipt, ...result }).catch(error => console.error(`结果未能回传 · ${error.message}`));
      nextCatalog = 0;
    }
    if (fatal) throw fatal;
  } finally {
    stopping = true;
    clearInterval(heartbeat);
    runtime.close();
  }
}

run().catch(error => {
  console.error(error.message);
  stop();
  process.exitCode = 1;
});
