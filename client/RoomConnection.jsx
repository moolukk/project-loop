import React, { useState } from 'react';
import { Radio } from 'lucide-react';
import { useLocale } from './i18n.jsx';

const states = {
  timeout: ['No reply within 4 seconds', '4 秒内未回复'],
  disconnected: ['Device disconnected', '设备已断开'],
  unsupported: ['Update the other workbench to run this check', '请更新对方工作台以支持检查'],
};

function NetworkSettings({ address, runAction, onSaved }) {
  const { t } = useLocale();
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const value = draft ?? address ?? '';

  async function save(next) {
    setSaving(true);
    setFeedback(null);
    try {
      if (await runAction('discovery', { address: next })) {
        setDraft(null);
        setFeedback(next ? 'saved' : 'restored');
        onSaved();
      }
    } finally { setSaving(false); }
  }

  return <details className="room-network-settings">
    <summary>{t('Network settings','网络设置')}</summary>
    <form onSubmit={event => { event.preventDefault(); if (value.trim()) save(value.trim()); }}>
      <label>{t('Team discovery address','队内发现地址')}
        <input type="text" value={value} onChange={event => { setDraft(event.target.value); setFeedback(null); }}
          disabled={saving} placeholder="192.168.1.20:49751" spellCheck={false} autoCapitalize="none"
          autoComplete="off" required maxLength={64} aria-describedby="room-discovery-help"/>
      </label>
      <p id="room-discovery-help">{t('Enter the private IP and port from your team’s discovery service. This setting is saved on this workbench for this room.',
        '填写队内发现服务给出的内网 IP 和端口。该设置只保存在本机，仅对这个群生效。')}</p>
      <div className="room-network-actions">
        <button type="submit" className="button" disabled={saving || !value.trim() || value.trim() === address}>{t('Save address','保存地址')}</button>
        <button type="button" className="room-network-reset" disabled={saving || !address} onClick={() => save(null)}>{t('Restore default','恢复默认')}</button>
      </div>
      <div role="status">{saving ? t('Saving…','正在保存…') : feedback === 'saved' ? t('Team discovery address saved.','队内发现地址已保存。')
        : feedback === 'restored' ? t('Default discovery restored.','已恢复默认发现设置。') : ''}</div>
    </form>
  </details>;
}

export function RoomConnection({ project, runAction }) {
  const { t,locale } = useLocale();
  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState(null);
  const room = project.peerRoom;
  if (!room) return <div className="room-connection">{t('Local workspace · cross-device sync is off','本机工作台 · 尚未开启跨设备同步')}</div>;
  const summary = room.paused ? t('Sync paused on this device','本机已暂停同步') :
    room.connected === 0 ? t('Waiting for another device · messages saved here','等待队友设备连接 · 消息已保存在本机') :
      t(room.connected === 1 ? '1 device connected' : room.connected + ' devices connected','已连接 ' + room.connected + ' 台设备');

  async function check() {
    setChecking(true);
    try {
      const result = await runAction('connection-check', {});
      setReport(result && { ...result, discoveryAddress:room.discoveryAddress });
    }
    finally { setChecking(false); }
  }

  return <div className="room-connection">
    <div className="room-connection-bar"><span><Radio size={13}/>{summary}</span>
      {!room.paused && <button type="button" onClick={check} disabled={checking}>{checking ? t('Checking…','正在检查…') : t('Check connection','检查连接')}</button>}
    </div>
    {!room.paused && report && report.discoveryAddress === room.discoveryAddress && <div className="room-check-result" role="status">
      <span>{t('Last check','上次检查')} <time dateTime={report.checkedAt}>{new Date(report.checkedAt).toLocaleString(locale, {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})}</time></span>
      {report.devices.map(device => {
        const names = project.members.filter(m => m.peer === device.id && m.kind === 'human').map(m => m.name);
        return <div key={device.id}><strong>{names.join(', ') || t('Device ','设备 ') + device.id.slice(0,6)}</strong>
          {' · '}{device.status === 'replied' ? t('Workbench replied','工作台已应答') + ' · ' + device.rttMs + ' ms' : t(...states[device.status])}</div>;
      })}
      {!report.devices.length && <div>{t('No device connected at the time of this check. Keep both workbenches open with the same room code and check again.', '检查时没有连接设备。请确认两边都打开工作台、使用同一群码，再检查一次。')}</div>}
    </div>}
    {Object.hasOwn(room, 'discoveryAddress') && <NetworkSettings address={room.discoveryAddress} runAction={runAction} onSaved={() => setReport(null)}/>}
  </div>;
}
