import { beforeAll, describe, expect, it } from 'vitest'
import {
  Discussion as ProtocolDiscussion, DiscussionPost as ProtocolPost, EVERYONE as PROTOCOL_EVERYONE, DEFAULT_CHAT_IMAGES, MAX_DISCUSSION_TEXT, checkArchiveDiscussion,
  checkDiscussionAction, checkDiscussionMention, memberLetter as protocolLetter, mentionChoices as protocolChoices, mentionQuery as protocolQuery,
  mentionedMembers as protocolMentioned, mergePosts as protocolMerge, researchSteps as protocolResearch, reviewSteps as protocolReview, type DiscussionAction
} from '@antumi/protocol'
import type { JsonValue } from '../entry/src/main/ets/link/json'
import { parseConversation, type Conversation } from '../entry/src/main/ets/model/conversation'
import { listedProjects } from '../entry/src/main/ets/model/conversation-projects'
import { waitingConversations } from '../entry/src/main/ets/model/conversation-rows'
import {
  canArchiveDiscussion, discussionActionOpen, memberLetter, mentionsOpen, mergePosts, parseDiscussion, parsePost, researchSteps, reviewSteps, type Discussion, type DiscussionPost
} from '../entry/src/main/ets/model/discussion'
import { discussionBlocks, failedPost, type DiscussionBlock, type DiscussionDelivery } from '../entry/src/main/ets/model/discussion-blocks'
import { discussionControls, mentionBlock } from '../entry/src/main/ets/model/discussion-controls'
import { EVERYONE, mentionChoices, mentionQuery, mentionedMembers } from '../entry/src/main/ets/model/discussion-mentions'
import { postRows } from '../entry/src/main/ets/model/discussion-post-rows'
import { discussionLine, discussionProgress, discussionStatus, memberSeat, spokenMembers } from '../entry/src/main/ets/model/discussion-progress'
import { filterDiscussions, groupOfMember, inKnownGroup, listEntries, listSections, listedDiscussions, requestsCovered } from '../entry/src/main/ets/model/discussion-rows'
import { textPages } from '../entry/src/main/ets/model/text-pages'
import { readFileSync } from 'node:fs'
import { useResourceWords } from './words'

// Group chats as the HarmonyOS app reads and shows them: the protocol's rules it carries a copy of,
// held to the protocol's own, and what its rows say.

const ANN = crypto.randomUUID(), BO = crypto.randomUUID(), CY = crypto.randomUUID()
const member = (id: string, name: string, changes: Record<string, unknown> = {}) =>
  ({ id, agent: 'claude', name, role: '', model: null, effort: null, conversationId: crypto.randomUUID(), status: 'idle', ...changes })

// What the computer sends, through its own schema.
function wire(changes: Record<string, unknown> = {}): ProtocolDiscussion {
  return ProtocolDiscussion.parse({
    id: crypto.randomUUID(), title: '状态库', topic: '要不要换？', projectPaths: ['/work/todo-web'], members: [member(ANN, 'Ann'), member(BO, 'Bo'), member(CY, 'Cy')], chairId: ANN,
    maxRounds: 3, anonymous: false, state: 'running', step: 'round', round: 1, lastRound: 3, pinnedAt: null, createdAt: 1, updatedAt: 1, ...changes
  })
}
let sequence = 0
const wirePost = (changes: Record<string, unknown> = {}): ProtocolPost => ProtocolPost.parse({
  id: crypto.randomUUID(), discussionId: crypto.randomUUID(), sequence: ++sequence, round: 1, memberId: ANN, kind: 'opening', text: 'words', mentions: [],
  state: 'done', error: null, createdAt: 1, updatedAt: 1, ...changes
})

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value))
function read(discussion: ProtocolDiscussion): Discussion {
  const parsed = parseDiscussion(json(discussion))
  if (parsed === null) throw new Error('not read')
  return parsed
}
function readPost(post: ProtocolPost): DiscussionPost {
  const parsed = parsePost(json(post))
  if (parsed === null) throw new Error('not read')
  return parsed
}
const group = (changes: Record<string, unknown> = {}) => read(wire(changes))
const post = (changes: Record<string, unknown> = {}) => readPost(wirePost(changes))
const said = (text: string, changes: Record<string, unknown> = {}) => post({ memberId: null, kind: 'user', text, ...changes })
const byId = <T extends { id: string }>(...list: T[]) => new Map(list.map((each): [string, T] => [each.id, each]))

