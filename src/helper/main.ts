import { connect, createServer } from 'node:net'
import type { HostName } from '../wire.ts'
import { checkName } from './checks.ts'

// A plain Node process the node half starts, because the plugin's worker has no network. Two jobs:
//
//   helper.js check            reads { names } on stdin, prints the checks as JSON
//   helper.js bridge 443 52101 listens on 443 and passes each loopback connection to 127.0.0.1:52101
//
// The bridge exists for macOS, which lets an ordinary user listen on a port under 1024 only on every
// interface, not on 127.0.0.1 alone. So it listens everywhere and drops anyone who isn't this machine.

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

function bridge(listenPort: number, targetPort: number): void {
  const server = createServer((client) => {
    if (!LOOPBACK.has(client.remoteAddress ?? '')) return client.destroy()
    const upstream = connect({ host: '127.0.0.1', port: targetPort })
    client.pipe(upstream).pipe(client)
    const close = () => {
      client.destroy()
      upstream.destroy()
    }
    client.once('error', close).once('close', close)
    upstream.once('error', close).once('close', close)
  })
  server.once('error', (error) => {
    console.error(`Couldn't listen on port ${listenPort}: ${error.message}`)
    process.exit(1)
  })
  server.listen(listenPort, '0.0.0.0', () => console.log(`Listening on port ${listenPort} for 127.0.0.1:${targetPort}`))
}

async function readStdin(): Promise<string> {
  let text = ''
  for await (const chunk of process.stdin) text += chunk
  return text
}

const [mode, ...rest] = process.argv.slice(2)
if (mode === 'check') {
  const { names } = JSON.parse(await readStdin()) as { names: HostName[] }
  process.stdout.write(JSON.stringify(await Promise.all(names.map(checkName))))
} else if (mode === 'bridge') {
  bridge(Number(rest[0]), Number(rest[1]))
}
