const excludedDirectories = new Set(['node_modules','dist','build','target','coverage','vendor','__pycache__']);
export function validPath(path) {
  return typeof path === 'string' && path.length > 0 && path.length <= 500 && !/[\\:\[\]\x00-\x1f]/.test(path) &&
    path.split('/').every(part => part && !part.startsWith('.') && !excludedDirectories.has(part)) &&
    !/\.(?:pem|key|p12|pfx)$/i.test(path);
}
export function fileReference(path, line) {
  return validPath(path) && Number.isSafeInteger(line) && line > 0 ? '[[' + path + ':' + line + ']]' : '';
}
export function referenceParts(text) {
  return String(text || '').split(/(\[\[[^\[\]\r\n]{1,500}:\d{1,8}\]\])/g).map(part => {
    const match = /^\[\[(.+):(\d+)\]\]$/.exec(part);
    return match && fileReference(match[1], Number(match[2])) ? {path:match[1],line:Number(match[2])} : part;
  });
}
export function indexFolder(files) {
  const entries = new Map();
  for (const file of files) {
    const path = file.webkitRelativePath.split('/').slice(1).join('/');
    if (validPath(path)) entries.set(path, file);
  }
  return entries;
}
export function fileTree(paths) {
  const root = new Map();
  for (const path of paths) {
    let branch = root;
    const parts = path.split('/');
    for (const part of parts.slice(0,-1)) {
      if (!branch.has(part)) branch.set(part,new Map());
      branch = branch.get(part);
    }
    branch.set(parts.at(-1),path);
  }
  return root;
}
export async function readSource(file) {
  if (file.size > 512 * 1024) throw Error('size');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.includes(0)) throw Error('binary');
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/\r\n?/g,'\n').split('\n');
}
