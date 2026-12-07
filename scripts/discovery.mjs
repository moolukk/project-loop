import { existsSync, realpathSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import DHT from 'hyperdht';
import { isPrivateAddress } from '../server/discovery-address.mjs';

export { isPrivateAddress };

export async function startDiscovery(host, port = 49751) {
  if (!isPrivateAddress(host)) throw Error('Choose a LAN, private VPN or loopback IPv4 address.');
  if (!Number.isInteger(port) || port < 1 || port > 65533) throw Error('Choose a starting UDP port between 1 and 65533.');
  const nodes = [];
  async function close() { await Promise.allSettled(nodes.map(node => node.destroy())); }
  const endpoint = host + ':' + port;
  try {
    // Peers need persistent routing nodes in addition to the initial bootstrap contact.
    for (let offset = 0; offset < 3; offset++) {
      const node = offset === 0
        ? DHT.bootstrapper(port, host, {host})
        : new DHT({host, port:port + offset, anyPort:false, bootstrap:[endpoint], ephemeral:false, firewalled:false});
      nodes.push(node);
      await node.fullyBootstrapped();
      if (node.address().host !== host || node.address().port !== port + offset) {
        throw Error('Could not bind all three discovery ports on the selected interface.');
      }
    }
    return { endpoint, close };
  } catch (error) { await close(); throw error; }
}

if (import.meta.main ?? (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)) {
  try {
    const { values } = parseArgs({ options:{ host:{type:'string'}, port:{type:'string'} } });
    if (!values.host) {
      console.log('Choose the interface your teammates can reach. Start with:');
      const addresses = Object.values(networkInterfaces()).flat().filter(n => n && !n.internal && isPrivateAddress(n.address));
      for (const { address } of addresses) console.log('  npm run discovery -- --host ' + address);
      if (!addresses.length) console.log('  npm run discovery -- --host <private IPv4>');
      process.exitCode = 1;
    } else {
      const port = Number(values.port ?? 49751);
      const service = await startDiscovery(values.host, port);
      console.log('Team discovery is ready on ' + values.host + ', UDP ' + port + '–' + (port + 2) + '.');
      console.log('On both workbenches open Project room → Network settings → Team discovery address:');
      console.log(service.endpoint);
      process.once('SIGINT', service.close);
      process.once('SIGTERM', service.close);
    }
  } catch (error) {
    const message = error.code === 'EADDRINUSE'
      ? 'A discovery port is in use. Choose another three-port range with --port <start>.'
      : error.message;
    process.stderr.write('Team discovery: ' + message + '\n', () => process.exit(1));
  }
}
