import { z } from 'zod'
import { AgentProfileFields } from './agent-profile'
import type { AntumiToolGroup } from './antumi-tool-groups'
import type { ChatItem, ChatQuestion } from './chat'
import { RoutineFields } from './routine'

// What an agent proposes to make in Antumi and the user makes with a click (feature proposals, the
// antumi_propose tool), for an agent the management tools are off for. It is kept, shown and
// answered as a question left for the user is (user-question.ts), and nothing exists before the click.
export const PROPOSE_TOOL = 'antumi_propose'
export const MAX_OPEN_PROPOSALS = 3
export const PROPOSAL_KINDS = ['agent', 'routine'] as const
export type ProposalKind = (typeof PROPOSAL_KINDS)[number]

// What an agent may set of a saved agent or a routine, by the management tools and in a proposal.
// The mode a profile works in when delegated to is the user's to set: an agent setting it could hand
// its own work to a member asking nothing. Who it answers is the user's too: an agent could put
// one on a chat platform, or take one off. Its permissions least of all: an agent could allow
// itself everything. Nor where its home conversation works: an agent could point one at any folder.
// Nor whether it only coordinates: that is how far the user lets it go in the projects.
// Nor its face, which the user rerolls.
export const ManagedAgentFields = AgentProfileFields.omit({ delegationMode: true, audience: true, permissions: true, projectPaths: true, coordinator: true, avatar: true })
// A routine's precheck is a command on the user's machine, and its patrol mark the agent page's.
export const ManagedRoutineFields = RoutineFields.omit({ patrol: true, precheck: true })

const Reason = z.string().trim().min(1).max(1000)
export const Proposal = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('agent'), reason: Reason, fields: ManagedAgentFields.strict() }).strict(),
  z.object({ kind: z.literal('routine'), reason: Reason, fields: ManagedRoutineFields.strict() }).strict()
])
export type Proposal = z.infer<typeof Proposal>

// What the user saved in the form a proposal was opened in: every field they may set, theirs too.
export const EditedProposal = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('agent'), fields: AgentProfileFields }),
  z.object({ kind: z.literal('routine'), fields: RoutineFields })
])
export type EditedProposal = z.input<typeof EditedProposal>

// How one the user dealt with came out. created: made, edited where the user changed it first.
// failed: they agreed, and it could not be made then. said: they wrote something instead of choosing.
export const ProposalOutcome = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('created'), id: z.string(), name: z.string(), edited: z.boolean().optional() }),
  z.object({ kind: z.literal('failed'), code: z.string(), reason: z.string() }),
  z.object({ kind: z.literal('said'), text: z.string() })
])
export type ProposalOutcome = z.infer<typeof ProposalOutcome>

const GROUP_OF: Readonly<Record<ProposalKind, AntumiToolGroup>> = { agent: 'profiles', routine: 'routines' }

// What a conversation's agent may propose: with its tools for a kind on, it makes one itself.
// mayAsk: whether it may leave the user questions (mayAskUser).
export function proposableKinds(mayAsk: boolean, off: readonly AntumiToolGroup[]): ProposalKind[] {
  return mayAsk ? PROPOSAL_KINDS.filter((kind) => off.includes(GROUP_OF[kind])) : []
}

export const proposalName = (proposal: Proposal) => proposal.kind === 'agent' ? proposal.fields.name : proposal.fields.title

const KIND_NAME: Readonly<Record<ProposalKind, string>> = { agent: '智能体', routine: '定时任务' }
export const proposalTitle = (proposal: Proposal) => `${KIND_NAME[proposal.kind]}「${proposalName(proposal)}」`

