import { describe, expect, it } from 'vitest'
import { linkUsed, readOrigins, signInLinks, tunnelCommand } from './web-access'

it('lists a link for this machine and one for each external address', () => {
  const status = { port: 7840, origins: ['https://antumi.example.com'] }
  expect(signInLinks(status, 'c0de', false)).toEqual([
    { address: 'http://localhost:7840', url: 'http://localhost:7840/#sign-in=c0de', tunnel: false },
    { address: 'https://antumi.example.com', url: 'https://antumi.example.com/#sign-in=c0de', tunnel: false }
  ])
  expect(signInLinks(status, 'c0de', true).map((link) => link.tunnel)).toEqual([true, false])
})

it('quotes a server a shell would read otherwise', () => {
  expect(tunnelCommand(7840, 'dev@box')).toBe('ssh -N -L 7840:127.0.0.1:7840 dev@box')
  expect(tunnelCommand(7840, "a b'c")).toBe("ssh -N -L 7840:127.0.0.1:7840 'a b'\\''c'")
})

describe('readOrigins', () => {
  it('reads addresses however they are separated, each once', () => {
    expect(readOrigins('https://a.example.com/, https://b.example.com，https://a.example.com', true)).toEqual({ origins: ['https://a.example.com', 'https://b.example.com'], problem: null })
    expect(readOrigins('  ', true)).toEqual({ origins: [], problem: null })
  })

  it('names the address that will not do', () => {
    for (const address of ['192.168.1.2:7840', 'antumi.example.com', 'https://example.com/antumi', 'http://192.168.1.2:7840/antumi']) expect(readOrigins(`https://a.example.com ${address}`, true).problem).toEqual({ kind: 'invalid', address })
    expect(readOrigins(Array.from({ length: 9 }, (_, index) => `https://a${index}.example.com`).join(' '), true).problem).toEqual({ kind: 'too-many' })
  })
})

it('takes plain http at a local network IP, where core does', () => {
  const address = 'http://192.168.1.2:7840'
  expect(readOrigins(address, true)).toEqual({ origins: [address], problem: null })
  expect(readOrigins(address, false).problem).toEqual({ kind: 'http-outdated', address })
  for (const other of ['http://antumi.example.com', 'http://8.8.8.8:7840/']) expect(readOrigins(other, true).problem).toEqual({ kind: 'http', address: other })
  const links = (lanProxy: boolean) => signInLinks({ port: 7840, origins: [address], lanProxy }, 'c0de', false).map((link) => link.address)
  expect(links(true)).toEqual(['http://localhost:7840', address])
  expect(links(false)).toEqual(['http://localhost:7840'])
})

it('drops a link once a browser that was not there has signed in', () => {
  const device = { id: 'new', name: 'Chrome', signedInAt: 0, lastSeenAt: 0, online: true }
  expect(linkUsed(['old'], { devices: [{ ...device, id: 'old' }] })).toBe(false)
  expect(linkUsed(['old'], { devices: [{ ...device, id: 'old' }, device] })).toBe(true)
})
