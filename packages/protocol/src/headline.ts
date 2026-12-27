// What a title made from a brief or a message reads as: its first line that says anything, without
// Markdown's marks. For titles taken from a text; one that someone gives as a title is kept as given.
export function headline(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) continue
    // Only paired ** is emphasis here: a lone * is a glob, and __name__ is a name.
    const said = line.replace(/^\s*(?:#+|[-*>]|\d+\.)\s+/, '').replace(/`+/g, '').replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '$1').trim()
    if (said) return said
  }
  return ''
}
