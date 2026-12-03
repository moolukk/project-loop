// Loaded only by the isolated CI rehearsal. Never print room keys, peer IDs or messages.
const runtime = require('node:module').createRequire(require('node:path').resolve('package.json'))
const realDHT = runtime('hyperdht')
require.cache[runtime.resolve('hyperdht')].exports = class ObservedDHT extends realDHT {
  constructor (opts) {
    super(opts)
    setInterval(() => {
      const addr = this.remoteAddress()
      const requests = this.stats.requests
      console.error('loop-net dht', JSON.stringify({
        bound: this.address(), observed: addr && { host: addr.host, port: addr.port },
        nodes: this.nodes.length, bootstrapped: this.bootstrapped, ephemeral: this.ephemeral, firewalled: this.firewalled,
        tx: requests.total, rx: requests.responses, timeout: requests.timeouts
      }))
    }, 10000).unref()
  }
}
const realSwarm = runtime('hyperswarm')
require.cache[runtime.resolve('hyperswarm')].exports = class ObservedSwarm extends realSwarm {
  constructor (opts) {
    super(opts)
    setInterval(() => console.error('loop-net swarm', JSON.stringify({
      relays: this.server.relayAddresses?.length, peers: this.peers.size, connected: this.connections.size,
      connects: this.stats.connects, punch: this.dht.stats.punches, relay: this.dht.stats.relaying
    })), 10000).unref()
  }
}
