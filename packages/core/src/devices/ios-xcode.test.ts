import { describe, expect, it } from 'vitest'
import { iosSupported } from './ios'
import { findXcode, parseSimulators, xcodeOf } from './ios-xcode'

const files = (link: string | null, ...tools: string[]) => ({
  link: async () => link,
  runs: async (file: string) => tools.some((dir) => file === `${dir}/usr/bin/simctl`)
})
const usual = '/Applications/Xcode.app/Contents/Developer'
const beta = '/Applications/Xcode-beta.app/Contents/Developer'
const tools = '/Library/Developer/CommandLineTools'

describe('the Xcode in use', () => {
  it('is what the environment says, then what is selected, then the usual one', async () => {
    expect(await findXcode({ DEVELOPER_DIR: '/Applications/Xcode-beta.app' }, files(usual, usual, beta))).toEqual({ dir: beta, simulators: true })
    expect(await findXcode({}, files(beta, usual, beta))).toEqual({ dir: beta, simulators: true })
    expect(await findXcode({}, files(null, usual))).toEqual({ dir: usual, simulators: true })
  })

  it('is not the command line tools, which have no simulators', async () => {
    expect(await findXcode({}, files(tools, usual))).toEqual({ dir: usual, simulators: false })
    expect(await findXcode({}, files(tools))).toBeNull()
  })

  it('is shown as the app', () => {
    expect(xcodeOf(beta)).toBe('/Applications/Xcode-beta.app')
  })

  it('runs simulators on Apple silicon only', () => {
    expect(iosSupported('darwin', 'arm64')).toBeNull()
    expect(iosSupported('darwin', 'x64')).toMatch('Apple 芯片')
    expect(iosSupported('win32', 'arm64')).toMatch('Mac')
  })
})

describe('the simulators there are', () => {
  it('are the usable phones and pads, with their iOS', () => {
    const device = (udid: string, state: string, more = {}) => ({ udid, name: `n${udid}`, state, isAvailable: true, deviceTypeIdentifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17', ...more })
    expect(parseSimulators(JSON.stringify({
      devices: {
        'com.apple.CoreSimulator.SimRuntime.iOS-27-2': [device('A', 'Shutdown'), device('B', 'Booted'), device('C', 'Booting'), device('D', 'Shutting Down'), device('E', 'Shutdown', { isAvailable: false })],
        'com.apple.CoreSimulator.SimRuntime.iOS-27-2-iPhone19-4': [device('F', 'Shutdown')],
        'com.apple.CoreSimulator.SimRuntime.watchOS-13-0': [device('G', 'Booted')]
      }
    })).map(({ id, osVersion, state }) => [id, osVersion, state])).toEqual([
      ['ios:A', '27.2', 'shutdown'], ['ios:B', '27.2', 'booted'], ['ios:C', '27.2', 'booting'], ['ios:D', '27.2', 'shutdown'], ['ios:F', '27.2', 'shutdown']
    ])
  })
})
