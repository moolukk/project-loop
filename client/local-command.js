const bundle = window.projectLoopMac;
export const nativeMac = Boolean(bundle);
const quote = text => "'" + text.replaceAll("'", "'\\''") + "'";

export function nodeTool(script) {
  return bundle ? quote(bundle.node) + ' ' + quote(bundle.runtime + '/' + script) : 'node ' + script;
}

export function installerCommand(command) {
  return bundle && command.startsWith('node ') ? quote(bundle.node) + command.slice(4) : command;
}
