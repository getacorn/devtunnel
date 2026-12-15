import type { Check, Forward, HostNameCheck, RunStatus } from '../wire.ts'

// The page's pure helpers, kept out of the components so they have tests.

export const message = (failure: unknown): string => (failure instanceof Error ? failure.message : String(failure))

/** `443, 5100 5101` as ports. Null when any piece isn't a port. */
export function parsePorts(text: string): number[] | null {
  const pieces = text.split(/[\s,]+/).filter(Boolean)
  const ports = pieces.map(Number)
  if (!ports.every((port) => Number.isInteger(port) && port >= 1 && port <= 65_535)) return null
  return [...new Set(ports)]
}

/** `dev.example.test:5100` as a name and a port, 443 when none is given. */
export function parseHostName(text: string): { name: string; port: number } | null {
  const match = /^\s*(?:https?:\/\/)?([a-z0-9.-]+)(?::(\d{1,5}))?\/?\s*$/i.exec(text)
  if (!match) return null
  const port = match[2] ? Number(match[2]) : 443
  return port >= 1 && port <= 65_535 ? { name: match[1]!.toLowerCase(), port } : null
}

export const hostsLine = (name: string) => `127.0.0.1 ${name}`

export const siteUrl = (name: string, port: number) => `https://${name}${port === 443 ? '' : `:${port}`}/`

export const STATUS_TONE: Record<RunStatus, 'ok' | 'warn' | 'danger' | 'neutral'> = {
  starting: 'warn',
  running: 'ok',
  failed: 'danger',
  stopped: 'neutral',
}

export const STATUS_LABEL: Record<RunStatus, string> = {
  starting: 'Starting',
  running: 'Running',
  failed: 'Failed',
  stopped: 'Stopped',
}

export function forwardText(forward: Forward): string {
  if (forward.localPort === forward.remotePort) return `${forward.remotePort} on 127.0.0.1:${forward.localPort}`
  if (forward.bridged) return `${forward.remotePort} on 127.0.0.1:${forward.remotePort}, through ${forward.localPort}`
  return `${forward.remotePort} on 127.0.0.1:${forward.localPort}, not ${forward.remotePort}`
}

/** A port that landed somewhere other than its own number, which breaks links that name the port. */
export const misplaced = (forward: Forward) => forward.localPort !== forward.remotePort && !forward.bridged

export const checkTone = (check: Check): 'ok' | 'danger' | 'muted' => (check.ok === null ? 'muted' : check.ok ? 'ok' : 'danger')

/** Every check that ran passed, and the site is HTTPS, so the browser can open it. */
export const openable = (check: HostNameCheck) =>
  check.resolves.ok === true && check.portOpen.ok === true && check.certificate.ok === true && check.app.ok === true

/** Ports a shared tunnel exposes beyond one app. */
export const WIDE_PORTS = new Set([80, 443])
