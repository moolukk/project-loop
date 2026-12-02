import { isIPv4 } from 'node:net';

export function isPrivateAddress(address) {
  if (!isIPv4(address)) return false;
  const [a,b] = address.split('.').map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

export function isTeamEndpoint(value) {
  if (typeof value !== 'string' || value.length > 21) return false;
  const [host, port, ...extra] = value.split(':');
  return !extra.length && isPrivateAddress(host) && /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535;
}
