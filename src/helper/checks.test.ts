import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createServer as createTlsServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
  it('offers the self-signed certificate an app sends, only for the names it covers', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'devtunnel-cert-'))
    const [key, cert] = [join(folder, 'key.pem'), join(folder, 'cert.pem')]
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=Test app', '-addext', 'subjectAltName=DNS:app.localhost', '-addext', 'basicConstraints=critical,CA:FALSE', '-addext', 'keyUsage=digitalSignature,keyEncipherment'], { stdio: 'ignore' })
    const tls = createTlsServer({ key: readFileSync(key), cert: readFileSync(cert) }, (_, response) => response.end())
    await new Promise<void>((resolve) => tls.listen(0, '127.0.0.1', resolve))
    const tlsPort = (tls.address() as AddressInfo).port
    try {
      const check = await checkName({ name: 'app.localhost', port: tlsPort })
      expect(check.certificate.ok).toBe(false)
      expect(check.trust).toMatchObject({ subject: 'Test app', names: ['app.localhost'], authority: false })
      expect(check.trust?.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(check.trust?.pem).toContain('BEGIN CERTIFICATE')
      expect((await checkName({ name: 'other.localhost', port: tlsPort })).trust).toBeNull()
    } finally {
      await new Promise<void>((resolve) => tls.close(() => resolve()))
    }
  })
})
