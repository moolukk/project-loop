import { readFile } from 'node:fs/promises';

try {
  const origin = new URL(process.env.LOOP_ORIGIN || 'http://127.0.0.1:4738');
  if (origin.hostname !== '127.0.0.1') throw new Error('此方式只用于 127.0.0.1 上的工作台');
  const key = (await readFile(process.env.LOOP_LOCAL_KEY_FILE || '.loop/local-login-key', 'utf8')).trim();
  const response = await fetch(new URL('/auth/local/ticket', origin), {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  if (process.argv.includes('--open') && process.platform === 'win32') {
    const { openWindowsWorkbench } = await import('./windows-window.mjs');
    const link = new URL(data.url);
    if (link.origin !== origin.origin) throw new Error('登录链接与本机工作台地址不一致。');
    await openWindowsWorkbench(link.href);
  } else if (process.argv.includes('--open') && process.platform === 'darwin') {
    const { execFileSync } = await import('node:child_process');
    execFileSync('open', [data.url]);
    console.log('已向浏览器打开一次性 GitHub 登录页面。');
  } else {
    console.log(data.url);
  }
} catch (error) {
  console.error(error.code === 'ENOENT' ? '请先使用 LOOP_LOCAL_GITHUB=1 启动工作台。' : error.message);
  process.exitCode = 1;
}
