// What the node half answers and the page reads. Plain data both ways, because it crosses a route and
// then a worker port.

export const PLUGIN_ID = 'devtunnel'
const BASE = `/v1/p/${PLUGIN_ID}`
export const STATE_PATH = `${BASE}/state`
export const LOGIN_PATH = `${BASE}/login`
export const LOGOUT_PATH = `${BASE}/logout`
export const TUNNELS_PATH = `${BASE}/tunnels`
export const HOST_PATH = `${BASE}/host`
export const CONNECT_PATH = `${BASE}/connect`
export const NAMES_PATH = `${BASE}/names`
export const CHECKS_PATH = `${BASE}/checks`
export const REFRESH_PATH = `${BASE}/refresh`
export const HOSTS_PATH = `${BASE}/hosts`
export const TRUST_PATH = `${BASE}/trust`
export const CHANGED_CHANNEL = `plugin:${PLUGIN_ID}:changed`

/** Tunnels this plugin creates carry this label, so it knows which ones it may change. */
export const MANAGED_LABEL = 'acorn'

export type Cli = { installed: true; version: string } | { installed: false; install: string }

export type Account =
  | { state: 'signed-out' }
  | { state: 'signing-in'; url: string | null; code: string | null }
  | { state: 'signed-in'; label: string }

export type Tunnel = {
  id: string
  /** Made by this plugin, so the page may add ports to it or delete it. */
  managed: boolean
  ports: number[]
  /** Some machine hosts it right now, maybe this one. */
  hosted: boolean
}

export type RunStatus = 'starting' | 'running' | 'failed' | 'stopped'

export type Run = {
  tunnelId: string
  status: RunStatus
  error: string | null
  /** Start again whenever this Node starts. */
  autostart: boolean
  /** The last lines the process printed. */
  log: string[]
}

/** One port a connection put on this machine. `bridged` means the plugin listens on `remotePort`
 *  and passes it on to `localPort`, because the operating system wouldn't let devtunnel have it. */
export type Forward = { remotePort: number; localPort: number; bridged: boolean }

export type Connection = Run & { forwards: Forward[] }

export type HostName = { name: string; port: number }

export type Check = { ok: boolean | null; text: string }

/** A certificate this machine could trust, as the page shows it before asking. */
export type Certificate = {
  /** SHA-256 of the certificate, 64 lowercase hex digits. */
  sha256: string
  subject: string
  /** The names it's issued for. Empty for an authority. */
  names: string[]
  /** It signs other certificates, so trusting it trusts every site it vouches for. */
  authority: boolean
}

export type HostNameCheck = HostName & {
  resolves: Check
  portOpen: Check
  certificate: Check
  app: Check
  /** The self-signed certificate at the top of what the app sent, when trusting it fixes `certificate`. */
  trust: (Certificate & { pem: string }) | null
}

export type State = {
  platform: NodeJS.Platform
  cli: Cli
  account: Account
  tunnels: Tunnel[]
  /** Why the tunnel list is empty, when it couldn't be read. */
  tunnelsError: string | null
  hosting: Run[]
  connections: Connection[]
  hostNames: HostName[]
  /** Where this machine's hosts file lives. */
  hostsFile: string
  /** Certificates this plugin added to the login keychain, so the page can take them out again. */
  trusted: Certificate[]
}

/** devtunnel's own rule, near enough: lowercase letters, digits and dashes, 3 to 60 long. Also keeps a
 *  name from starting with a dash, where the CLI would read it as an option. */
export const TUNNEL_ID = /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9](?:\.[a-z0-9]+)?$/

export const HOST_NAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i

export const SHA256 = /^[0-9a-f]{64}$/

export const isPort = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65_535
