import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOST_NAME, isPort, TUNNEL_ID, type HostName } from '../wire.ts'

// What the plugin remembers on this Node, as one JSON file in its own data folder: which tunnels to
// start with the Node, the host names to check, and the pids it left running.

export type Saved = {
  autostartHost: string[]
  autostartConnect: string[]
  hostNames: HostName[]
  pids: Record<string, number>
}

const EMPTY: Saved = { autostartHost: [], autostartConnect: [], hostNames: [], pids: {} }

const ids = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && TUNNEL_ID.test(id)) : []

export function parseHostNames(value: unknown): HostName[] | null {
  if (!Array.isArray(value) || value.length > 64) return null
  const names: HostName[] = []
  for (const entry of value) {
    const name = typeof entry?.name === 'string' ? entry.name.trim().toLowerCase() : ''
    if (!HOST_NAME.test(name) || !isPort(entry?.port)) return null
    if (!names.some((known) => known.name === name && known.port === entry.port)) names.push({ name, port: entry.port })
  }
  return names
}

export function createStore(folder: string) {
  const file = join(folder, 'state.json')
  let saved: Saved = { ...EMPTY }
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const pids: Record<string, number> = {}
    for (const [key, pid] of Object.entries(raw?.pids ?? {})) if (Number.isInteger(pid) && (pid as number) > 0) pids[key] = pid as number
    saved = {
      autostartHost: ids(raw?.autostartHost),
      autostartConnect: ids(raw?.autostartConnect),
      hostNames: parseHostNames(raw?.hostNames) ?? [],
      pids,
    }
  } catch {
    // No file yet, or one this version can't read: start empty.
  }

  return {
    read: (): Saved => saved,
    write(change: Partial<Saved>): void {
      saved = { ...saved, ...change }
      mkdirSync(folder, { recursive: true })
      // Written beside and renamed over, so a crash mid-write leaves the last good file.
      writeFileSync(`${file}.tmp`, JSON.stringify(saved, null, 2))
      renameSync(`${file}.tmp`, file)
    },
  }
}

export type Store = ReturnType<typeof createStore>