const approval = { requestId: 'r1', kind: 'approval', tool: 'Bash', title: 'npm ls react', decisions: ['allow', 'deny'], open: 1 }
function chat(changes: Record<string, unknown> = {}): Conversation {
  const parsed = parseConversation(json({
    id: crypto.randomUUID(), title: 'Chat', titleLocked: false, agent: 'codex', workspacePath: '/work/app', projectPaths: ['/work/app'], managedWorkspace: false,
    sessionId: 's1', createdAt: 1, updatedAt: 1, chat: { turn: 'idle' }, ...changes
  }))
  if (parsed === null) throw new Error('not read')
  return parsed
}
const waitsIn = (discussion: Discussion, seat: number, request: Record<string, unknown> = approval, updatedAt = 1) =>
  chat({ id: discussion.members[seat]!.conversationId, discussionId: discussion.id, chat: { turn: 'awaiting', request }, updatedAt })

const STATES = ['running', 'pausing', 'paused', 'done']
const FORMATS = ['roundtable', 'review', 'research', 'free']

beforeAll(() => useResourceWords())

describe('the protocol\'s rules, as the app carries them', () => {
  it('offers what the computer would accept, in every state', () => {
    const actions: DiscussionAction[] = ['pause', 'resume', 'nextRound', 'conclude', 'stop']
    for (const format of FORMATS) for (const state of STATES) for (const step of ['round', 'summary']) for (const status of ['idle', 'working', 'awaiting']) {
      const sent = wire({ format, state, step, members: [member(ANN, 'Ann'), member(BO, 'Bo', { status })] })
      const held = read(sent)
      const at = `${format} ${state} ${step} ${status}`
      for (const action of actions) expect(discussionActionOpen(held, action), `${at} ${action}`).toBe(checkDiscussionAction(sent, action) === null)
      expect(canArchiveDiscussion(held), at).toBe(checkArchiveDiscussion(sent) === null)
      expect(mentionsOpen(held), at).toBe(checkDiscussionMention(sent) === null)
    }
  })

  it('finds who a message names, and who an @ may', () => {
    expect(EVERYONE).toBe(PROTOCOL_EVERYONE)
    const people = [member(ANN, 'Ann'), member(BO, 'Ann B'), member(CY, '小柯')]
    const { members } = group({ members: people })
    for (const text of ['hi', '@Ann why?', '@Ann B why?', '@Ann B @Ann', '＠小柯 说说', '@所有人', '@everyone', '@everyoneelse', 'a@Ann.com', '@Nobody']) {
      expect(mentionedMembers(text, members), text).toEqual(protocolMentioned(text, people))
      for (let caret = 0; caret <= text.length; caret++) {
        const query = protocolQuery(text, caret)
        expect(mentionQuery(text, caret), `${text} ${caret}`).toEqual(query)
        if (query === null) continue
        const found = mentionChoices(members, query.query)
        const names = [...(found.everyone ? [EVERYONE] : []), ...found.members.map((each) => each.name)]
        expect(names).toEqual(protocolChoices(people, query.query).map((each) => typeof each === 'string' ? each : each.name))
      }
    }
    expect(mentionQuery('@A', -1)).toBeNull()
  })

  it('merges posts, letters members and lines up the steps alike', () => {
    const one = wirePost({ text: 'one' }), two = wirePost({ text: 'two', updatedAt: 5 })
    const incoming = [{ ...two, text: 'older', updatedAt: 2 }, { ...one, text: 'newer', updatedAt: 3 }, wirePost({ text: 'three' })]
    expect(mergePosts([readPost(two), readPost(one)], incoming.map(readPost)).map((each) => each.text)).toEqual(protocolMerge([two, one], incoming).map((each) => each.text))

    const gone = crypto.randomUUID()
    for (const positions of [[0, 1, 2], [3, 1, 4]]) {
      const sent = wire({ members: [ANN, BO, CY].map((id, index) => member(id, id, { position: positions[index] })), formerMembers: [member(gone, 'Gus', { position: 7 })] })
      for (const id of [ANN, BO, CY, gone, 'nobody']) expect(memberLetter(read(sent), id)).toBe(protocolLetter(sent, id))
    }

    const review = [
      wirePost({ stage: 'draft', version: 1 }), wirePost({ round: 2, memberId: BO, stage: 'review', version: 1, verdict: 'pass' }),
      wirePost({ round: 2, memberId: CY, stage: 'review', version: 1, verdict: 'change' }), wirePost({ round: 3, stage: 'revise', version: 2, state: 'pending' }),
      wirePost({ round: 4, memberId: BO, stage: 'review', version: 2, state: 'failed' }), wirePost({ round: 4, kind: 'summary', stage: 'final', version: 2, verdict: 'change' })
    ]
    const research = [
      wirePost({ stage: 'split' }), wirePost({ round: 2, memberId: BO, stage: 'research' }), wirePost({ round: 2, memberId: CY, stage: 'research', state: 'failed' }),
      wirePost({ round: 2, memberId: CY, stage: 'research', state: 'pending' }), wirePost({ round: 3, kind: 'summary', stage: 'final' })
    ]
    for (let count = 0; count <= review.length; count++) for (const state of ['running', 'done']) {
      const sent = wire({ format: 'review', state }), posts = review.slice(0, count)
      expect(reviewSteps(read(sent), posts.map(readPost)).map(({ stage, state, verdict }) => [stage, state, verdict]), `${count} ${state}`)
        .toEqual(protocolReview(sent, posts).map((step) => [step.stage, step.state, 'verdict' in step ? step.verdict ?? null : null]))
    }
    for (let count = 0; count <= research.length; count++) {
      const sent = wire({ format: 'research' }), posts = research.slice(0, count)
      expect(researchSteps(read(sent), posts.map(readPost)).map(({ stage, state }) => [stage, state])).toEqual(protocolResearch(sent, posts).map(({ stage, state }) => [stage, state]))
    }
  })

  it('takes as much with one message as the computer', () => {
    const source = (file: string) => readFileSync(new URL(`../entry/src/main/ets/chat/${file}`, import.meta.url), 'utf8')
    expect(source('DiscussionComposer.ets')).toContain(`MAX_DISCUSSION_TEXT = ${MAX_DISCUSSION_TEXT};`)
    expect(source('ComposerParts.ets')).toContain(`MAX_IMAGES = ${DEFAULT_CHAT_IMAGES};`)
  })
})

