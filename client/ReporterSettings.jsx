import React, { useEffect, useState } from 'react';
import { api, writeClipboard } from './api.js';
import { localizeError } from './i18n-errors.js';
import { useLocale } from './i18n.jsx';

export function ReporterSettings({project, agent}) {
  const {t, locale} = useLocale();
  const [open, setOpen] = useState(false);
  const [grant, setGrant] = useState(null);
  const [taskId, setTaskId] = useState('');
  const [token, setToken] = useState('');
  const [copied, setCopied] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const path = '/api/projects/' + encodeURIComponent(project.id) + '/reporters/' + encodeURIComponent(agent.id);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setError('');
    setGrant(null);
    api(path).then(data => {
      if (active) { setGrant(data); setTaskId(data.taskId || ''); }
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [open, path]);
  async function save(enabled) {
    setPending(true);
    setError('');
    try {
      const data = await api(path, enabled ? {enabled:true, taskId:taskId || null} : {enabled:false});
      setGrant({enabled:data.enabled, taskId:data.taskId});
      setTaskId(data.taskId || '');
      setToken(data.token || '');
      setCopied('');
    } catch (e) { setError(e.message); }
    finally { setPending(false); }
  }
  async function copy(value, field) {
    try { await writeClipboard(value); setCopied(field); }
    catch { setError(t('Select the field and copy it manually.','请选中对应内容后手动复制。')); }
  }
  const choices = (project.sharedWork || []).filter(work => !work.accepted || work.id === grant?.taskId);
  const differentScope = grant?.enabled && (grant.taskId || '') !== taskId;
  const grantAction = !grant?.enabled ? t('Enable reporting','允许主动汇报') : differentScope
    ? t('Save scope and replace key','保存范围并替换密钥') : t('Replace reporting key','替换汇报密钥');
  const command = 'node scripts/install-reporter.mjs --profile ' + encodeURIComponent(agent.id) + ' --origin ' + location.origin;
  return <details className="subsection report-settings" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{t('IDE progress reports','IDE 主动汇报')}</summary>
    {open && <>
      {error && <p className="error" role="alert">{localizeError(error,locale)}</p>}
      {grant ? <>
        <p className="muted">{grant.enabled ? t('Reporting enabled for this session.','已允许此会话主动汇报。') : t('Let this session send updates and mention teammates from your IDE.','允许此会话从 IDE 向群里发进度、@ 队友。')}</p>
        <label>{t('Reporting scope','汇报范围')}<select value={taskId} disabled={pending} onChange={e => setTaskId(e.target.value)}>
          <option value="">{t('Room updates only','仅群消息')}</option>
          {choices.map(work => <option key={work.id} value={work.id} disabled={work.accepted}>{work.title}</option>)}
        </select></label>
        {grant.enabled && <p className="muted">{t('Replacing the key disconnects the previous installation.','替换密钥后，原有连接需要重新配置。')}</p>}
        <div className="report-controls">
          <button className="button" disabled={pending || choices.some(work => work.id === taskId && work.accepted)} onClick={() => save(true)}>{grantAction}</button>
          {grant.enabled && <button className="button" disabled={pending} onClick={() => save(false)}>{t('Revoke access','撤销汇报权限')}</button>}
        </div>
        {token && <div className="report-install">
          <p>{t('Run this in the Project Loop checkout. Paste the key when prompted.','在 Project Loop 仓库目录运行这条命令，按提示粘贴下方密钥。')}</p>
          <div className="report-command"><code>{command}</code><button className="button" onClick={() => copy(command,'command')}>
            {copied === 'command' ? t('Copied','已复制') : t('Copy command','复制命令')}</button></div>
          <label>{t('Reporting key','汇报密钥')}<input readOnly type="password" value={token} autoComplete="off"/></label>
          <button className="button" onClick={() => copy(token,'key')}>{copied === 'key' ? t('Copied','已复制') : t('Copy key','复制密钥')}</button>
          <p className="muted">{t('Continue in your original IDE project using the instructions printed by the installer.','再回到原来的 IDE 项目，按终端输出的步骤接入这条会话。')}</p>
        </div>}
      </> : !error && <p role="status">{t('Loading permissions…','正在读取权限…')}</p>}
    </>}
  </details>;
}
