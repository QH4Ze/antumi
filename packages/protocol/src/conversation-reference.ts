import { z } from 'zod'

const PREFIX = 'antumi://conversation/'
const Id = z.string().uuid()

export function conversationReferenceUrl(id: string): string {
  return `${PREFIX}${id}`
}

export function conversationReferenceId(url: string): string | null {
  if (!url.startsWith(PREFIX)) return null
  const id = Id.safeParse(url.slice(PREFIX.length))
  return id.success ? id.data.toLowerCase() : null
}

// The tool that gives an agent its own conversation's link, or another's.
export const CONVERSATION_LINK_TOOL = 'conversation_link'

// How a conversation is linked to from other apps, many of which make only https links clickable: a page
// that hands the reference to the app. The id is in the fragment, which a browser sends to no server;
// the parameter has Feishu open the page in the system's browser, which can start an app.
export function conversationLink(id: string): string {
  return `https://antumi.top/open/?lk_jump_to_browser=true#${id}`
}

export function conversationReference(id: string, title: string): string {
  const label = (title.replace(/\s+/g, ' ').trim() || id).replace(/[\\[\]<>*_]/g, '\\$&')
  return `[${label}](${conversationReferenceUrl(id)})`
}

// Titles saved by older versions may end in a team mention whose URL was clipped to fit.
export function plainTeamMentions(text: string): string {
  return text.replace(/\[((?:\\.|[^\]\\\r\n])*)\]\(antumi:\/\/squad\/(?:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\)|[\da-f-]*$)/gi,
    (_link, label: string) => label.replace(/\\([\\[\]<>*_])/g, '$1'))
}

export type ConversationReferencePart = { kind: 'text'; text: string } | { kind: 'conversation'; id: string; title: string } | { kind: 'squad'; id: string; name: string }

// User messages keep literal text; only these app-owned link shapes become references. A team's is
// read here for messages that come without their references, as a phone's do.
export function conversationReferenceParts(text: string): ConversationReferencePart[] {
  const parts: ConversationReferencePart[] = []
  const links = /\[((?:\\.|[^\]\\\r\n])*)\]\(antumi:\/\/(conversation|squad)\/([^)\s]+)\)/g
  let at = 0
  for (const match of text.matchAll(links)) {
    const parsed = Id.safeParse(match[3])
    if (!parsed.success) continue
    const id = parsed.data.toLowerCase()
    if (match.index > at) parts.push({ kind: 'text', text: text.slice(at, match.index) })
    const title = (match[1] ?? '').replace(/\\([\\[\]<>*_])/g, '$1')
    parts.push(match[2] === 'squad' ? { kind: 'squad', id, name: title.replace(/^@/, '') || id } : { kind: 'conversation', id, title: title || id })
    at = match.index + match[0].length
  }
  if (at < text.length) parts.push({ kind: 'text', text: text.slice(at) })
  return parts
}
