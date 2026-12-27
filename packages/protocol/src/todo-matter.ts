import type { TodoItem, TodoRefusal } from './todos'

// Whether two to-dos are about the same thing, and which of those a routine's run writes down are
// refused for it: what a run finds, the next one finds again, and the user's answer to it holds.

const DAY = 86_400_000
export const TODO_HANDLED_MS = 14 * DAY
export const TODO_REMOVED_MS = 30 * DAY
export const MAX_PATROL_TODOS = 5

// GitHub numbers issues and pull requests together, and opens either under both names.
const NUMBERED_KINDS: Record<string, string> = {
  pull: 'issue', pulls: 'issue', issues: 'issue', work_items: 'issue',
  merge_requests: 'merge-request', 'pull-requests': 'pull-request', pullrequest: 'pull-request'
}
const NUMBERED = /^((?:\/[^/]+){2,}?)\/(?:-\/)?(pull|pulls|issues|work_items|merge_requests|pull-requests|pullrequest)\/(\d+)(?:[/.].*)?$/i
const KEYED = /^(.*)\/(?:browse|issue)\/([a-z][a-z0-9_]*-\d+)(?:\/.*)?$/i
// Where the visitor came from, or which part of the page to show; anything else may name the thing.
const IDLE_QUERY = /^(?:utm_.+|gclid|fbclid|msclkid|mc_cid|mc_eid|spm|ref|ref_src|referrer|atlOrigin|focusedCommentId)$/i

function linkKey(link: string): string {
  const url = new URL(link)
  const host = url.host.toLowerCase().replace(/^www\./, '')
  const numbered = NUMBERED.exec(url.pathname)
  if (numbered) return `link:${host}${numbered[1]!.toLowerCase()}/${NUMBERED_KINDS[numbered[2]!.toLowerCase()]}/${numbered[3]}`
  const keyed = KEYED.exec(url.pathname)
  if (keyed) return `link:${host}${keyed[1]!.toLowerCase()}/issue/${keyed[2]!.toLowerCase()}`
  const query = [...url.searchParams].filter(([name]) => !IDLE_QUERY.test(name)).map(([name, value]) => `${name}=${value}`).sort().join('&')
  // A fragment with a path in it is the page itself, in an app that keeps its routes there.
  const route = url.hash.includes('/') && !url.hash.includes(':~:') ? url.hash : ''
  return `link:${host}${url.pathname.replace(/\/+$/, '')}${query && `?${query}`}${route}`
}

// The marks NFKC leaves full width.
const MARKS: Record<string, string> = {
  '。': '.', '、': ',', '“': '"', '”': '"', '「': '"', '」': '"', '『': '"', '』': '"', '‘': "'", '’': "'",
  '【': '[', '】': ']', '《': '<', '》': '>'
}

function textKey(text: string): string {
  const plain = text.normalize('NFKC').replace(/[。、“”「」『』‘’【】《》]/g, (mark) => MARKS[mark] ?? mark).toLowerCase().replace(/\s+/g, ' ')
    // Full-width marks carry no space where half-width ones do.
    .replace(/ ?([,.;:!?()[\]<>"']) ?/g, '$1').trim()
  return `text:${plain.replace(/[.,;]+$/, '') || plain}`
}

type Matter = Pick<TodoItem, 'text' | 'link'>

// What a to-do is about, as one string: its link, else its words.
export function todoMatterKey({ text, link }: Matter): string {
  return link ? linkKey(link) : textKey(text)
}

// A key kept of one that is gone: by its link, or by its words where it had none.
export function matchesTodoKey(matter: Matter, key: string): boolean {
  return key.startsWith('text:') ? textKey(matter.text) === key : matter.link !== undefined && linkKey(matter.link) === key
}

// By link where both have one, else by their words.
export function sameTodoMatter(a: Matter, b: Matter): boolean {
  return a.link && b.link ? linkKey(a.link) === linkKey(b.link) : textKey(a.text) === textKey(b.text)
}

// Whether the user has dealt with it lately: ticked it off or handed it over. What the agent ticked
// by itself is not that: it may come true again.
function handled(item: TodoItem, now: number): boolean {
  const lately = (at: number | null | undefined) => at != null && now - at <= TODO_HANDLED_MS
  return lately(item.handedAt) || (item.done && item.doneBy !== 'agent' && lately(item.doneAt))
}

// Why a run may not write this one down, going by what its routine's runs wrote before and the keys
// of those the user deleted; null where it may.
export function refusedTodo(matter: Matter, before: readonly TodoItem[], removed: readonly { key: string; at: number }[], now: number): TodoRefusal | null {
  if (removed.some(({ key, at }) => now - at <= TODO_REMOVED_MS && matchesTodoKey(matter, key))) return 'removed'
  const same = before.filter((item) => sameTodoMatter(item, matter))
  if (same.some((item) => handled(item, now))) return 'handled'
  return same.some((item) => !item.done) ? 'open' : null
}
