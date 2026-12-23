export function replyChoices(text: string) {
  const lines = text.replace(/^```[\s\S]*?^```.*$|^~~~[\s\S]*?^~~~.*$/gm, '\n')
    .split(/\r?\n/).map(line => line.trim().replace(/\*\*|__/g, '')).filter(Boolean)
  const options: string[] = []
  let start = lines.length
  let expected: number | undefined
  let alphabetic: boolean | undefined
  for (; start > 0; start--) {
    const match = /^(?:[-*+]\s+)?[（(]?([1-9]|[a-z])[.、:：)）]\s*(.+)$/i.exec(lines[start - 1] ?? '')
    if (!match?.[1] || !match[2]) break
    const letter = /[a-z]/i.test(match[1])
    if (alphabetic !== undefined && letter !== alphabetic) return null
    alphabetic = letter
    const index = letter ? match[1].toUpperCase().charCodeAt(0) - 64 : Number(match[1])
    if (index > 8 || (expected !== undefined && index !== expected)) return null
    expected = index - 1
    options.unshift(match[2])
  }
  const question = lines[start - 1]
  if (expected !== 0 || !question || options.length < 2 || !/[?？]|请选择|更倾向|选哪|\b(?:choose|pick|select|escolha)\b/i.test(question)) return null
  return { question, options }
}
