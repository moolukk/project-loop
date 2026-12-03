import { nodeTool } from './local-command.js';
import React, { useEffect, useState } from 'react';
import { Plus, Unplug } from 'lucide-react';
import { api } from './api.js';
import { useLocale } from './i18n.jsx';
import { providerName } from '../shared/providers.mjs';
import './project-tools.css';

const errors = {
  tools_endpoint: ['Use a loopback HTTP endpoint without credentials, a query or a fragment.', '请填写本机回环 HTTP 地址，去掉凭据、查询参数和片段。'],
  tools_discovery: ['Could not read the tool list. Check that the server is running and accepts Streamable HTTP.', '无法读取工具列表，请确认服务已启动并支持 Streamable HTTP。'],
  tools_approval: ['The server’s tools have changed. Read the tool list again.', '服务的工具能力已变更，请重新读取工具列表。'],
  tools_agents: ['Agent capabilities have changed. Review your selection.', 'Agent 能力已变更，请重新选择。'],
  tools_duplicate: ['This endpoint already exists. Edit its access in the list.', '这个地址已添加，请在列表里编辑其授权。'],
  tools_stale: ['Another window changed this server. Close the editor and reopen it.', '另一窗口修改了此服务。请关闭编辑并重新打开。'],
  tools_limit: ['Each member can add up to 32 servers per project.', '每位成员在同一项目最多可添加 32 个服务。'],
  tools_agent_limit: ['An agent can have up to 128 tools. Reduce its tool selection and save again.', '每个 Agent 最多可授权 128 个工具。请减少勾选的工具再保存。'],
  tools_selection: ['Select between 1 and 64 tools and up to 64 agents.', '可选择 1 到 64 个工具，最多 64 个 Agent。'],
  tools_missing: ['This server was removed. Refresh the list.', '此服务已移除，请刷新列表。'],
  tools_local_only: ['Open Tools on your own device’s workbench.', '请在自己电脑的本机工作台打开工具。'],
};

function Failure({code}) {
  const { t } = useLocale();
  return code && <p role="alert" className="tools-error">{t(...(errors[code] ??
    ['Could not complete this request. Try again.', '操作未完成，请重试。']))}</p>;
}

function toggle(setter, value) {
  setter(values => values.includes(value) ? values.filter(item => item !== value) : [...values, value]);
}

