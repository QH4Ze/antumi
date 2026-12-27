import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { Adb, deviceCommand, parseAdbDevices } from './android-adb'

describe('what goes to the device\'s shell', () => {
  const hostile = [
    'plain', '', ' ', 'a b', '\'', '\'\'; reboot; \'', '$(reboot)', '`reboot`', '$HOME', 'a"b', 'a\\', '\\\'', 'a\nb', '&& reboot', '| reboot', '> /sdcard/x', '*', '~', '#x',
    'https://example.com/?a=1&b=\'$(id)\'', '中文 😀', '-n', '!!'
  ]

  // The device's shell is a POSIX one, as sh is here.
  it.skipIf(process.platform === 'win32').each(hostile)('reaches a program as it is: %j', (word) => {
    expect(execFileSync('sh', ['-c', deviceCommand('printf', '%s|', word, 'end')], { encoding: 'utf8' })).toBe(`${word}|end|`)
  })

  it('refuses what a shell cannot carry', () => {
    expect(() => deviceCommand('echo', 'a\0b')).toThrow()
  })
})

describe('adb', () => {
  it('sees emulators and never a phone', () => {
    const listed = 'List of devices attached\r\nemulator-5554\tdevice\r\nemulator-5556\toffline\r\nR58M123ABC\tdevice\r\n192.168.1.5:5555\tdevice\r\n\r\n'
    expect(parseAdbDevices(listed)).toEqual([{ serial: 'emulator-5554', ready: true }, { serial: 'emulator-5556', ready: false }])
  })

  it('speaks to nothing else either', () => {
    const adb = new Adb('adb', {})
    expect(() => adb.on('R58M123ABC')).toThrow()
    expect(() => adb.on('emulator-5554 -s R58M123ABC')).toThrow()
    expect(adb.on('emulator-5554').serial).toBe('emulator-5554')
  })
})
