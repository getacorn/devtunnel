import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginRequestContext } from 'acorn-plugin-types'
import { describe, expect, it, vi } from 'vitest'
import { hostsEdit } from './hosts.ts'
import { createHandler } from './index.ts'
import { createProcesses, isOurs } from './processes.ts'
import type { Service } from './service.ts'
import { createStore, parseHostNames } from './store.ts'

const device = { principal: { kind: 'device', userId: 'u1' } } as unknown as PluginRequestContext
const task = { principal: { kind: 'task', taskId: 't1' } } as unknown as PluginRequestContext

const fakeService = () =>
  ({
    state: vi.fn(async () => ({ ok: true })),
    startHost: vi.fn(async () => {}),
    addPort: vi.fn(async () => {}),
    setAutostart: vi.fn(),
    trust: vi.fn(async () => {}),
    untrust: vi.fn(async () => {}),
  }) as unknown as Service & Record<string, ReturnType<typeof vi.fn>>

describe('routes', () => {
  it('refuses anything but a paired device', async () => {
    const response = await createHandler(fakeService())(new Request('http://x/state'), task)
    expect(response.status).toBe(403)
  })

  it('refuses a tunnel id the CLI could read as an option', async () => {
    const service = fakeService()
    const response = await createHandler(service)(new Request('http://x/host/-rf', { method: 'POST' }), device)
    expect(response.status).toBe(400)
    expect(service.startHost).not.toHaveBeenCalled()
  })

  it('passes a good id and port through', async () => {
    const service = fakeService()
    const handle = createHandler(service)
    expect((await handle(new Request('http://x/host/my-app', { method: 'POST' }), device)).status).toBe(200)
    expect(service.startHost).toHaveBeenCalledWith('my-app')
    const added = await handle(new Request('http://x/tunnels/my-app/ports', { method: 'POST', body: JSON.stringify({ port: 5100 }) }), device)
    expect(added.status).toBe(200)
    expect(service.addPort).toHaveBeenCalledWith('my-app', 5100)
    const bad = await handle(new Request('http://x/tunnels/my-app/ports', { method: 'POST', body: JSON.stringify({ port: 0 }) }), device)
    expect(bad.status).toBe(400)
  })

  it('trusts only a certificate named by its SHA-256, for a plain host name', async () => {
    const service = fakeService()
    const handle = createHandler(service)
    const sha256 = 'a'.repeat(64)
    const trust = (body: unknown) => handle(new Request('http://x/trust', { method: 'POST', body: JSON.stringify(body) }), device)
    expect((await trust({ name: 'app.example.test', port: 443, sha256 })).status).toBe(200)
    expect(service.trust).toHaveBeenCalledWith('app.example.test', 443, sha256)
    expect((await trust({ name: "app'; rm -rf /", port: 443, sha256 })).status).toBe(400)
    expect((await trust({ name: 'app.example.test', port: 443, sha256: 'nope' })).status).toBe(400)
    expect((await handle(new Request(`http://x/trust/${sha256}`, { method: 'DELETE' }), device)).status).toBe(200)
    expect(service.untrust).toHaveBeenCalledWith(sha256)
    expect((await handle(new Request('http://x/trust/my-app', { method: 'DELETE' }), device)).status).toBe(400)
  })

  it('answers 404 for anything else', async () => {
    expect((await createHandler(fakeService())(new Request('http://x/nope'), device)).status).toBe(404)
  })
})

describe('hosts file', () => {
  it('refuses anything but plain host names', () => {
    expect(() => hostsEdit(["x' /etc/passwd '"])).toThrow()
  })

  // BSD sed's in-place flag, which is the one macOS has.
  it.runIf(process.platform === 'darwin')('writes its block once, keeps the rest, and takes it out again', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'devtunnel-hosts-')), 'hosts')
    writeFileSync(file, '127.0.0.1 localhost') // no newline at the end, like a hand-edited file
    const edit = (names: string[]) => execFileSync('/bin/sh', ['-c', hostsEdit(names, file)])
    edit(['a.example.test', 'b.example.test'])
    edit(['a.example.test'])
    expect(readFileSync(file, 'utf8')).toBe('127.0.0.1 localhost\n# acorn-devtunnel begin\n127.0.0.1 a.example.test\n# acorn-devtunnel end\n')
    edit([])
    expect(readFileSync(file, 'utf8')).toBe('127.0.0.1 localhost\n')
  })
})

