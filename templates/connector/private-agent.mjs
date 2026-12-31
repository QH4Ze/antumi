// A toy private-protocol agent for trying out the two-sided bridge in this folder.
// It speaks newline-delimited JSON: {"type":"prompt","text":...} -> {"type":"chunk",...} + {"type":"done"}.
// Replace this with the real agent you are connecting (or point bridge.mjs's argv at it).
let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let at
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at)
    buffer = buffer.slice(at + 1)
    if (!line.trim()) continue
    let message
    try { message = JSON.parse(line) } catch { continue }
    if (message.type === 'prompt') {
      const text = String(message.text ?? '')
      process.stdout.write(JSON.stringify({ type: 'chunk', text: `桥接回声：${text}` }) + '\n')
      process.stdout.write(JSON.stringify({ type: 'done' }) + '\n')
    }
  }
})
process.stdin.on('end', () => process.exit(0))
