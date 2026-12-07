import { installerCommand } from './local-command.js';
import { SelectField } from './SelectField.jsx';
import React, { useEffect, useState } from 'react';
import { api, writeClipboard } from './api.js';
import { localizeError } from './i18n-errors.js';
import { useLocale } from './i18n.jsx';

export function ReporterSettings({project, agent}) {
  const {t, locale} = useLocale();
  const [open, setOpen] = useState(false);
  const [grant, setGrant] = useState(null);
  const [allowHandoff,setHandoff]=useState(false);
  const [allowDiscussion,setDiscussion]=useState(false);
  const [taskId, setTaskId] = useState('');
  const [installation, setInstallation] = useState(null);
  const [copied, setCopied] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const path = '/api/projects/' + encodeURIComponent(project.id) + '/reporters/' + encodeURIComponent(agent.id);
  useEffect(() => {
    setInstallation(null);
    if (!open) return;
    let active = true;
    setError('');
    setGrant(null);
    api(path).then(data => {
      if (active) { setGrant(data);setHandoff(!!data.allowHandoff);setDiscussion(!!data.allowDiscussion); setTaskId(data.taskId || ''); }
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [open, path]);
  async function save(enabled) {
    setPending(true);
    setError('');
    try {
      const data = await api(path, enabled ? {enabled:true,taskId:taskId||null,...(taskId&&allowHandoff?{allowHandoff:true}:{}),...(taskId&&allowDiscussion?{allowDiscussion:true}:{})} : {enabled:false});
      setGrant({enabled:data.enabled,taskId:data.taskId,allowHandoff:data.allowHandoff,allowDiscussion:data.allowDiscussion});setHandoff(!!data.allowHandoff);setDiscussion(!!data.allowDiscussion);
      setTaskId(data.taskId || '');
      setInstallation(data.enabled ? {token:data.token, command:installerCommand(data.installerInvocation)} : null);
      setCopied('');
    } catch (e) { setError(e.message); }
    finally { setPending(false); }
  }
  async function copy(value, field) {
    try { await writeClipboard(value); setCopied(field); }
    catch { setError(t('Select the field and copy it manually.','请选中对应内容后手动复制。')); }
  }
  const choices = (project.sharedWork || []).filter(work => !work.accepted || work.id === grant?.taskId);
  const differentScope = grant?.enabled && ((grant.taskId || '') !== taskId || !!grant.allowHandoff!==(!!taskId&&allowHandoff) || !!grant.allowDiscussion!==(!!taskId&&allowDiscussion));
  const grantAction = !grant?.enabled ? t('Enable reporting','允许主动汇报') : differentScope
    ? t('Save scope and replace key','保存范围并替换密钥') : t('Replace reporting key','替换汇报密钥');
  return <details className="subsection report-settings" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{t('IDE progress reports','IDE 主动汇报')}</summary>
    {open && <>
      {error && <p className="error" role="alert">{localizeError(error,locale)}</p>}
      {grant ? <>
        {grant.enabled && <p className="muted">{t('Reporting enabled for this session.','已允许此会话主动汇报。')}</p>}
        <label>{t('Reporting scope','汇报范围')}<SelectField aria-label={t('Reporting scope', '汇报范围')} value={taskId} disabled={pending} onValueChange={setTaskId}>
          <option value="">{t('Room updates only','仅群消息')}</option>
          {choices.map(work => <option key={work.id} value={work.id} disabled={work.accepted}>{work.title}</option>)}
        </SelectField></label>
        {taskId && <label className="checkbox"><input type="checkbox" checked={allowHandoff} onChange={e=>setHandoff(e.target.checked)}/>{t('Allow this session to accept and offer this task','允许这条会话接手与交接此任务')}</label>}
        {taskId && <label className="checkbox"><input type="checkbox" checked={allowDiscussion} onChange={e=>setDiscussion(e.target.checked)}/>{t('Discuss decisions for this task','参与这项任务的决策讨论')}</label>}
        {grant.enabled && <p className="muted">{t('Replacing the key disconnects the previous installation.','替换密钥后，原有连接需要重新配置。')}</p>}
        <div className="report-controls">
          <button className="button" disabled={pending || choices.some(work => work.id === taskId && work.accepted)} onClick={() => save(true)}>{grantAction}</button>
          {grant.enabled && <button className="button" disabled={pending} onClick={() => save(false)}>{t('Revoke access','撤销汇报权限')}</button>}
        </div>
        {installation && <div className="report-install">
          <p>{t('In your IDE terminal, run this from the original project root. Use PowerShell on Windows. Paste the key when prompted.', '在原 IDE 项目根目录的终端运行这条命令，按提示粘贴密钥。Windows 请用 PowerShell。')}</p>
          <div className="report-command"><code>{installation.command}</code><button className="button" onClick={() => copy(installation.command,'command')}>
            {copied === 'command' ? t('Copied','已复制') : t('Copy command','复制命令')}</button></div>
          <label>{t('Reporting key','汇报密钥')}<input readOnly type="password" value={installation.token} autoComplete="off"/></label>
          <button className="button" onClick={() => copy(installation.token,'key')}>{copied === 'key' ? t('Copied','已复制') : t('Copy key','复制密钥')}</button>
          <p className="muted">{t('Reload the project’s MCP tools in your IDE, then continue the original chat.','在 IDE 中重新加载项目的 MCP 工具，然后继续原来的会话。')}</p>
        </div>}
      </> : !error && <p role="status">{t('Loading permissions…','正在读取权限…')}</p>}
    </>}
  </details>;
}
