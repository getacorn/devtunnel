import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { connect } from 'node:net'
import { X509Certificate } from 'node:crypto'
import { checkServerIdentity, connect as tlsConnect, getCACertificates, type DetailedPeerCertificate, type PeerCertificate } from 'node:tls'
import type { Check, HostName, HostNameCheck } from '../wire.ts'

type Trust = HostNameCheck['trust']

// The four checks behind a host name's row, run in the helper process because the plugin's worker
// has no network.

const TIMEOUT_MS = 5_000

const isLoopbackAddress = (address: string) => address.startsWith('127.') || address === '::1'

/** The certificates the operating system trusts, beside Node's own. A browser trusts the system's, so
 *  a certificate someone added to Keychain or the Windows store counts. */
function trusted(): string[] | undefined {
  try {
    return [...getCACertificates('default'), ...getCACertificates('system')]
  } catch {
    return undefined
  }
}

export async function resolves(name: string): Promise<Check> {
  try {
    const addresses = (await lookup(name, { all: true })).map((entry) => entry.address)
    if (addresses.some(isLoopbackAddress)) return { ok: true, text: 'Points at this machine' }
    return { ok: false, text: `Points at ${addresses.join(', ')}, not this machine` }
  } catch {
    return { ok: false, text: 'No address found for this name' }
  }
}

export function portOpen(port: number): Promise<Check> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port, timeout: TIMEOUT_MS })
    const done = (check: Check) => {
      socket.destroy()
      resolve(check)
    }
    socket.once('connect', () => done({ ok: true, text: `Open on 127.0.0.1:${port}` }))
    socket.once('timeout', () => done({ ok: false, text: `Nothing answered on 127.0.0.1:${port}` }))
    socket.once('error', () => done({ ok: false, text: `Nothing listens on 127.0.0.1:${port}` }))
  })
}

const issuer = (cert: PeerCertificate): string => {
  const name = cert.issuer?.CN ?? cert.issuer?.O
  return Array.isArray(name) ? name.join(', ') : name ?? 'an unknown issuer'
}

/** The self-signed certificate at the top of the chain the app sent, when trusting it would make the
 *  name trusted here. Null when the app doesn't send its root, or its certificate isn't for the name. */
export function trustable(leaf: DetailedPeerCertificate, name: string): Trust {
  if (!leaf.raw || checkServerIdentity(name, leaf)) return null
  let top = leaf
  // A self-signed certificate is its own issuer, which ends the walk.
  while (top.issuerCertificate?.raw && top.issuerCertificate.fingerprint256 !== top.fingerprint256) top = top.issuerCertificate
  const cert = new X509Certificate(top.raw)
  // Not `checkIssued`, which also wants the right to sign certificates, and a self-signed site certificate
  // doesn't have that.
  if (cert.subject !== cert.issuer || !cert.verify(cert.publicKey)) return null
  const subject = top.subject?.CN ?? top.subject?.O
  return {
    sha256: cert.fingerprint256.replaceAll(':', '').toLowerCase(),
    subject: (Array.isArray(subject) ? subject.join(', ') : subject) ?? cert.subject,
    names: (cert.subjectAltName ?? '').split(', ').filter((entry) => entry.startsWith('DNS:')).map((entry) => entry.slice(4)),
    authority: cert.ca,
    pem: cert.toString(),
  }
}

type Tls = { check: Check; https: boolean; trust: Trust }

/** Whether the certificate on the port is trusted for the name. `https: false` when the port doesn't
 *  speak TLS at all, so the app check uses plain HTTP. */
export function certificate(name: string, port: number): Promise<Tls> {
  return new Promise((resolve) => {
    const ca = trusted()
    // Not rejected here, because trust is the thing being reported: `authorized` below says whether
    // this machine trusts the certificate, and nothing is sent over the connection.
    const socket = tlsConnect({
      host: '127.0.0.1',
      port,
      servername: name,
      rejectUnauthorized: false,
      timeout: TIMEOUT_MS,
      ...(ca ? { ca } : {}),
    })
    const done = (result: { check: Check; https: boolean; trust?: Trust }) => {
      socket.destroy()
      resolve({ trust: null, ...result })
    }
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate(true)
      const from = issuer(cert)
      if (!socket.authorized) return done({ https: true, check: { ok: false, text: `Not trusted here, issued by ${from}` }, trust: trustable(cert, name) })
      const mismatch = checkServerIdentity(name, cert)
      if (mismatch) return done({ https: true, check: { ok: false, text: `Issued by ${from}, but not for ${name}` } })
      done({ https: true, check: { ok: true, text: `Trusted, issued by ${from}` } })
    })
    socket.once('timeout', () => done({ https: true, check: { ok: false, text: 'The TLS handshake timed out' } }))
    socket.once('error', (error: NodeJS.ErrnoException) => {
      // A plain HTTP server answers the handshake with text, which OpenSSL reports as a bad version.
      const plain = /WRONG_VERSION_NUMBER|EPROTO|packet length too long/i.test(`${error.code} ${error.message}`)
      done(plain ? { https: false, check: { ok: null, text: 'Plain HTTP, no certificate' } } : { https: true, check: { ok: false, text: error.message } })
    })
  })
}

export function app(name: string, port: number, https: boolean): Promise<Check> {
  return new Promise((resolve) => {
    const defaultPort = https ? 443 : 80
    const send = https ? httpsRequest : httpRequest
    const request = send({
      host: '127.0.0.1',
      port,
      path: '/',
      method: 'GET',
      timeout: TIMEOUT_MS,
      headers: { host: port === defaultPort ? name : `${name}:${port}` },
      // The certificate has its own check. This one asks only whether the app answers, sends nothing
      // but a GET of `/`, and only to 127.0.0.1.
      ...(https ? { servername: name, rejectUnauthorized: false } : {}),
    })
    request.once('response', (response) => {
      response.resume()
      const status = response.statusCode ?? 0
      resolve({ ok: status > 0 && status < 500, text: `Answered ${status}` })
    })
    request.once('timeout', () => request.destroy(new Error('No answer in 5 seconds')))
    request.once('error', (error) => resolve({ ok: false, text: error.message }))
    request.end()
  })
}

export async function checkName({ name, port }: HostName): Promise<HostNameCheck> {
  const skipped: Check = { ok: null, text: '' }
  const [found, open] = await Promise.all([resolves(name), portOpen(port)])
  if (!open.ok) return { name, port, resolves: found, portOpen: open, certificate: skipped, app: skipped, trust: null }
  const tls = await certificate(name, port)
  return { name, port, resolves: found, portOpen: open, certificate: tls.check, app: await app(name, port, tls.https), trust: tls.trust }
}
