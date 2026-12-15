import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { CoreProcService } from 'acorn-plugin-types'
import {
  MANAGED_LABEL,
  type Account,
  type Cli,
  type Connection,
  type HostName,
  type HostNameCheck,
  type Run,
  type State,
  type Tunnel,
} from '../wire.ts'
import { hostsCommand } from './hosts.ts'
import { firstLine, isHostReady, parseForward, parseJson, parseLoginPrompt, parseTunnel, parseTunnelIds, parseUser, parseVersion } from './parse.ts'
import { createProcesses, isOurs, type Managed } from './processes.ts'
import type { Store } from './store.ts'

// Everything the routes do, over the devtunnel CLI. Short commands go through acorn's process broker.
// `host`, `connect` and a sign-in run until stopped, so the plugin starts and owns those itself.

const CLI = 'devtunnel'
/** list and show go to Microsoft's service, which can be slow. */
const CLI_TIMEOUT_MS = 30_000
/** How long a tunnel list stays fresh. Anything this plugin changes clears it at once. */
const TUNNELS_TTL_MS = 30_000
/** `devtunnel host` normally says it's ready. If it's still running this long after starting without
 *  saying so, treat it as running rather than leave the row spinning. */
const HOST_READY_FALLBACK_MS = 20_000
/** The ports macOS keeps from ordinary users on 127.0.0.1, which the bridge covers. */
const PRIVILEGED_BELOW = 1024
/** The hosts file and the keychain change behind macOS's own password prompt, which waits on a person. */
const PROMPT_TIMEOUT_MS = 120_000

const INSTALL: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'brew install --cask devtunnel',
  win32: 'winget install Microsoft.devtunnel',
  linux: 'curl -sL https://aka.ms/DevTunnelCliInstall | bash',
}

export class Refusal extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

type Proc = Pick<CoreProcService, 'runProcess' | 'brokerEnv'>

