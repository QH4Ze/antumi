import { describe, expect, it } from 'vitest'
import { askLoginShellPath, markedPath, runLoginShell, type ShellRun } from './login-shell'

const marked = (path: string) => `__ANTUMI_PATH__${path}__ANTUMI_PATH__`

describe('markedPath', () => {
  it('reads the PATH between the marks past what rc files printed', () => {
    expect(markedPath(`Welcome back\n${marked('/a:/b')}`)).toBe('/a:/b')
  })

  it('takes nothing a shell cut off before the closing mark', () => {
    expect(markedPath('__ANTUMI_PATH__/a:/b')).toBeNull()
  })
})

describe('askLoginShellPath', () => {
  it('says when only a login shell alone answered', async () => {
    const run: ShellRun = async (_shell, args) => args.includes('-i') ? '' : marked('/a')
    expect(await askLoginShellPath('/bin/zsh', undefined, run)).toEqual({ path: '/a', interactive: false })
    expect(await askLoginShellPath('/bin/zsh', undefined, async () => marked('/b'))).toEqual({ path: '/b', interactive: true })
    expect(await askLoginShellPath('/bin/zsh', undefined, async () => '')).toBeNull()
  })
})

describe.skipIf(process.platform === 'win32')('runLoginShell', () => {
  it('keeps what a shell printed before the deadline', async () => {
    expect(await runLoginShell('/bin/sh', ['-c', 'echo early; sleep 20; echo late'], { timeoutMs: 300 })).toBe('early\n')
  })

  it('does not wait for what the shell left in the background', async () => {
    const started = Date.now()
    expect(await runLoginShell('/bin/sh', ['-c', 'sleep 6 & echo done'])).toBe('done\n')
    expect(Date.now() - started).toBeLessThan(4_000)
  })
})
