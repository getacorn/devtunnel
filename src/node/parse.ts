import { MANAGED_LABEL, type Tunnel } from '../wire.ts'

// Reading what the devtunnel CLI prints. Kept apart from the processes so each rule has a test, and
// lenient about field names, because the CLI's JSON isn't a published contract.

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** `devtunnel --version` prints a banner and then `CLI version: 1.0.2214+1f0bfebb14`. */
export function parseVersion(text: string): string | null {
  return /CLI version:\s*(\S+)/i.exec(text)?.[1] ?? null
}

/** `devtunnel user show -j`. Signed out reads `{ "status": "Not logged in" }`, and an expired sign-in
 *  still exits 0, so the words decide it. */
export function parseUser(json: unknown): { signedIn: false } | { signedIn: true; label: string } {
  if (!isObject(json)) return { signedIn: false }
  const status = typeof json.status === 'string' ? json.status : ''
  if (/not logged in|expired|login required|unauthori[sz]ed/i.test(status)) return { signedIn: false }
  const name = [json.username, json.userName, json.name, json.email].find((value) => typeof value === 'string' && value)
  const provider = [json.provider, json.loginProvider].find((value) => typeof value === 'string' && value)
  if (typeof name === 'string') return { signedIn: true, label: provider ? `${name} (${provider})` : name }
  return status ? { signedIn: true, label: status.replace(/\.$/, '') } : { signedIn: false }
}

/** The device-code prompt, which arrives as plain text even with `-j`:
 *  `Browse to https://github.com/login/device and enter the code: D601-D4C4`. */
export function parseLoginPrompt(text: string): { url: string; code: string } | null {
  const url = /https:\/\/\S+?(?=[\s.,]*(?:\s|$))/.exec(text)?.[0]
  const code = /\bcode:?\s+([A-Z0-9]{4,}(?:-[A-Z0-9]{4,})?)\b/i.exec(text)?.[1]
  return url && code ? { url, code } : null
}

/** Tunnel ids out of `devtunnel list -j`. */
export function parseTunnelIds(json: unknown): string[] {
  const list = Array.isArray(json) ? json : isObject(json) && Array.isArray(json.tunnels) ? json.tunnels : []
  return list.flatMap((item) => {
    const id = isObject(item) ? item.tunnelId ?? item.id ?? item.name : item
    return typeof id === 'string' && id ? [id] : []
  })
}

/** One tunnel out of `devtunnel show <id> -j`. */
export function parseTunnel(id: string, json: unknown): Tunnel {
  const tunnel = isObject(json) && isObject(json.tunnel) ? json.tunnel : isObject(json) ? json : {}
  const labels = Array.isArray(tunnel.labels) ? tunnel.labels : []
  const ports = Array.isArray(tunnel.ports) ? tunnel.ports : []
  return {
    id: typeof tunnel.tunnelId === 'string' && tunnel.tunnelId ? tunnel.tunnelId : id,
    managed: labels.includes(MANAGED_LABEL),
    ports: ports
      .map((port) => (isObject(port) ? port.portNumber ?? port.port : port))
      .filter((port): port is number => typeof port === 'number')
      .sort((a, b) => a - b),
    hosted: typeof tunnel.hostConnections === 'number' && tunnel.hostConnections > 0,
  }
}

/** `devtunnel host` prints a line like this once the tunnel takes connections. */
export const isHostReady = (line: string): boolean => /ready to accept connections|connect via browser/i.test(line)

/** `devtunnel connect` names each port it forwards:
 *  `Forwarding from 127.0.0.1:52101 to host port 443.` An IPv6 line for the same port can follow. */
export function parseForward(line: string): { localPort: number; remotePort: number } | null {
  const match = /forwarding from (?:\[[^\]]*\]|[\w.]+):(\d+) to host port (\d+)/i.exec(line)
  if (!match) return null
  return { localPort: Number(match[1]), remotePort: Number(match[2]) }
}

/** Short CLI errors read better without the stack the CLI sometimes adds. */
export function firstLine(text: string, fallback: string): string {
  return text.split('\n').map((line) => line.trim()).find(Boolean) ?? fallback
}
