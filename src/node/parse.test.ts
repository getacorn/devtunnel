import { describe, expect, it } from 'vitest'
import { isHostReady, parseForward, parseLoginPrompt, parseTunnel, parseTunnelIds, parseUser, parseVersion } from './parse.ts'

describe('parseVersion', () => {
  it('reads the CLI version out of the banner', () => {
    expect(parseVersion('Welcome to dev tunnels!\nCLI version: 1.0.2214+1f0bfebb14\n\nBy using…')).toBe('1.0.2214+1f0bfebb14')
    expect(parseVersion('command not found')).toBeNull()
  })
})

describe('parseUser', () => {
  it('reads signed out, as the CLI prints it', () => {
    expect(parseUser({ status: 'Not logged in' })).toEqual({ signedIn: false })
  })

  it('treats an expired sign-in as signed out, though the CLI exits 0', () => {
    expect(parseUser({ status: 'Login token expired, please log in again.' })).toEqual({ signedIn: false })
  })

  it('names the account when the JSON carries a name', () => {
    expect(parseUser({ status: 'Logged in', username: 'someone', provider: 'github' })).toEqual({ signedIn: true, label: 'someone (github)' })
  })

  it('falls back to the status words', () => {
    expect(parseUser({ status: 'Logged in as someone using GitHub.' })).toEqual({ signedIn: true, label: 'Logged in as someone using GitHub' })
  })

  it('reads nothing useful as signed out', () => {
    expect(parseUser(null)).toEqual({ signedIn: false })
    expect(parseUser({})).toEqual({ signedIn: false })
  })
})

describe('parseLoginPrompt', () => {
  it('reads the GitHub device prompt', () => {
    expect(parseLoginPrompt('Browse to https://github.com/login/device and enter the code: D601-D4C4')).toEqual({
      url: 'https://github.com/login/device',
      code: 'D601-D4C4',
    })
  })

  it('reads a Microsoft-style prompt with the sentence around it', () => {
    expect(parseLoginPrompt('To sign in, use a web browser to open the page https://microsoft.com/devicelogin and enter the code ABCD1234 to authenticate.')).toEqual({
      url: 'https://microsoft.com/devicelogin',
      code: 'ABCD1234',
    })
  })

  it('ignores other lines', () => {
    expect(parseLoginPrompt('Welcome to dev tunnels!')).toBeNull()
  })
})

describe('parseTunnelIds', () => {
  it('reads a list under tunnels, or a bare list', () => {
    expect(parseTunnelIds({ tunnels: [{ tunnelId: 'one.aue' }, { tunnelId: 'two.aue' }] })).toEqual(['one.aue', 'two.aue'])
    expect(parseTunnelIds([{ tunnelId: 'one' }, 'two'])).toEqual(['one', 'two'])
    expect(parseTunnelIds(null)).toEqual([])
  })
})

describe('parseTunnel', () => {
  it('reads ports and whether this plugin made it', () => {
    const json = { tunnel: { tunnelId: 'app.aue', labels: ['acorn'], hostConnections: 1, ports: [{ portNumber: 5100 }, { portNumber: 443 }] } }
    expect(parseTunnel('app', json)).toEqual({ id: 'app.aue', managed: true, ports: [443, 5100], hosted: true })
  })

  it('marks an unlabelled tunnel as made elsewhere, and survives a failed show', () => {
    expect(parseTunnel('other', { tunnelId: 'other', ports: [] })).toEqual({ id: 'other', managed: false, ports: [], hosted: false })
    expect(parseTunnel('other', null)).toEqual({ id: 'other', managed: false, ports: [], hosted: false })
  })
})

describe('host and connect output', () => {
  it('knows when hosting is ready', () => {
    expect(isHostReady('Ready to accept connections for tunnel: app')).toBe(true)
    expect(isHostReady('Connect via browser: https://app-443.aue.devtunnels.ms')).toBe(true)
    expect(isHostReady('Hosting port: 443')).toBe(false)
  })

  it('reads each forwarded port, whichever address it names', () => {
    expect(parseForward('Forwarding from 127.0.0.1:52101 to host port 443.')).toEqual({ localPort: 52101, remotePort: 443 })
    expect(parseForward('SSH: Forwarding from [::1]:5100 to host port 5100.')).toEqual({ localPort: 5100, remotePort: 5100 })
    expect(parseForward('Connected to tunnel: app')).toBeNull()
  })
})