describe('store', () => {
  it('keeps only well-formed host names', () => {
    expect(parseHostNames([{ name: ' App.Test ', port: 443 }, { name: 'app.test', port: 443 }])).toEqual([{ name: 'app.test', port: 443 }])
    expect(parseHostNames([{ name: 'bad name', port: 443 }])).toBeNull()
    expect(parseHostNames([{ name: 'a.test', port: 0 }])).toBeNull()
  })

  it('writes and reads back, and starts empty on a file it can’t read', () => {
    const folder = mkdtempSync(join(tmpdir(), 'devtunnel-'))
    const store = createStore(folder)
    store.write({ autostartHost: ['my-app'], hostNames: [{ name: 'a.test', port: 443 }] })
    expect(createStore(folder).read()).toMatchObject({ autostartHost: ['my-app'], hostNames: [{ name: 'a.test', port: 443 }] })
    expect(JSON.parse(readFileSync(join(folder, 'state.json'), 'utf8')).autostartHost).toEqual(['my-app'])
  })
})

describe('processes', () => {
  const lines = ['console.log("one")', 'console.log("Forwarding from 127.0.0.1:52101 to host port 443.")', 'setTimeout(() => {}, 60000)'].join(';')

  it('tracks a long-running child, its lines and its pid, and stops it', async () => {
    const pids: Record<string, number>[] = []
    const seen: string[] = []
    const processes = createProcesses({ changed: () => {}, recordPids: (next) => pids.push(next) })
    const managed = processes.start('connect:app', {
      file: process.execPath,
      args: ['-e', lines],
      env: { PATH: process.env.PATH ?? '' },
      onLine: (line, current) => {
        seen.push(line)
        if (line.startsWith('Forwarding')) current.status = 'running'
      },
    })
    await vi.waitFor(() => expect(managed.status).toBe('running'))
    expect(seen[0]).toBe('one')
    expect(pids.at(-1)).toEqual({ 'connect:app': managed.child!.pid })

    const child = managed.child!
    processes.stop('connect:app')
    await vi.waitFor(() => expect(child.exitCode !== null || child.signalCode !== null).toBe(true))
    expect(managed.status).toBe('stopped')
    expect(pids.at(-1)).toEqual({})
  })

  it('marks a child that exits with an error as failed, with its last line', async () => {
    const processes = createProcesses({ changed: () => {}, recordPids: () => {} })
    const managed = processes.start('host:app', {
      file: process.execPath,
      args: ['-e', 'console.error("Tunnel not found."); process.exit(3)'],
      env: { PATH: process.env.PATH ?? '' },
    })
    await vi.waitFor(() => expect(managed.status).toBe('failed'))
    expect(managed.error).toBe('Tunnel not found.')
  })

  it('reports a missing program plainly', async () => {
    const processes = createProcesses({ changed: () => {}, recordPids: () => {} })
    const managed = processes.start('host:app', { file: 'devtunnel-that-is-not-there', args: [], env: { PATH: '/nowhere' } })
    await vi.waitFor(() => expect(managed.status).toBe('failed'))
    expect(managed.error).toMatch(/isn't installed/)
  })

  it('never claims a dead pid, or a live one running something else', async () => {
    const run = vi.fn(async () => ({ code: 0, stdout: '/usr/bin/some-other-tool\n' }))
    expect(await isOurs(2 ** 22 + 12_345, run)).toBe(false)
    expect(await isOurs(process.pid, run)).toBe(false)
    run.mockResolvedValueOnce({ code: 0, stdout: '/opt/homebrew/bin/devtunnel host my-app\n' })
    expect(await isOurs(process.pid, run)).toBe(process.platform !== 'win32')
  })
})
