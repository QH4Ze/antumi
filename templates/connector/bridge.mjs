// A two-sided protocol bridge for a third-party agent (docs/ADAPTERS.md).
//
// Antumi side (stdin/stdout): ACP, JSON-RPC on stdio, one message a line. Agent side: whatever
// private protocol the agent speaks.
// Your job when connecting an agent is to fill in `toAgent` and `fromAgent` below: translate
// Antumi's frames into the agent's protocol, and its answers back into ACP frames.
//
// Start it from the manifest, e.g. "argv": ["node", "./bridge.mjs", "my-agent", "chat"].
// Everything after bridge.mjs is the private agent's own command; an entry starting with ./ is a
// file in the manifest's folder.
//
// Example private protocol spoken by this template (newline-delimited JSON):
//   bridge -> agent: { "type": "prompt", "text": "..." }
//   agent -> bridge: { "type": "chunk", "text": "..." }  (repeatable)
//                    { "type": "permission", "id": "...", "title": "..." }
//   bridge -> agent: { "type": "answer", "id": "...", "allow": true }
//   agent -> bridge: { "type": "done" }  (also after { "type": "cancel" })
// Replace those two functions and AGENT_ARGV for a real agent's protocol.
import { spawn } from 'node:child_process'

const AGENT_ARGV = process.argv.slice(2)
if (AGENT_ARGV.length === 0) {
  process.stderr.write('[bridge] missing the agent command after bridge.mjs in manifest command.argv\n')
  process.exit(1)
}

const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`)
const result = (id, value) => send({ jsonrpc: '2.0', id, result: value })
const update = (sessionId, body) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: body } })

const sessionId = 'session-1'
const textOf = (frame) => (frame?.params?.prompt ?? []).map((part) => part.text ?? '').join('')

// 1) Antumi -> agent. Return lines to write to the agent's stdin (an array of strings), or an empty
//    array when the bridge answers this frame itself.
function toAgent(frame) {
  const { id, method } = frame
  // No method: Antumi's answer to a permission this bridge asked for.
  if (method === undefined) return [JSON.stringify({ type: 'answer', id, allow: frame.result?.outcome?.optionId === 'allow_once' }) + '\n']
  if (method === 'initialize') {
    // The handshake is ours: we tell Antumi which ACP version and capabilities the bridge speaks.
    result(id, { protocolVersion: 1, agentCapabilities: {}, authMethods: [] })
    return []
  }
  if (method === 'session/new') {
    result(id, { sessionId })
    return []
  }
  if (method === 'session/prompt') {
    // Translate Antumi's prompt into the agent's own protocol.
    return [JSON.stringify({ type: 'prompt', text: textOf(frame) }) + '\n']
  }
  if (method === 'session/cancel') {
    return [JSON.stringify({ type: 'cancel' }) + '\n']
  }
  if (id !== undefined) result(id, {})
  return []
}

// 2) agent -> Antumi. Translate one line from the agent into ACP frames for Antumi. Keep the id of
//    the prompt whose turn is running so we can end it when the agent says it is done.
let promptId = null

function fromAgent(line) {
  let message
  try { message = JSON.parse(line) } catch { return }
  if (message.type === 'chunk') {
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: String(message.text ?? '') } })
  } else if (message.type === 'done') {
    if (promptId !== null) { result(promptId, { stopReason: 'end_turn' }); promptId = null }
  } else if (message.type === 'permission') {
    // Antumi asks the user in the chat, and answers under the same id: see toAgent.
    send({
      jsonrpc: '2.0', id: message.id, method: 'session/request_permission',
      params: {
        sessionId,
        toolCall: { toolCallId: String(message.id), title: String(message.title ?? ''), kind: 'execute' },
        options: [{ optionId: 'allow_once', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' }]
      }
    })
  }
}

const child = spawn(AGENT_ARGV[0], AGENT_ARGV.slice(1), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: process.env })
child.on('error', (error) => { process.stderr.write(`[bridge] failed to start ${AGENT_ARGV[0]}: ${error.message}\n`); process.exit(1) })

let fromAntumi = ''
// A character may be split between two chunks: the stream has to put it together.
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  fromAntumi += chunk
  let at
  while ((at = fromAntumi.indexOf('\n')) >= 0) {
    const line = fromAntumi.slice(0, at)
    fromAntumi = fromAntumi.slice(at + 1)
    if (!line.trim()) continue
    let frame
    try { frame = JSON.parse(line) } catch { continue }
    if (frame.method === 'session/prompt' && frame.id !== undefined) promptId = frame.id
    for (const out of toAgent(frame)) child.stdin.write(out)
  }
})
process.stdin.on('end', () => { try { child.stdin.end() } catch {} })

let fromAgentBuf = ''
child.stdout.setEncoding('utf8')
child.stdout.on('data', (chunk) => {
  fromAgentBuf += chunk
  let at
  while ((at = fromAgentBuf.indexOf('\n')) >= 0) {
    const line = fromAgentBuf.slice(0, at)
    fromAgentBuf = fromAgentBuf.slice(at + 1)
    if (line.trim()) fromAgent(line)
  }
})
child.stderr.on('data', (chunk) => process.stderr.write(chunk))
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))

const stop = () => { try { child.kill() } catch {} }
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
process.on('exit', stop)