function ServerEditor({base, server, agents, onDone, onPair}) {
  const { t } = useLocale();
  const [name, setName] = useState(server?.name ?? ''), [endpoint, setEndpoint] = useState(server?.endpoint ?? '');
  const [tools, setTools] = useState(server?.tools ?? []), [agentIds, setAgentIds] = useState(server?.agentIds ?? []);
  const [catalog, setCatalog] = useState(null), [busy, setBusy] = useState(''), [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const choices = catalog ?? (server?.tools ?? []).map(tool => ({name: tool, readOnly: true}));

  async function discover() {
    setBusy('discover'); setError('');
    try {
      const result = await api(base + '/discover', {endpoint});
      setCatalog(result.tools);
      setTools(current => current.filter(key => result.tools.some(tool => tool.name === key && tool.readOnly)));
    } catch (failure) { setError(failure.message); }
    finally { setBusy(''); }
  }

  async function save(remove = false) {
    setBusy('save'); setError('');
    try {
      const path = server ? base + '/' + server.id : base;
      const body = remove ? {revision: server.revision, remove: true} :
        {name, tools, agentIds, ...(server ? {revision: server.revision} : {endpoint})};
      await api(path, body);
      onDone();
    } catch (failure) { setError(failure.message); setBusy(''); }
  }

  return <form className="tools-editor" aria-busy={!!busy} onSubmit={event => {event.preventDefault(); if (tools.length && name.trim() && !busy) void save();}}>
    <fieldset disabled={!!busy}><legend>{server ? t('Edit server access', '编辑服务授权') : t('Connect an MCP server', '连接 MCP 服务')}</legend>
      <label>{t('Display name', '服务名称')}<input required autoFocus maxLength={60} value={name} onChange={e => setName(e.target.value)}/></label>
      <label>{t('Local server URL', '本机服务地址')}<input type="url" required readOnly={!!server} placeholder="http://127.0.0.1:3000/mcp" value={endpoint}
        onChange={e => {setEndpoint(e.target.value); setCatalog(null); setTools([]); setError('');}}/></label>
      {!server && <details className="tools-stdio"><summary>{t('Connect a command-based MCP (stdio)', '接入通过命令启动的 MCP（stdio）')}</summary>
        <p>{t('From the Project Loop directory, put your MCP startup command after the double dash. Paste the printed URL above.', '在 Project Loop 目录运行，把双横线后面的示例换成你的 MCP 启动命令，再将终端输出的地址粘贴到上方。')}</p>
        <code>{nodeTool('scripts/share-mcp.mjs')} --name my-tools -- node /path/to/server.mjs</code>
      </details>}
      <div className="tools-line"><button type="button" className="button" disabled={!endpoint.trim()} onClick={discover}>
        {busy === 'discover' ? t('Reading tools…', '读取中…') : t('Read tool list', '读取工具列表')}</button>
        <small>{t('Streamable HTTP on this device', '本机 Streamable HTTP 服务')}</small></div>
      {(catalog || server) && <>
        <fieldset className="tools-choices"><legend>{t('Allowed tools', '允许使用的工具')}</legend>
          {choices.filter(item => item.readOnly).map(tool => <label key={tool.name}>
            <input type="checkbox" checked={tools.includes(tool.name)} onChange={() => toggle(setTools, tool.name)}/>
            <span><code>{tool.name}</code>{tool.description && <small>{tool.description}</small>}</span></label>)}
          {catalog && !choices.some(item => item.readOnly) && <small>{t('No tools are marked read-only by this server.', '此服务未声明任何只读工具。')}</small>}
          {catalog?.some(item => !item.readOnly) && <small>{t('Only tools marked read-only can be shared.', '仅可授权服务声明为只读的工具。')}</small>}
        </fieldset>
        <fieldset className="tools-choices"><legend>{t('Allow these agents', '授权给这些 Agent')}</legend>
          <small>{t('Members with wake permission can ask these agents to use the selected tools in this project.', '拥有唤醒权限的成员可以在这个项目里请所选 Agent 使用这些工具。')}</small>
          {agents.map(agent => <label key={agent.id}>
            <input type="checkbox" checked={agentIds.includes(agent.id)} disabled={!agent.supported && !agentIds.includes(agent.id)}
              onChange={() => toggle(setAgentIds,agent.id)}/>
            <span>{agent.name} <small className="tools-agent-state">{providerName(agent.provider)} · {!agent.supported ? t('Bridge does not report tool support', '连接器未报告工具支持') :
              agent.online ? t('Online', '在线') : t('Offline', '离线')}</small></span></label>)}
          {agentIds.filter(id => !agents.some(agent => agent.id === id)).map(id => <label key={id}>
            <input type="checkbox" checked onChange={() => toggle(setAgentIds, id)}/><span>{t('Disconnected agent', '已断开的 Agent')}</span></label>)}
          {!agents.length && <button type="button" className="desk-inline" onClick={onPair}>{t('Connect a local agent', '接入本机 Agent')}</button>}
        </fieldset>
      </>}
      <Failure code={error}/>
      <div className="tools-actions"><button className="button primary" type="submit" disabled={!tools.length || !name.trim()}>{t('Save access', '保存授权')}</button>
        <button className="button" type="button" onClick={onDone}>{t('Cancel', '取消')}</button>
        {server && <button type="button" className="tools-remove" onClick={() => removing ? save(true) : setRemoving(true)}>
          {removing ? t('Confirm removal', '确认移除') : t('Remove server', '移除服务')}</button>}</div>
    </fieldset>
  </form>;
}

export function ProjectTools({project, ownerId, onPair}) {
  const { t } = useLocale();
  const [data, setData] = useState(null), [editing, setEditing] = useState(null);
  const [version, setVersion] = useState(0), [error, setError] = useState('');
  const base = '/api/projects/' + project.id + '/tools';
  const members = project.members.filter(m => m.kind === 'agent' && m.ownerId === ownerId && !m.peer && !m.disabled).map(m => m.id).join(',');
  const bridges = project.bridges.map(b => [b.id, b.online, b.managedMcp].join('/')).join(',');
  useEffect(() => {
    let active = true;
    api(base).then(result => {if (active) {setData(result); setError('');}},
      failure => {if (active) setError(failure.message);});
    return () => {active = false;};
  }, [base, version, members, bridges]);
  function close() {setEditing(null); setVersion(n => n + 1);}

  return <section className="project-tools" aria-label={t('MCP tool servers', 'MCP 工具服务')}>
    <header><div><h3>{t('MCP servers', 'MCP 服务')}</h3><p>{t('Choose which of your agents can use tools on this device.', '选择哪些 Agent 可以使用这台电脑上的工具。')}</p></div>
      {data && !editing && <button type="button" className="desk-primary" onClick={() => setEditing({})}><Plus size={14}/>{t('Add server', '添加服务')}</button>}</header>
    <Failure code={error}/>
    {error && <button type="button" className="desk-inline" onClick={() => setVersion(n => n + 1)}>{t('Refresh', '刷新')}</button>}
    {editing ? <ServerEditor base={base} server={editing.id ? editing : null} agents={data.agents} onDone={close} onPair={onPair}/> :
      data ? data.servers.length ? <ul className="tools-servers">{data.servers.map(server => {
        const agents = data.agents.filter(agent => server.agentIds.includes(agent.id) && agent.supported);
        return <li key={server.id}><div><strong>{server.name}</strong><small>{server.tools.join(', ')}</small>
          <small>{agents.length ? agents.map(agent => agent.name).join(', ') : t('No active agent grants', '暂无有效 Agent 授权')}</small></div>
          <button type="button" className="button" aria-label={t('Edit ', '编辑 ') + server.name} onClick={() => setEditing(server)}>{t('Edit access', '编辑授权')}</button></li>;
      })}</ul> : <p className="tools-empty"><Unplug size={18} aria-hidden="true"/>{t('No tool servers connected.', '尚未连接工具服务。')}</p> :
      !error && <p role="status">{t('Loading…', '加载中…')}</p>}
  </section>;
}
