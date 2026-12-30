import { agentUpdateMessage, RENEWED_HOME_NOTE, renewedHomeMessage, type MessageNoteKind } from './agent-update'
import { branchSwitchMessage } from './branch-switch'
import { delegationWritingMessage } from './delegation-writing'
import { workNoteMessage } from './handed-out-work'
import { handoffMessage } from './handoff'
import { memoryUpdateMessage } from './memory-update'
import { declinedProposalNote, proposalReply, type Proposal } from './proposal'
import { routineRunsNote } from './routine-run-note'
import { EARLIER_QUIET_NOTE, LOOK_ONLY_NOTE, scheduledRunMessage, UNATTENDED_NOTE, UNATTENDED_WAITS_NOTE, WAKE_NOTE } from './scheduled-run-note'
import { dismissedQuestionNote, userAnswerMessage } from './user-question'

// Messages as core sends them to an agent, each with what a client is to show of it: run by
// protocol's own reading (message-notes.test.ts) and by the HarmonyOS app's, which is written apart
// (packages/harmony/test/message-notes.test.ts). Every kind of note must have one, or this does not
// compile; the texts are made as core makes them, so one worded anew fails there until it follows.

export const SAID = '看看登录为什么失败\n\n先别改代码（只看）。'
export type NotedMessage = { message: string; shown: string }

const proposal: Proposal = { kind: 'routine', reason: '每天要看', fields: { title: '晨报', schedule: { kind: 'manual' }, target: { kind: 'new', agent: 'claude', projectPaths: [], text: '看一圈' }, conversationMode: 'new' } }
const asked = { questions: [{ question: '发到哪个分支？', options: [{ label: 'main' }, { label: 'dev' }] }] }
const run = { runId: 'r', title: '晨报', at: 0, outcome: 'completed' as const, result: '都好', error: null, conversationId: null }
const entry = (id: string) => ({ id, line: `- [${id}] 用中文回复` })
const said = (message: string): NotedMessage => ({ message, shown: SAID })

export const NOTE_CASES: Readonly<Record<MessageNoteKind, readonly NotedMessage[]>> = {
  settledQuestions: [said(`${dismissedQuestionNote([asked])}${SAID}`), said(`${declinedProposalNote([proposal])}${SAID}`), said(`${dismissedQuestionNote([asked])}${declinedProposalNote([proposal])}${SAID}`)],
  routineRuns: [said(`${routineRunsNote([run, { ...run, outcome: 'failed', error: '没有网络' }])}${SAID}`)],
  handedOutWork: [said(workNoteMessage('在进行：\n- 审阅员：审阅报告（callId 1）', SAID))],
  memoryUpdate: [said(memoryUpdateMessage({ added: [entry('a')], removed: [entry('b')] }, SAID)), said(`（Antumi：你的记忆有更新，由 Antumi 附上，不是用户说的话。\n新增：\n- 用中文回复\n记忆更新到此为止。）\n\n${SAID}`)],
  delegationWriting: [said(delegationWritingMessage(['Developer 在 /work/app'], SAID))],
  agentUpdate: [
    said(agentUpdateMessage({ name: '助理', instructions: '先看再说\n用中文' }, SAID)), said(agentUpdateMessage({ name: '助理', role: '你现在只协调。' }, SAID)),
    said(`（Antumi（运行你的应用）附上的配置更新，不是用户在对话里说的话：用户在 Antumi 的智能体设置里修改了你的配置。从这条消息起，你是「助理」。\n（配置更新到此为止。）\n\n${SAID}`),
    said(`（用户修改了你的配置。从这条消息起，你是「助理」。\n（配置说明到此为止。）\n\n${SAID}`)
  ],
  renewedHome: [said(renewedHomeMessage('/tmp/handoff.md', SAID)), said(renewedHomeMessage('C:\\Users\\Wei Li\\handoff.md', SAID, 'provider'))],
  branchSwitch: [said(branchSwitchMessage(['app 现在在分支 main'], SAID))],
  answer: [
    { message: userAnswerMessage(asked, { q1: ['main'] }), shown: '发到哪个分支？\n→ main' },
    { message: proposalReply(proposal, { kind: 'created', id: '1', name: '晨报' }), shown: '创建定时任务「晨报」' },
    { message: proposalReply(proposal, { kind: 'said', text: SAID }), shown: SAID }
  ]
}

// A run nobody typed: who it is from beside what it asked.
export type RunCase = { message: string; routine: string | null; wake: boolean; text: string }
export const RUN_CASES: readonly RunCase[] = [...[UNATTENDED_NOTE, UNATTENDED_WAITS_NOTE, WAKE_NOTE].flatMap((note) => [false, true].flatMap((quiet) => [
  { message: scheduledRunMessage(note, SAID, null, quiet), routine: null, wake: note === WAKE_NOTE, text: SAID },
  { message: scheduledRunMessage(`${note}${LOOK_ONLY_NOTE}`, SAID, '晨报', quiet), routine: '晨报', wake: note === WAKE_NOTE, text: SAID },
  { message: scheduledRunMessage(note, '', '晨报', quiet), routine: '晨报', wake: note === WAKE_NOTE, text: '' }
])),
  // Those that end as both once did.
  { message: `${WAKE_NOTE}\n\n${SAID}\n\n${EARLIER_QUIET_NOTE}`, routine: null, wake: true, text: SAID },
  { message: `（定时任务「晨报」）${UNATTENDED_NOTE}\n\n${SAID}\n\n${EARLIER_QUIET_NOTE}`, routine: '晨报', wake: false, text: SAID }
]

// A message that starts an agent on a handoff, with what the user added for it: '' for nothing,
// null where it is no such message.
export const HANDOFF_CASES: readonly { message: string; note: string | null }[] = [
  { message: handoffMessage('/tmp/handoff.md'), note: '' },
  { message: handoffMessage('/tmp/handoff.md', SAID), note: SAID },
  { message: handoffMessage('/tmp/handoff.md', `${RENEWED_HOME_NOTE}\n\n${SAID}`), note: SAID },
  { message: handoffMessage('C:\\Users\\Wei Li\\handoff.md', SAID), note: SAID },
  { message: handoffMessage('/tmp/hand\noff.md', SAID), note: null },
  { message: `帮我看看：${handoffMessage('/tmp/handoff.md')}`, note: null },
  { message: '请先阅读 Antumi 移交文件 再说', note: null },
  { message: SAID, note: null }
]

// All of them at once, in the order core puts them.
const outermost = ({ settledQuestions, routineRuns, handedOutWork, memoryUpdate, delegationWriting, agentUpdate, renewedHome, branchSwitch }: typeof NOTE_CASES) =>
  [settledQuestions, routineRuns, handedOutWork, memoryUpdate, delegationWriting, agentUpdate, renewedHome, branchSwitch].map((all) => (all[0]?.message ?? '').slice(0, -SAID.length))
export const STACKED: NotedMessage = { message: `${outermost(NOTE_CASES).join('')}${scheduledRunMessage(WAKE_NOTE, SAID, null, true)}`, shown: SAID }

// Words of the user's own that only look like a note.
export const PLAIN: readonly string[] = [
  SAID, '（我切换了分支：main', '（我切换了分支：main\n另外。文件已经变了，需要时请重新读。）', '（派出的活现在的情况，由 Antumi 附上，不是用户说的话：\n还没说完',
  '（定时任务「晨报」）几点跑？', `${UNATTENDED_NOTE}这句是什么意思？`, `${WAKE_NOTE}是谁写的`
]