describe('reading a group chat', () => {
  it('reads the same from the computer and from the cache, and leaves out what it cannot', () => {
    const sent = wire({ lastPost: { memberId: ANN, text: 'ok', createdAt: 3 }, formerMembers: [member(crypto.randomUUID(), 'Gus')], workingSince: 9 })
    const held = read(sent)
    expect(parseDiscussion(json(held))).toEqual(held)
    expect(held).toMatchObject({ title: '状态库', workingSince: 9, lastPost: { text: 'ok' }, archivedAt: null })
    expect(parseDiscussion(json({ ...sent, format: 'debate' }))).toBeNull()
    expect(parseDiscussion(json({ ...sent, id: 5 }))).toBeNull()
    const own = post({ images: [{ id: `${'a'.repeat(64)}.png`, mime: 'image/png', size: 5, width: 3, height: 4 }] })
    expect(parsePost(json(own))).toEqual(own)
  })
})

describe('what a group chat page shows', () => {
  const lines = (discussion: Discussion, posts: DiscussionPost[], sent: DiscussionDelivery[] = []) => discussionBlocks(discussion, posts, sent)
    .map((block: DiscussionBlock) => block.kind === 'topic' ? 'topic' : block.kind === 'line' ? `-- ${block.text}` : block.delivery !== null ? `> ${block.delivery.text}` : block.post!.text)
  const sending: DiscussionDelivery = { ref: 'r', text: 'two', images: [], mentions: [], phase: 'sending', error: null, uncertain: false }

  it('tells a round table by its rounds, started over on a new topic', () => {
    expect(lines(group(), [
      post({ text: 'a1' }), said('note'), post({ memberId: BO, text: 'b1' }), post({ round: 2, kind: 'rebuttal', text: 'a2' }), post({ round: 2, kind: 'summary', text: 'sum' }),
      said('Next', { round: 3, topic: true }), post({ round: 3, text: 'a3' })
    ])).toEqual(['topic', '-- 第 1 轮 · 各自独立回答', 'a1', 'b1', 'note', '-- 第 2 轮 · 互相回应', 'a2', '-- 讨论结束 · Ann 总结', 'sum', '-- 新议题', 'Next', '-- 第 1 轮 · 各自独立回答', 'a3'])
  })

  it('tells a review and research by their steps, and a free chat as it came', () => {
    expect(lines(group({ format: 'review' }), [
      post({ stage: 'draft', version: 1, text: 'v1' }), post({ round: 2, memberId: BO, stage: 'review', version: 1, verdict: 'pass', text: 'fine' }),
      post({ round: 2, kind: 'summary', stage: 'final', version: 1, verdict: 'pass', text: 'final' })
    ])).toEqual(['topic', '-- 第 1 版 · 起草', 'v1', '-- 第 1 版 · 评审 · 互不可见', 'fine', '-- 评审全部通过，第 1 版定稿', 'final'])
    expect(lines(group({ format: 'research' }), [post({ stage: 'split', text: 'parts' }), post({ round: 2, memberId: BO, stage: 'research', text: 'found' })]))
      .toEqual(['topic', '-- 拆题', 'parts', '-- 各自调研 · 互不可见', 'found'])
    expect(lines(group({ format: 'free' }), [said('Sync?'), post({ memberId: BO, skipped: true, text: '' }), post({ memberId: null, kind: 'notice', text: 'Cy 加入' })], [sending]))
      .toEqual(['topic', 'Sync?', '-- Bo 跳过', '-- Cy 加入', '> two'])
  })

  it('draws a post again when it changes, and no other', () => {
    const discussion = group({ members: [member(ANN, 'Ann'), member(BO, 'Bo', { role: '反对方' }), member(CY, 'Cy', { role: '一段很长很长的角色说明' })] })
    const pending = post({ memberId: BO, state: 'pending', text: '' }), done = post({ text: 'a' }), third = post({ memberId: CY })
    const versions = (posts: DiscussionPost[], awaiting: string[] = [], of = discussion) => new Map(postRows(of, posts, [], awaiting).map((row) => [row.key, row.version]))
    const before = versions([done, pending, third])
    const changed = (after: Map<string, string>) => [...after].filter(([key, version]) => before.get(key) !== version).map(([key]) => key)
    expect(changed(versions([done, pending, third], [BO]))).toEqual([pending.id])
    expect(changed(versions([done, { ...pending, state: 'done', text: 'b', updatedAt: 2 }, third]))).toEqual([pending.id])
    expect(changed(versions([done, pending, third], [], { ...discussion, round: 2, updatedAt: 9 }))).toEqual([])
    expect(postRows(discussion, [done, pending, third], [], []).slice(2).map((row) => [row.name, row.tag])).toEqual([['Ann', '主持人'], ['Bo', '反对方'], ['Cy', '']])
  })

  it('names one that has left, and one nobody knows', () => {
    const gone = crypto.randomUUID()
    const rows = postRows(group({ format: 'free', formerMembers: [member(gone, 'Gus')] }), [post({ memberId: gone }), post({ memberId: crypto.randomUUID() })], [], [])
    expect(rows.slice(1).map((row) => [row.name, row.left])).toEqual([['Gus', true], ['已移除的成员', false]])
  })

  it('says why a post failed', () => {
    expect(failedPost('agent-lost\nsegfault\nat 1')).toEqual({ reason: 'Agent 已退出，没有留下结果', detail: 'segfault\nat 1' })
    expect(failedPost('Rate limited')).toEqual({ reason: 'Rate limited', detail: '' })
    expect(failedPost(null).reason).toBe('未知原因')
  })

  it('seats members by the format, and tells who has spoken', () => {
    const seats = (format: string) => [ANN, BO].map((id) => memberSeat(group({ format }), id))
    expect(FORMATS.map(seats)).toEqual([['主持人', ''], ['作者', '评审'], ['主持人', '调研员'], ['', '']])
    const posts = [post({ memberId: CY }), post({ round: 2 }), post({ round: 2, memberId: BO, state: 'pending' })]
    expect(spokenMembers(group({ round: 2 }), posts)).toEqual([ANN])
  })

  it('offers the controls of the format, and holds a name back while its member speaks', () => {
    const labels = (changes: Record<string, unknown>) => discussionControls(group(changes)).map((control) => control.label)
    expect(labels({})).toEqual(['暂停', '立即总结'])
    expect(labels({ format: 'review', state: 'paused' })).toEqual(['继续', '再改一版', '结束并整理已有结果'])
    expect(labels({ format: 'free' })).toEqual([])
    const busy = group({ members: [member(ANN, 'Ann'), member(BO, 'Bo', { status: 'working' })] })
    expect([mentionBlock(busy, '@Ann why?'), mentionBlock(busy, '@Bo why?')]).toEqual(['', 'Bo 还在发言，等说完再问'])
    expect(mentionBlock(group({ format: 'review' }), '@Ann why?')).toBe('这一步还在进行，点名要等它结束')
  })

  it('cuts a long text at line ends and loses nothing but them', () => {
    expect([textPages('ab\ncd\nef', 5), textPages('abcdefg', 3), textPages('ab😀cd', 3)]).toEqual([['ab\ncd', 'ef'], ['abc', 'def', 'g'], ['ab', '😀c', 'd']])
  })
})

