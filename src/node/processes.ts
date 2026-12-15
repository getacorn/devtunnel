import { spawn, type ChildProcess } from 'node:child_process'
import type { RunStatus } from '../wire.ts'

// The long-running children: `devtunnel host`, `devtunnel connect`, a sign-in, and the low-port
// bridge. Each one has a key, a status, and its last lines. The plugin owns them, so `stopAll` runs
// from `dispose`, and the pids go to disk so the next start can end any a crash left behind.

const KEEP_LINES = 200

export type Managed = {
  key: string
  status: RunStatus
  error: string | null
  log: string[]
  child: ChildProcess | null
}

export type StartOptions = {
  file: string
  args: string[]
  env: Record<string, string>
  /** Every output line, stdout and stderr alike. */
  onLine?: (line: string, managed: Managed) => void
  onExit?: (managed: Managed, code: number | null) => void
}

export type Processes = ReturnType<typeof createProcesses>

export function createProcesses(deps: {
  changed: () => void
  /** Called with every live pid whenever one starts or ends. */
  recordPids: (pids: Record<string, number>) => void
}) {
  const all = new Map<string, Managed>()

  const record = () => {
    const pids: Record<string, number> = {}
    for (const managed of all.values()) if (managed.child?.pid && managed.status !== 'stopped') pids[managed.key] = managed.child.pid
    deps.recordPids(pids)
  }

  const kill = (child: ChildProcess) => {
    try {
      // Detached on POSIX, so the whole group goes. Windows has no groups and devtunnel is one process.
      if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGTERM')
      else child.kill()
    } catch {
      // Already gone.
    }
  }

  const push = (managed: Managed, line: string) => {
    managed.log.push(line)
    if (managed.log.length > KEEP_LINES) managed.log.splice(0, managed.log.length - KEEP_LINES)
  }

  return {
    get: (key: string): Managed | undefined => all.get(key),

    /** Starts the process under `key`, after stopping one already there. */
    start(key: string, options: StartOptions): Managed {
      const previous = all.get(key)
      if (previous?.child) kill(previous.child)
      const managed: Managed = { key, status: 'starting', error: null, log: [], child: null }
      all.set(key, managed)

      const child = spawn(options.file, options.args, {
        env: options.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      })
      managed.child = child
      let partial = ''
      const read = (chunk: string) => {
        const lines = (partial + chunk).split(/\r?\n/)
        partial = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.trim()) continue
          push(managed, line)
          options.onLine?.(line, managed)
        }
        deps.changed()
      }
      child.stdout?.setEncoding('utf8').on('data', read)
      child.stderr?.setEncoding('utf8').on('data', read)
      child.on('error', (error) => {
        const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
        managed.status = 'failed'
        managed.error = missing ? `${options.file} isn't installed on this Node.` : `Couldn't start ${options.file}: ${error.message}`
        managed.child = null
        record()
        deps.changed()
      })
      child.on('close', (code, signal) => {
        if (partial.trim()) push(managed, partial)
        // A process replaced under the same key mustn't write over its successor.
        if (all.get(key) !== managed) return
        managed.child = null
        if (managed.status !== 'stopped' && managed.status !== 'failed') {
          managed.status = code === 0 ? 'stopped' : 'failed'
          if (code !== 0) managed.error = managed.log.at(-1) ?? (signal ? `Ended by ${signal}.` : `Exited with code ${code}.`)
        }
        options.onExit?.(managed, code)
        record()
        deps.changed()
      })
      record()
      return managed
    },

    stop(key: string): void {
      const managed = all.get(key)
      if (!managed) return
      managed.status = 'stopped'
      managed.error = null
      if (managed.child) kill(managed.child)
      record()
    },

    stopAll(): void {
      for (const managed of all.values()) {
        managed.status = 'stopped'
        if (managed.child) kill(managed.child)
      }
      deps.recordPids({})
    },
  }
}

/** Whether a pid still names a process this plugin started, checked by its command line, because the
 *  operating system hands a dead process's pid to the next one. */
export async function isOurs(
  pid: number,
  run: (file: string, args: string[]) => Promise<{ code: number | null; stdout: string }>,
): Promise<boolean> {
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  if (process.platform === 'win32') {
    // tasklist gives the image name only, so only devtunnel itself is ended here, never a bridge.
    const result = await run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'])
    return result.code === 0 && /^"devtunnel(\.exe)?"/i.test(result.stdout.trim())
  }
  const result = await run('ps', ['-p', String(pid), '-o', 'command='])
  return result.code === 0 && /devtunnel|helper\.js bridge/.test(result.stdout)
}
