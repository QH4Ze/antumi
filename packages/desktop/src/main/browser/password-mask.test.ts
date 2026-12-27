import { describe, expect, it } from 'vitest'
import { HIDDEN_PASSWORD, maskPasswords } from './password-mask'

const mask = (lines: string[], ...passwords: string[]) => maskPasswords(lines.join('\n'), async (ref) => passwords.includes(ref)).then((text) => text.split('\n'))

describe('maskPasswords', () => {
  it('hides what a password field holds and leaves the other fields', async () => {
    expect(await mask([
      '- generic [ref=e1]:',
      '  - textbox "User" [ref=e2]: "me: x"',
      '  - textbox "Password" [active] [ref=e3]: fake-secret',
      '  - textbox [disabled] [ref=e4]: "a: b"',
      '  - spinbutton "PIN" [ref=f1e5]: "1234"'
    ], 'e3', 'e4', 'f1e5')).toEqual([
      '- generic [ref=e1]:',
      '  - textbox "User" [ref=e2]: "me: x"',
      `  - textbox "Password" [active] [ref=e3]: ${HIDDEN_PASSWORD}`,
      `  - textbox [disabled] [ref=e4]: ${HIDDEN_PASSWORD}`,
      `  - spinbutton "PIN" [ref=f1e5]: ${HIDDEN_PASSWORD}`
    ])
  })

  it('hides a value on a line under its field, and nothing after it', async () => {
    expect(await mask([
      '  - textbox "L" [ref=e8]:',
      '    - /placeholder: P',
      '    - text: "- \'q\' #"',
      '  - text: Forgot it?'
    ], 'e8')).toEqual(['  - textbox "L" [ref=e8]:', '    - /placeholder: P', `    - text: ${HIDDEN_PASSWORD}`, '  - text: Forgot it?'])
  })

  it('finds the field whatever its name has in it', async () => {
    for (const key of [`'textbox "Password: \\"it''s\\" [ref=e1]:" [ref=e9]'`, 'textbox "a [ref=e1] b" [ref=e9]']) {
      expect(await mask([`- ${key}: secret`], 'e9'), key).toEqual([`- ${key}: ${HIDDEN_PASSWORD}`])
    }
  })

  it('asks of no field that is empty', async () => {
    const asked: string[] = []
    await maskPasswords('- textbox "Password" [ref=e1]\n- button "Go" [ref=e2]: x', async (ref) => { asked.push(ref); return true })
    expect(asked).toEqual([])
  })
})
