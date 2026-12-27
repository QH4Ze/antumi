// What an agent answers with, alone, when a turn nobody waits on the answer of came to nothing the
// user needs to hear (feature quiet-runs): a routine's run, or one its own wake-up began. Core reads
// it so only there; anywhere else it is a word like any other.
export const QUIET_REPLY = 'NO_REPLY'

const FENCED = /^```[^\n`]*\n([\s\S]*?)\n?```$/
const MARKED = new RegExp(`^[\`*"'“”「」\\s]*${QUIET_REPLY}[\`*"'“”「」。.!！…\\s]*$`, 'i')

// Whether a turn's last reply says only that. Agents wrap it as code or end it as a sentence; with
// anything else beside it, it has something to say.
export function isQuietReply(text: string): boolean {
  const reply = text.trim()
  return MARKED.test(FENCED.exec(reply)?.[1] ?? reply)
}

const BEFORE = /^(?:```[^\n`]*(?:\n|$))?[`*"'“”「」\s]*/
const AFTER = /^[`*"'“”「」。.!！…\s]*$/

// Whether a reply still being written may yet turn out to say only that: all there is of it so far
// is how the mark begins, or the mark itself. Nothing said yet may too.
export function mayBecomeQuietReply(text: string): boolean {
  const said = text.trimStart().replace(BEFORE, '')
  const mark = said.slice(0, QUIET_REPLY.length).toUpperCase()
  return QUIET_REPLY.startsWith(mark) && AFTER.test(said.slice(QUIET_REPLY.length))
}
