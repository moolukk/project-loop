import { SelectField } from './SelectField.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { FileCode2, GitBranch, Plug, RefreshCw } from 'lucide-react';
import { useLocale } from './i18n.jsx';
import './changes-panel.css';

const errors = {
  not_repository: ['The paired folder is outside a Git working tree.', '配对目录不在 Git 工作区中。'],
  git_filters: ['This repository uses a custom clean filter. Inspection is unavailable.', '仓库配置了自定义 Git 过滤器，无法读取变更。'],
  git_unavailable: ['Git could not read this folder. Check the local bridge and retry.', 'Git 未能读取目录，请检查本机连接器后重试。'],
  git_busy: ['A read is already in progress for this bridge.', '此连接器正在读取变更。'],
  git_bridge_offline: ['The Git bridge is offline.', 'Git 连接器已离线。'],
  git_timeout: ['The read timed out. Refresh to try again.', '读取超时，请刷新重试。'],
  git_local_only: ['Open Project Loop on this device’s loopback address.', '请通过本机回环地址打开 Project Loop。'],
};
const labels = { M: ['Modified', '已修改'], A: ['Added', '新增'], D: ['Deleted', '已删除'], U: ['Conflicted', '有冲突'],
  T: ['Type changed', '类型变更'], '?': ['Untracked', '未跟踪'] };

export function ChangesPanel({ project, onPair }) {
  const { t } = useLocale();
  const bridges = project.bridges || [];
  const [selected, setSelected] = useState('');
  const bridge = bridges.find(item => item.id === selected) || bridges.find(item => item.gitOnline) || bridges[0];
  return <section className="changes-panel" aria-label={t('Git changes', 'Git 变更')}>
    {bridges.length > 0 && <label className="changes-heading">{t('Repository bridge', '仓库连接器')}
      <SelectField aria-label={t('Local bridge', '本机连接器')} value={bridge.id} onValueChange={setSelected}>
        {bridges.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </SelectField></label>}
    {bridge?.gitOnline ? <GitSnapshot key={project.id + bridge.id} projectId={project.id} bridge={bridge}/>
      : <div className="changes-empty"><GitBranch size={24} aria-hidden="true"/>
        <h2>{t('Connect a working tree', '连接 Git 工作区')}</h2>
        <p>{t('Pair a local folder to inspect its branch, files and patches. Only you can see this view.', '配对本机目录，即可查看分支、文件变更和代码差异，仅自己可见。')}</p>
        <button type="button" className="button" onClick={onPair}><Plug size={15}/>{t('Pair a bridge', '配对连接器')}</button></div>}
  </section>;
}

function GitSnapshot({ projectId, bridge }) {
  const { t } = useLocale();
  const [snapshot, setSnapshot] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('working'), [chosen, setChosen] = useState('');
  const active = useRef(null);
  useEffect(() => () => { active.current?.abort(); }, []);

  async function read() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError(''); setBusy(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/changes/${bridge.id}`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: '{}', signal: controller.signal });
      const data = await res.json();
      if (!res.ok) throw Error(data.error);
      setSnapshot(data);
      if (!snapshot && !data.files.some(item => item.worktree !== '.')) setStage('staged');
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const staged = snapshot?.files.filter(file => !['.', '?'].includes(file.index)) || [];
  const working = snapshot?.files.filter(file => file.worktree !== '.') || [];
  const files = stage === 'staged' ? staged : working;
  const patch = snapshot?.[stage];
  const selectedFile = files.find(file => file.path === chosen) || files[0];
  const section = patch?.sections?.find(part => snapshot.files[part.file] === selectedFile);
  const preview = section ? patch.text.slice(section.start, section.end) : '';
  return <div className="changes-inspector" aria-busy={busy}>
    <div className="changes-toolbar">
      <div className="changes-ref"><GitBranch size={16} aria-hidden="true"/>
        {snapshot ? <><strong>{snapshot.workspace}</strong><code>{snapshot.branch || snapshot.commit || 'HEAD'}</code></>
          : <span>{bridge.name}</span>}</div>
      <button type="button" className="button" disabled={busy} onClick={read}><RefreshCw size={14} aria-hidden="true"/>
        {busy ? t('Reading…', '读取中…') : snapshot ? t('Refresh', '刷新') : t('Read changes', '读取变更')}</button>
    </div>
    {error && <p role="alert">{t(...(errors[error] || errors.git_unavailable))}</p>}
    {!snapshot && !error && <p className="muted">{t('Read the staged and working-tree changes from your paired folder. Only you can see this view.', '读取配对目录中已暂存和未暂存的变更，仅自己可见。')}</p>}
    {snapshot && (snapshot.files.length || snapshot.filesTruncated ? <>
      <div className="changes-stages" role="group" aria-label={t('Change set', '变更范围')}>
        <button type="button" aria-pressed={stage === 'working'} onClick={() => setStage('working')}>{t('Working tree', '工作区')} <span>{working.length}</span></button>
        <button type="button" aria-pressed={stage === 'staged'} onClick={() => setStage('staged')}>{t('Staged', '已暂存')} <span>{staged.length}</span></button>
      </div>
      <div className="changes-columns"><div className="changes-index">
      {files.length ? <ul className="changes-files">{files.map(file => {
        const status = stage === 'staged' ? file.index : file.worktree;
        return <li key={file.path}><button type="button" aria-pressed={file === selectedFile} onClick={() => setChosen(file.path)}><FileCode2 size={14} aria-hidden="true"/><code>{file.path}</code>
          <span data-status={status}>{t(...(labels[status] || ['Changed', '有变更']))}</span></button></li>;
      })}</ul> : <p className="muted">{t('No files in this change set.', '此范围内没有文件变更。')}</p>}
      {snapshot.filesTruncated && <p className="muted">{t('Showing a limited file list.', '仅显示部分文件。')}</p>}</div>
      {selectedFile && <div className="changes-diff"><h2><FileCode2 size={13}/><code>{selectedFile.path}</code></h2>
        {preview ? <pre tabIndex={0} aria-label={t('Unified diff', '代码差异')}><code>{preview.replace(/\n$/, '').split('\n').map((line, i) =>
          <span key={i} className={line.startsWith('@@') ? 'diff-hunk' : line.startsWith('+') ? 'diff-add' : line.startsWith('-') ? 'diff-remove' : ''}>{line}{'\n'}</span>)}</code></pre> :
          <p>{selectedFile.index === '?' ? t('Untracked file. Stage it locally to preview a patch.', '未跟踪文件。在本机暂存后可查看差异。') :
            t('No patch available in this preview.', '此预览中没有该文件的差异。')}</p>}
        {patch?.truncated && (!section || section.end === patch.text.length) && <p className="muted">{t('Patch preview truncated.', '差异预览已截断。')}</p>}</div>}</div>
    </> : <p className="changes-clean">{t('Working tree clean.', '工作区干净。')}</p>)}
  </div>;
}