export function createService(deps: {
  proc: Proc
  store: Store
  folder: string
  helper: string
  nodePath: string
  changed: () => void
  audit: (action: 'host' | 'connect' | 'hosts' | 'trust', details: Record<string, string | number>) => void
  platform?: NodeJS.Platform
}) {
  const platform = deps.platform ?? process.platform
  const { store } = deps
  const env = () => deps.proc.brokerEnv({})
  const processes = createProcesses({ changed: deps.changed, recordPids: (pids) => store.write({ pids }) })

  const run = (args: string[], timeoutMs = CLI_TIMEOUT_MS) =>
    deps.proc.runProcess({ file: CLI, args, cwd: deps.folder, timeoutMs, env: {} })

  let cli: Cli | null = null
  let account: { signedIn: false } | { signedIn: true; label: string } | null = null
  let tunnels: { at: number; list: Tunnel[]; error: string | null } | null = null
  /** Ports each connection forwards, by tunnel. */
  const forwards = new Map<string, Map<number, number>>()
  /** Every process key started since the Node started. */
  const known = new Set<string>()
  const keysOf = (prefix: string) => [...known].filter((key) => key.startsWith(`${prefix}:`))

  const forget = () => {
    tunnels = null
  }

  async function readCli(): Promise<Cli> {
    if (cli?.installed) return cli
    const result = await run(['--version'], 10_000)
    const version = result.code === 0 ? parseVersion(result.stdout) : null
    cli = version ? { installed: true, version } : { installed: false, install: INSTALL[platform] ?? 'See https://aka.ms/devtunnels/docs' }
    return cli
  }

  async function readAccount(): Promise<Account> {
    const login = processes.get('login')
    if (login && (login.status === 'starting' || login.status === 'running')) {
      const prompt = login.log.map(parseLoginPrompt).find(Boolean) ?? null
      return { state: 'signing-in', url: prompt?.url ?? null, code: prompt?.code ?? null }
    }
    if (!account) {
      const result = await run(['user', 'show', '-j'])
      account = parseUser(parseJson(result.stdout))
    }
    return account.signedIn ? { state: 'signed-in', label: account.label } : { state: 'signed-out' }
  }

  async function readTunnels(): Promise<{ list: Tunnel[]; error: string | null }> {
    if (tunnels && Date.now() - tunnels.at < TUNNELS_TTL_MS) return tunnels
    const listed = await run(['list', '-j'])
    if (listed.code !== 0) {
      const error = firstLine(listed.stderr || listed.stdout, `devtunnel list exited with ${listed.code}`)
      const signedOut = /login required/i.test(error)
      // The sign-in ran out while the Node was up, so ask again next time rather than show the old account.
      if (signedOut) account = null
      tunnels = { at: Date.now(), list: [], error: signedOut ? 'Sign in to see your tunnels.' : error }
      return tunnels
    }
    const ids = parseTunnelIds(parseJson(listed.stdout))
    const list = await Promise.all(
      ids.map(async (id) => {
        const shown = await run(['show', id, '-j'])
        return parseTunnel(id, shown.code === 0 ? parseJson(shown.stdout) : null)
      }),
    )
    tunnels = { at: Date.now(), list: list.sort((a, b) => a.id.localeCompare(b.id)), error: null }
    return tunnels
  }

  async function managedTunnel(id: string): Promise<Tunnel> {
    forget()
    const tunnel = (await readTunnels()).list.find((entry) => entry.id === id || entry.id.split('.')[0] === id)
    if (!tunnel) throw new Refusal(404, `There's no tunnel called ${id} on this account.`)
    if (!tunnel.managed) throw new Refusal(409, `${id} wasn't made here, so this page leaves it alone.`)
    return tunnel
  }

  async function mustRun(args: string[]): Promise<void> {
    const result = await run(args)
    forget()
    if (result.spawnError) throw new Refusal(503, `devtunnel couldn't start: ${result.spawnError}`)
    if (result.code !== 0) throw new Refusal(502, firstLine(result.stderr || result.stdout, `devtunnel exited with ${result.code}`))
  }

  const view = (managed: Managed | undefined, tunnelId: string, autostart: boolean): Run => ({
    tunnelId,
    status: managed?.status ?? 'stopped',
    error: managed?.error ?? null,
    autostart,
    log: managed?.log.slice(-50) ?? [],
  })

  /** Every tunnel with a row: the ones marked to start with the Node, and any started since. */
  function runs(prefix: 'host' | 'connect', autostart: string[]): string[] {
    const ids = new Set(autostart)
    for (const key of keysOf(prefix)) ids.add(key.slice(prefix.length + 1))
    return [...ids].sort()
  }

  function connection(id: string, autostart: boolean): Connection {
    const managed = processes.get(`connect:${id}`)
    const base = view(managed, id, autostart)
    const ports = forwards.get(id) ?? new Map<number, number>()
    let error = base.error
    const list = [...ports].map(([remotePort, localPort]) => {
      const bridge = processes.get(`bridge:${id}:${remotePort}`)
      if (bridge?.status === 'failed' && !error) error = bridge.error
      const bridged = !!bridge && (bridge.status === 'starting' || bridge.status === 'running')
      return { remotePort, localPort, bridged }
    })
    return { ...base, error, forwards: list.sort((a, b) => a.remotePort - b.remotePort) }
  }

  function startBridge(id: string, remotePort: number, localPort: number) {
    const key = `bridge:${id}:${remotePort}`
    known.add(key)
    processes.start(key, {
      file: deps.nodePath,
      args: [deps.helper, 'bridge', String(remotePort), String(localPort)],
      env: env(),
      onLine: (line, managed) => {
        if (/^Listening on/.test(line)) managed.status = 'running'
      },
    })
  }

  function stopBridges(id: string) {
    for (const key of keysOf(`bridge:${id}`)) processes.stop(key)
  }

  async function runChecks(names: HostName[]): Promise<HostNameCheck[]> {
    if (!names.length) return []
    const result = await deps.proc.runProcess({
      file: deps.nodePath,
      args: [deps.helper, 'check'],
      cwd: deps.folder,
      stdin: JSON.stringify({ names }),
      timeoutMs: 60_000,
    })
    const parsed = parseJson(result.stdout)
    if (!Array.isArray(parsed)) throw new Refusal(500, firstLine(result.stderr, 'The checks stopped without an answer.'))
    return parsed as HostNameCheck[]
  }

  const KEYCHAIN = join(homedir(), 'Library/Keychains/login.keychain-db')
  const certFolder = join(deps.folder, 'trusted')
  const certFile = (sha256: string) => join(certFolder, `${sha256}.pem`)

  // shortcut: macOS only, because it has one password prompt every Node can raise; Windows and Linux
  // keep the copy-a-line fixes until someone needs them there.
  const onlyMac = () => {
    if (platform !== 'darwin') throw new Refusal(501, 'This works on macOS only. Make the change by hand on this machine.')
  }

  /** Runs a command that asks the person for their password, and says so when they cancel. */
  async function prompted(file: string, args: string[]): Promise<void> {
    const result = await deps.proc.runProcess({ file, args, cwd: deps.folder, timeoutMs: PROMPT_TIMEOUT_MS, env: {} })
    if (result.code === 0) return
    const why = `${result.stderr}\n${result.stdout}`
    if (/cancel|-128/i.test(why)) throw new Refusal(409, 'Cancelled. Nothing changed.')
    throw new Refusal(500, firstLine(result.stderr || result.stdout, `${file} failed with exit code ${result.code}.`))
  }

  return {
    async state(): Promise<State> {
      const [cliNow, saved] = [await readCli(), store.read()]
      const signedOut = { account: { state: 'signed-out' } as Account, tunnels: [], tunnelsError: null }
      const live = cliNow.installed
        ? await (async () => {
            const accountNow = await readAccount()
            if (accountNow.state !== 'signed-in') return { ...signedOut, account: accountNow }
            const { list, error } = await readTunnels()
            return { account: accountNow, tunnels: list, tunnelsError: error }
          })()
        : signedOut
      return {
        platform,
        cli: cliNow,
        ...live,
        hosting: runs('host', saved.autostartHost).map((id) =>
          view(processes.get(`host:${id}`), id, saved.autostartHost.includes(id)),
        ),
        connections: runs('connect', saved.autostartConnect).map((id) => connection(id, saved.autostartConnect.includes(id))),
        hostNames: saved.hostNames,
        hostsFile: platform === 'win32' ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/hosts',
        trusted: saved.trusted,
      }
    },

    refresh(): void {
      cli = cli?.installed ? cli : null
      account = null
      forget()
    },

    login(provider: 'github' | 'microsoft'): void {
      known.add('login')
      processes.start('login', {
        file: CLI,
        args: ['user', 'login', '-d', ...(provider === 'github' ? ['-g'] : ['-e'])],
        env: env(),
        onLine: (line, managed) => {
          if (parseLoginPrompt(line)) managed.status = 'running'
        },
        onExit: () => {
          account = null
          forget()
        },
      })
    },

    cancelLogin(): void {
      processes.stop('login')
    },

    async logout(): Promise<void> {
      for (const key of [...keysOf('host'), ...keysOf('connect'), ...keysOf('bridge')]) processes.stop(key)
      await mustRun(['user', 'logout'])
      account = null
    },

    async createTunnel(id: string, ports: number[]): Promise<void> {
      // No `--allow-anonymous`: a tunnel made here reaches only the account that made it.
      await mustRun(['create', id, '-l', MANAGED_LABEL])
      for (const port of ports) await mustRun(['port', 'create', id, '-p', String(port)])
    },

    async deleteTunnel(id: string): Promise<void> {
      await managedTunnel(id)
      processes.stop(`host:${id}`)
      await mustRun(['delete', id, '-f'])
      store.write({ autostartHost: store.read().autostartHost.filter((entry) => entry !== id) })
    },

    async addPort(id: string, port: number): Promise<void> {
      await managedTunnel(id)
      await mustRun(['port', 'create', id, '-p', String(port)])
    },

    async removePort(id: string, port: number): Promise<void> {
      await managedTunnel(id)
      await mustRun(['port', 'delete', id, '-p', String(port)])
    },

    async startHost(id: string): Promise<void> {
      const tunnel = await managedTunnel(id)
      const key = `host:${id}`
      known.add(key)
      const managed = processes.start(key, {
        file: CLI,
        args: ['host', id],
        env: env(),
        onLine: (line, current) => {
          if (isHostReady(line)) current.status = 'running'
        },
      })
      setTimeout(() => {
        if (managed.status === 'starting' && managed.child) {
          managed.status = 'running'
          deps.changed()
        }
      }, HOST_READY_FALLBACK_MS).unref()
      deps.audit('host', { tunnel: id, ports: tunnel.ports.join(', ') || 'none' })
    },

    stopHost(id: string): void {
      processes.stop(`host:${id}`)
      // The list says whether the tunnel is hosted, and this Node just stopped.
      forget()
    },

    connect(id: string): void {
      const key = `connect:${id}`
      known.add(key)
      stopBridges(id)
      const ports = new Map<number, number>()
      forwards.set(id, ports)
      processes.start(key, {
        file: CLI,
        args: ['connect', id],
        env: env(),
        onLine: (line, managed) => {
          const forward = parseForward(line)
          if (!forward || ports.has(forward.remotePort)) return
          ports.set(forward.remotePort, forward.localPort)
          managed.status = 'running'
          // devtunnel couldn't have the port itself. Below 1024 on macOS that's the operating
          // system's rule, not something else holding it, so the bridge can take it.
          if (platform === 'darwin' && forward.remotePort < PRIVILEGED_BELOW && forward.localPort !== forward.remotePort) {
            startBridge(id, forward.remotePort, forward.localPort)
          }
        },
        onExit: () => stopBridges(id),
      })
      deps.audit('connect', { tunnel: id })
    },

    disconnect(id: string): void {
      processes.stop(`connect:${id}`)
      stopBridges(id)
    },

    setAutostart(kind: 'host' | 'connect', id: string, on: boolean): void {
      const field = kind === 'host' ? 'autostartHost' : 'autostartConnect'
      const rest = store.read()[field].filter((entry) => entry !== id)
      store.write({ [field]: on ? [...rest, id] : rest })
    },

    setHostNames(names: HostName[]): void {
      store.write({ hostNames: names })
    },

    checks: (): Promise<HostNameCheck[]> => runChecks(store.read().hostNames),

    /** Writes the host names into the hosts file, pointing at this machine. An empty list takes the
     *  plugin's lines out. */
    async updateHostsFile(): Promise<void> {
      onlyMac()
      const names = [...new Set(store.read().hostNames.map((entry) => entry.name))]
      const prompt = names.length
        ? `Dev tunnels wants to point ${names.join(', ')} at this Mac in /etc/hosts.`
        : 'Dev tunnels wants to take its lines out of /etc/hosts.'
      await prompted('/usr/bin/osascript', [
        '-e', 'on run argv',
        '-e', 'do shell script (item 1 of argv) with prompt (item 2 of argv) with administrator privileges',
        '-e', 'end run',
        hostsCommand(names), prompt,
      ])
      deps.audit('hosts', { names: names.join(', ') || 'none' })
    },

    /** Adds the certificate the page showed for a name to the login keychain, trusted for websites.
     *  Fetched again here and compared, so what gets trusted is what the person saw. */
    async trust(name: string, port: number, sha256: string): Promise<void> {
      onlyMac()
      const [check] = await runChecks([{ name, port }])
      const cert = check?.trust
      if (cert?.sha256 !== sha256) throw new Refusal(409, `${name} isn't showing that certificate any more. Check again.`)
      mkdirSync(certFolder, { recursive: true })
      writeFileSync(certFile(sha256), cert.pem)
      await prompted('/usr/bin/security', ['add-trusted-cert', '-r', 'trustRoot', '-p', 'ssl', '-k', KEYCHAIN, certFile(sha256)])
      const { pem: _, ...kept } = cert
      store.write({ trusted: [...store.read().trusted.filter((known) => known.sha256 !== sha256), kept] })
      deps.changed()
      deps.audit('trust', { name, certificate: cert.subject, sha256 })
    },

    /** Takes a certificate this plugin trusted out of the login keychain again. */
    async untrust(sha256: string): Promise<void> {
      onlyMac()
      if (!store.read().trusted.some((known) => known.sha256 === sha256)) throw new Refusal(404, "Dev tunnels didn't trust that certificate.")
      // Someone may have removed the trust in Keychain Access already, which fails here and is fine.
      await prompted('/usr/bin/security', ['remove-trusted-cert', certFile(sha256)]).catch((error) => {
        if (error instanceof Refusal && error.status === 409) throw error
      })
      // Only the trust grants access; leaving the certificate behind would just be clutter, so a failure here is ignored.
      await deps.proc.runProcess({ file: '/usr/bin/security', args: ['delete-certificate', '-Z', sha256.toUpperCase(), KEYCHAIN], cwd: deps.folder, timeoutMs: 10_000, env: {} })
      rmSync(certFile(sha256), { force: true })
      store.write({ trusted: store.read().trusted.filter((known) => known.sha256 !== sha256) })
      deps.changed()
    },

    /** Ends what a crash left running, then starts what's marked to start with this Node. */
    async boot(): Promise<void> {
      const { pids, autostartHost, autostartConnect } = store.read()
      const probe = async (file: string, args: string[]) => {
        const result = await deps.proc.runProcess({ file, args, cwd: deps.folder, timeoutMs: 5_000 })
        return { code: result.code, stdout: result.stdout }
      }
      for (const pid of Object.values(pids)) {
        if (!(await isOurs(pid, probe))) continue
        try {
          process.kill(pid, 'SIGTERM')
        } catch {
          // Gone between the check and the kill.
        }
      }
      store.write({ pids: {} })
      if (!autostartHost.length && !autostartConnect.length) return
      if (!(await readCli()).installed || (await readAccount()).state !== 'signed-in') return
      for (const id of autostartHost) await this.startHost(id).catch(() => {})
      for (const id of autostartConnect) this.connect(id)
    },

    dispose(): void {
      processes.stopAll()
    },
  }
}

export type Service = ReturnType<typeof createService>