// The card as a client that knows only questions shows it. brief: a few words under the option that
// makes it, for a client that shows nothing of the context; core takes no yes from such a one.
export const PROPOSAL_CREATE = '创建'
export const PROPOSAL_DECLINE = '不用'
export const proposalQuestion = (proposal: Proposal, brief: string): ChatQuestion => ({
  id: 'q1', header: '', question: `要创建${proposalTitle(proposal)}吗？`, multiSelect: false, freeTextField: false,
  options: [{ label: PROPOSAL_CREATE, description: `${brief}（只是要点，创建前先看全部内容，在电脑上的 Antumi 里看得到）` }, { label: PROPOSAL_DECLINE, description: '什么都不建' }]
})

// Only the option alone makes it: a word added to it is something else to say.
export function proposalChoice(answers: Readonly<Record<string, readonly string[]>>): 'create' | 'decline' | { said: string } | null {
  const said = Object.values(answers).flat().map((each) => each.trim()).filter(Boolean)
  if (said.length === 0) return null
  if (said.length === 1 && said[0] === PROPOSAL_CREATE) return 'create'
  if (said.length === 1 && said[0] === PROPOSAL_DECLINE) return 'decline'
  return { said: said.join('；') }
}

export function proposalAnswer(outcome: ProposalOutcome): string {
  return outcome.kind === 'created' ? PROPOSAL_CREATE : outcome.kind === 'failed' ? `${PROPOSAL_CREATE}（没建成：${outcome.reason}）` : outcome.text
}

// What a card carries for a client that draws proposals. A plain value in the item, so a kind a
// client does not know leaves it the question.
export type ProposalCard = Proposal & { outcome?: ProposalOutcome }
export function proposalOf(item: Extract<ChatItem, { kind: 'question' }>): ProposalCard | null {
  const shape = z.looseObject({ outcome: ProposalOutcome.optional() }).safeParse(item.proposal)
  if (!shape.success) return null
  const { outcome, ...rest } = shape.data
  const proposal = Proposal.safeParse(rest)
  return proposal.success ? { ...proposal.data, ...(outcome ? { outcome } : {}) } : null
}

const oneLine = (text: string) => { const flat = text.replace(/\s+/g, ' ').trim(); return flat.length > 300 ? `${flat.slice(0, 300)}…` : flat }

// What the agent is told ahead of what its user is shown as having said. Each is on lines of its
// own, so nothing a name or a reason holds ends the note early.
const NOTE_PREFIX = `（用户处理了你用 ${PROPOSE_TOOL} 提的提议，由 Antumi 附上：\n`
const NOTE_END = '\n以上由 Antumi 附上。）'
const note = (text: string) => `${NOTE_PREFIX}${text}${NOTE_END}\n\n`

export function proposalReply(proposal: Proposal, outcome: ProposalOutcome): string {
  const title = oneLine(proposalTitle(proposal))
  if (outcome.kind === 'said') return `${note(`${title}还没有建：用户没有点创建，回了下面的话。`)}${outcome.text}`
  if (outcome.kind === 'failed') return `${note(`用户同意了，但${title}没有建成，什么都没有建：${oneLine(outcome.reason)}。能改好的话改好再提议一次。`)}创建${title}`
  const made = oneLine(`${KIND_NAME[proposal.kind]}「${outcome.name}」`)
  return `${note(`用户同意了，${made}已经建好，id：${outcome.id}。${outcome.edited ? '用户在编辑界面里看过、改过再存的，内容以他保存的为准。' : '内容和你提议的一样。'}不用再建。`)}创建${made}`
}

// Said once, ahead of the user's next message, of the proposals they turned down.
export function declinedProposalNote(proposals: readonly Proposal[]): string {
  return note(`${proposals.map((each) => `- 用户没有采纳${oneLine(proposalTitle(each))}，什么都没有建。`).join('\n')}\n不要再提同样的提议。`)
}

// Where the note at start ends; -1 with none there.
export function proposalNoteEnd(text: string, start: number): number {
  const end = text.startsWith(NOTE_PREFIX, start) ? text.indexOf(NOTE_END, start) : -1
  return end < 0 ? -1 : end + NOTE_END.length
}
