import { describe, expect, it } from 'vitest'
import type { HostNameCheck } from '../wire.ts'
import { fixesFor, forwardText, misplaced, openable, parseHostName, parsePorts, siteUrl } from './model.ts'

describe('parsePorts', () => {
  it('reads commas and spaces, and drops repeats', () => {
    expect(parsePorts('443, 5100 5101,443')).toEqual([443, 5100, 5101])
    expect(parsePorts('')).toEqual([])
  })

  it('refuses anything that is not a port', () => {
    expect(parsePorts('443, http')).toBeNull()
    expect(parsePorts('70000')).toBeNull()
    expect(parsePorts('0')).toBeNull()
  })
})

describe('parseHostName', () => {
  it('defaults to 443 and lowercases', () => {
    expect(parseHostName('App.Example.Test')).toEqual({ name: 'app.example.test', port: 443 })
  })

  it('takes a port, and forgives a pasted address', () => {
    expect(parseHostName('https://app.example.test:5100/')).toEqual({ name: 'app.example.test', port: 5100 })
  })

  it('refuses paths and bad ports', () => {
    expect(parseHostName('app.example.test/login')).toBeNull()
    expect(parseHostName('app.example.test:99999')).toBeNull()
  })
})

describe('forwards', () => {
  it('says where each port landed', () => {
    expect(forwardText({ remotePort: 5100, localPort: 5100, bridged: false })).toBe('5100 on 127.0.0.1:5100')
    expect(forwardText({ remotePort: 443, localPort: 52101, bridged: true })).toBe('443 on 127.0.0.1:443, through 52101')
    expect(forwardText({ remotePort: 8080, localPort: 52102, bridged: false })).toBe('8080 on 127.0.0.1:52102, not 8080')
  })

  it('flags a port only when nothing put it back on its own number', () => {
    expect(misplaced({ remotePort: 8080, localPort: 52102, bridged: false })).toBe(true)
    expect(misplaced({ remotePort: 443, localPort: 52101, bridged: true })).toBe(false)
  })
})

describe('openable', () => {
  const pass = { ok: true, text: '' }
  it('needs every check to pass', () => {
    const check = { name: 'a.test', port: 443, resolves: pass, portOpen: pass, certificate: pass, app: pass, trust: null }
    expect(openable(check)).toBe(true)
    expect(openable({ ...check, certificate: { ok: null, text: 'Plain HTTP, no certificate' } })).toBe(false)
  })

  it('builds the address without the default port', () => {
    expect(siteUrl('a.test', 443)).toBe('https://a.test/')
    expect(siteUrl('a.test', 5100)).toBe('https://a.test:5100/')
  })
})

describe('fixesFor', () => {
  const pass = { ok: true, text: '' }
  const fail = { ok: false, text: 'Not trusted here, issued by Dev box' }
  const cert = { sha256: 'a'.repeat(64), subject: 'Dev box', names: ['*.example.test'], authority: false, pem: '' }
  const check = (name: string, change: Partial<HostNameCheck> = {}): HostNameCheck => ({
    name, port: 443, resolves: pass, portOpen: pass, certificate: pass, app: pass, trust: null, ...change,
  })

  it('groups names behind one certificate into one offer, and keeps the rest apart', () => {
    const all = [
      check('a.example.test', { certificate: fail, trust: cert }),
      check('b.example.test', { certificate: fail, trust: cert }),
      check('c.example.test', { certificate: fail }),
      check('d.example.test', { resolves: { ok: false, text: '' }, portOpen: { ok: false, text: '' } }),
      check('e.example.test', { port: 5100, portOpen: { ok: false, text: '' } }),
    ]
    const fixes = fixesFor(all, true)
    expect(fixes.trust).toEqual([{ cert, names: [{ name: 'a.example.test', port: 443 }, { name: 'b.example.test', port: 443 }] }])
    expect(fixes.untrusted).toEqual([{ label: 'c.example.test', text: fail.text }])
    expect(fixes.unresolved).toEqual(['d.example.test'])
    // A name that doesn't point here can't reach a port yet, so its port isn't blamed.
    expect(fixes.closedPorts).toEqual([5100])
    // Off a Mac there's no offer, only the fix by hand.
    expect(fixesFor(all, false).untrusted.map((item) => item.label)).toEqual(['a.example.test', 'b.example.test', 'c.example.test'])
  })
})
