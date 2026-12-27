// What an agent reads of a page has none of what is typed into its password fields: the snapshot
// gives a field's value as text, where the page itself shows dots.

// Also a field shown as plain text by its "show password" button, where the page says what it is.
export const PASSWORD_FIELD = 'input[type="password" i], input[autocomplete~="current-password" i], input[autocomplete~="new-password" i]'
export const HIDDEN_PASSWORD = '（密码已填，内容不显示）'

// A field with its value after the colon, or on a line of its own under it when it has a
// placeholder. YAML puts the whole key in single quotes where the name needs it.
const FIELD = /^( *)- ('?)(?:textbox|searchbox|combobox|spinbutton)(?: "(?:[^"\\]|\\.)*")?((?: \[[^\]]*\])*)\2:(.*)$/

// isPassword is asked only of fields that have something in them.
export async function maskPasswords(snapshot: string, isPassword: (ref: string) => Promise<boolean>): Promise<string> {
  const lines = snapshot.split('\n')
  await Promise.all(lines.map(async (line, at) => {
    const field = FIELD.exec(line)
    const ref = field && /\[ref=(\w+)\]/.exec(field[3] ?? '')?.[1]
    if (!field || !ref || !await isPassword(ref)) return
    if (field[4]) {
      lines[at] = `${line.slice(0, line.length - field[4].length)} ${HIDDEN_PASSWORD}`
      return
    }
    const under = `${field[1]}  - text:`
    for (let next = at + 1; lines[next]?.startsWith(`${field[1]}  `); next++) {
      if (lines[next]?.startsWith(under)) lines[next] = `${under} ${HIDDEN_PASSWORD}`
    }
  }))
  return lines.join('\n')
}
