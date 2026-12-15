import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkName, portOpen, resolves } from './checks.ts'

// Real sockets against a server on 127.0.0.1, because the checks are only as good as what they
// conclude from the network.

let server: Server
let port: number

beforeAll(async () => {
  server = createServer((request, response) => {
    response.writeHead(request.headers.host === `app.localhost:${port}` ? 200 : 421).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

describe('checks', () => {
  it('knows a loopback name from one that resolves elsewhere or nowhere', async () => {
    expect((await resolves('localhost')).ok).toBe(true)
    expect((await resolves('no-such-name.invalid')).ok).toBe(false)
  })

  it('tells an open port from a closed one', async () => {
    expect((await portOpen(port)).ok).toBe(true)
    const closed = createServer()
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve))
    const free = (closed.address() as AddressInfo).port
    await new Promise<void>((resolve) => closed.close(() => resolve()))
    expect((await portOpen(free)).ok).toBe(false)
  })

  it('sees plain HTTP, and sends the name as the Host header', async () => {
    const check = await checkName({ name: 'app.localhost', port })
    expect(check.portOpen.ok).toBe(true)
    expect(check.certificate).toEqual({ ok: null, text: 'Plain HTTP, no certificate' })
    expect(check.app).toEqual({ ok: true, text: 'Answered 200' })
  })
})
