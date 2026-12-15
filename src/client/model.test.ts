import { describe, expect, it } from 'vitest'
import { forwardText, misplaced, openable, parseHostName, parsePorts, siteUrl } from './model.ts'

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
    const check = { name: 'a.test', port: 443, resolves: pass, portOpen: pass, certificate: pass, app: pass }
    expect(openable(check)).toBe(true)
    expect(openable({ ...check, certificate: { ok: null, text: 'Plain HTTP, no certificate' } })).toBe(false)
  })

  it('builds the address without the default port', () => {
    expect(siteUrl('a.test', 443)).toBe('https://a.test/')
    expect(siteUrl('a.test', 5100)).toBe('https://a.test:5100/')
  })
})