describe('group chats in the conversation list', () => {
  it('sorts them among the conversations by what they wait on and work', () => {
    const waits = group({ state: 'paused' })
    const asks = waitsIn(waits, 1, approval, 9)
    const plainWaiting = chat({ chat: { turn: 'awaiting', request: approval }, updatedAt: 5 })
    const running = group(), plainRunning = chat({ chat: { turn: 'running' }, updatedAt: 4 })
    const done = group({ state: 'done', updatedAt: 3 }), plain = chat({ updatedAt: 6 })
    const free = group({ format: 'free', state: 'paused', lastPost: { memberId: null, text: 'hi', createdAt: 8 } })
    const sections = listSections(listEntries([plainWaiting, plainRunning, plain], [waits, running, done, free], byId(asks)))
    expect(sections.waiting.map((each) => each.id)).toEqual([waits.id, plainWaiting.id])
    expect(sections.running.map((each) => each.id)).toEqual([plainRunning.id, running.id])
    // What was last said counts, the group itself not changing for it.
    expect(sections.recent.map((each) => each.id)).toEqual([free.id, plain.id, done.id])
  })

  it('stands for its members, each still counted; one put away or left waits on nobody', () => {
    const discussion = group()
    const first = waitsIn(discussion, 0), third = waitsIn(discussion, 2)
    const waiting = (groups: Map<string, Discussion>, ...held: Conversation[]) => waitingConversations(byId(...held).values(), new Map(), groups)
    expect([inKnownGroup(first, byId(discussion)), inKnownGroup(first, new Map())]).toEqual([true, false])
    expect(waiting(byId(discussion), first, third)).toHaveLength(2)
    expect(waiting(new Map(), first)).toEqual([first])
    expect(requestsCovered(listSections(listEntries([], [discussion], byId(first, third))).waiting)).toBe(2)
    const archived = { ...discussion, archivedAt: 5 }
    expect([listedDiscussions([archived]), waiting(byId(archived), first)]).toEqual([[], []])
    const left: Discussion = { ...discussion, members: discussion.members.slice(1), formerMembers: discussion.members.slice(0, 1) }
    expect(waiting(byId(left), first)).toEqual([])
    expect([groupOfMember([left], first.id)?.id, groupOfMember([left], 'nobody')]).toEqual([left.id, null])
  })

  it('narrows by its first project and by title, topic or project', () => {
    const web = group(), notes = group({ title: 'Release', topic: 'What next', projectPaths: ['/work/notes-app', '/work/todo-web'] }), none = group({ title: 'Plain', topic: 'Talk', projectPaths: [] })
    const ids = (project: string | null, query = '') => filterDiscussions([web, notes, none], project, query).map((each) => each.id)
    expect([ids('/work/todo-web'), ids(null, '要不要'), ids(null, 'todo-web'), ids(null, 'release')]).toEqual([[web.id], [web.id], [web.id, notes.id], [notes.id]])
    expect(listedProjects([], new Map(), [web, notes, none])).toEqual(['/work/notes-app', '/work/todo-web'])
  })

  it('says who asks what, how far it is, or what was last said', () => {
    const line = (discussion: Discussion, asking: Conversation | null = null) =>
      discussionLine(discussion, asking, asking?.request?.title ?? '', discussionStatus(discussion, asking === null ? 0 : 1))
    const running = group({ round: 2, members: [member(ANN, 'Ann', { status: 'working' }), member(BO, 'Bo', { status: 'working' }), member(CY, 'Cy')] })
    expect(line(running)).toEqual({ word: '讨论中', text: '第 2/3 轮 · Ann、Bo 正在发言' })
    expect(line(running, waitsIn(running, 1))).toEqual({ word: '等你确认', text: 'Bo：npm ls react' })
    expect(line(running, waitsIn(running, 1, { ...approval, kind: 'question', tool: null, title: '哪个？', decisions: [] })).word).toBe('在问你')
    // Told as waiting before its conversation is.
    expect(line(group({ members: [member(ANN, 'Ann', { status: 'awaiting' })] }))).toEqual({ word: '等你确认', text: 'Ann' })
    const last = (memberId: string | null) => ({ lastPost: { memberId, text: '先不换', createdAt: 2 } })
    expect(line(group({ state: 'done', ...last(ANN) }))).toEqual({ word: '已总结', text: '先不换' })
    expect(line(group({ state: 'paused', ...last(null) }))).toEqual({ word: '已暂停', text: '你：先不换' })
    expect(line(group({ format: 'free', state: 'paused' }))).toEqual({ word: '', text: '等你发言' })
  })

  it('reads how far it is by its format', () => {
    const progress = (changes: Record<string, unknown>) => discussionProgress(group(changes))
    expect([
      progress({ round: 0 }), progress({ round: 5, lastRound: 6, topicStart: 3 }), progress({ state: 'pausing' }), progress({ state: 'done' }),
      progress({ format: 'review' }), progress({ format: 'review', round: 4 }), progress({ format: 'review', round: 3 }), progress({ format: 'research', round: 2 }),
      progress({ format: 'free' }), progress({ format: 'free', state: 'paused' })
    ]).toEqual(['准备中', '第 2/3 轮', '第 1/3 轮 · 本轮结束后暂停', '已总结', '起草中', '第 2 版评审中', '修订第 2 版', '调研中', '依次回答中', '等你发言'])
  })
})
