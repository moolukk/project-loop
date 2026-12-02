import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { jsonRequest, openConnector } from './connector-client.mjs';
import { openHistory } from './model-history.mjs';

const {values} = parseArgs({options:{endpoint:{type:'string'}, model:{type:'string'}, origin:{type:'string'}}});
if (typeof values.endpoint !== 'string' || !/^https?:\/\/(?:127\.0\.0\.1|\[::1\])(?::\d+)?\//.test(values.endpoint) ||
  /[?#\\\s]/.test(values.endpoint) || values.endpoint.length > 1024) throw Error('Provide a literal loopback Chat Completions endpoint.');
const endpoint = new URL(values.endpoint);
if (!endpoint.pathname.endsWith('/chat/completions') || endpoint.username || endpoint.password) throw Error('Provide the full /chat/completions URL.');
if (typeof values.model !== 'string' || !values.model.trim() || values.model.length > 200 || /[\x00-\x1f]/.test(values.model)) throw Error('Provide your local model ID.');

const connector = await openConnector({stdinOnly:true, workbench:values.origin});
const history = openHistory(connector.pairingId, connector.recoveryKey);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

async function assignedTools(job) {
  if (job.managedTools === undefined) return [];
  if (!Array.isArray(job.managedTools) || job.managedTools.length > 128 ||
    !job.managedTools.every(name => typeof name === 'string' && /^[\w-]{1,64}$/.test(name))) throw Error('Invalid project tool grant.');
  if (!job.managedTools.length) return [];
  const {tools} = await connector.post('mcp/list', {runId:job.runId}, job.lease);
  if (!Array.isArray(tools) || tools.length > 128 || JSON.stringify(tools).length > 100_000) throw Error('Invalid project tool catalog.');
  const validator = new AjvJsonSchemaValidator();
  return tools.map(tool => {
    if (!isObject(tool) || !job.managedTools.includes(tool.name) || !/^[\w-]{1,64}$/.test(tool.name) ||
      tool.annotations?.readOnlyHint !== true || tool.annotations?.destructiveHint === true ||
      !isObject(tool.inputSchema) || tool.inputSchema.type !== 'object') throw Error('Invalid assigned tool schema.');
    const fn = {name:tool.name, description:String(tool.description ?? '').slice(0,1500), parameters:tool.inputSchema};
    try { return {fn, validate:validator.getValidator(tool.inputSchema)}; } catch { throw Error('Unsupported project tool schema.'); }
  });
}

async function complete(job, prior) {
  const tools = await assignedTools(job);
  const functions = tools.map(({fn}) => ({type:'function', function:fn}));
  const context = { project:job.project?.name, sender:job.requester, session:job.agentName,
    ...(job.task ? {task:job.task, materials:job.materials} : {recentMessages:job.roomMessages?.slice(-8)}) };
  const messages = [{role:'system', content:'You are a member of a shared Project Loop project. Reply to the latest request in the language used. Share only material intended for this project. Use available tools when the request needs them.'},
    ...prior, {role:'user', content:'Shared project context:\n' + JSON.stringify(context).slice(0,16_000)},
    {role:'user', content:job.prompt}];
  const deadline = Date.now() + 215_000;
  const seen = new Set();
  for (let round = 0; round <= 3; round++) {
    if (Date.now() >= deadline) throw Error('Local model turn timed out.');
    let response;
    try {
      response = await jsonRequest(endpoint, {model:values.model, messages, stream:false, ...(functions.length ? {tools:functions} : {})},
        {signal:AbortSignal.timeout(Math.min(90_000, deadline - Date.now()))});
    } catch (error) {
      throw Error(error.status ? 'Local model returned HTTP ' + error.status + '. Check the model ID and serving configuration.'
        : 'Local model request failed. Check that your model service is running and returns a complete JSON response.');
    }
    const choice = Array.isArray(response.choices) && response.choices[0], message = choice?.message;
    if (!isObject(message) || message.role !== 'assistant') throw Error('Local model returned an invalid chat completion.');
    const calls = message.tool_calls ?? [];
    if (!Array.isArray(calls)) throw Error('Invalid model tool calls.');
    if (!calls.length) {
      if ((choice.finish_reason && choice.finish_reason !== 'stop') || typeof message.content !== 'string' || !message.content.trim()) throw Error('Local model did not complete a text reply.');
      return message.content.trim().slice(0, 16_000);
    }
    if (round === 3 || seen.size + calls.length > 6) throw Error('Local model exceeded the tool call limit.');
    const checked = calls.map(call => {
      const tool = tools.find(({fn}) => fn.name === call?.function?.name);
      if (!tool || call.type !== 'function' || typeof call.id !== 'string' || !/^[\w.-]{1,128}$/.test(call.id) || seen.has(call.id)) throw Error('Unknown or duplicate model tool call.');
      seen.add(call.id);
      if (typeof call.function.arguments !== 'string' || call.function.arguments.length > 8000) throw Error('Invalid tool arguments.');
      let args;
      try { args = JSON.parse(call.function.arguments); } catch { throw Error('Invalid tool arguments.'); }
      if (!isObject(args) || !tool.validate(args).valid) throw Error('Tool arguments did not match the assigned schema.');
      return {id:call.id, name:tool.fn.name, args};
    });
    messages.push({role:'assistant', content:null, tool_calls:checked.map(({id,name,args}) =>
      ({id, type:'function', function:{name, arguments:JSON.stringify(args)}}))});
    for (const {id,name,args} of checked) {
      if (Date.now() >= deadline) throw Error('Local model turn timed out.');
      const result = await connector.post('mcp/call', {runId:job.runId, name, arguments:args}, job.lease);
      if (!Array.isArray(result.content) || !result.content.length || !result.content.every(item => item?.type === 'text' && typeof item.text === 'string') ||
        (result.isError !== undefined && typeof result.isError !== 'boolean')) throw Error('Invalid project tool result.');
      const text = result.content.map(item => item.text).join('\n').slice(0, 12_000);
      messages.push({role:'tool', tool_call_id:id, content:JSON.stringify({text, isError:result.isError === true})});
    }
  }
}

try {
  await history.recover(connector.finish);
  await connector.serve({provider:'custom-local-model', capabilities:{createSession:true, managedMcp:true}, candidates:[]}, async job => {
    await history.recover(connector.finish);
    let id = job.threadId;
    if (id != null && (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id))) throw Error('Invalid local model session ID.');
    if (!id) {
      id = randomUUID();
      history.create(id);
      await connector.post('bind', {runId:job.runId, lease:job.lease, threadId:id});
    }
    const text = await complete(job, history.read(id));
    const result = {summary:text.slice(0,3000)};
    if (job.task || text.length > 3000) Object.assign(result, {title:(job.task?.title || 'Reply').slice(0,100), content:text});
    return {result, settled:history.stage(job, id, result)};
  });
} finally { history.close(); }
