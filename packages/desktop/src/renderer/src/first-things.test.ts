import { describe, expect, it, vi } from 'vitest'
import { Conversation } from '@antumi/protocol'

vi.hoisted(() => {
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('window', { antumi: undefined, matchMedia, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('matchMedia', matchMedia)
})
import { mentionQuery } from './chat-mentions'
import { setLocale, t } from './i18n'
import { aboutAProject, FIRST_THINGS, latestProject, reviewPair, thingsLeft, withFirstThing } from './first-things'

const chat = (patch: object = {}) => Conversation.parse({ id: '00000001-0000-4000-8000-000000000000', title: 'Chat', titleLocked: false, agent: 'claude', workspacePath: '/w', projectPaths: [], managedWorkspace: false, sessionId: 's', createdAt: 0, updatedAt: 0, ...patch })
const LANGUAGES = ['en', 'zh-CN'] as const
const nothing = { tasks: {}, conversations: {}, discussions: {} }

describe('things to start with', () => {
  it('drops each once its way of handing work over has been used', () => {
    expect(thingsLeft(nothing)).toEqual(FIRST_THINGS)
    expect(thingsLeft({ ...nothing, conversations: { a: chat() } })).toEqual(['change', 'review', 'discuss'])
    expect(thingsLeft({ ...nothing, tasks: { t: {} }, discussions: { d: {} } })).toEqual(['understand', 'review'])
    const child = chat({ parentConversationId: '00000002-0000-4000-8000-000000000000' })
    expect(thingsLeft({ ...nothing, conversations: { child } })).toEqual(['understand', 'change', 'discuss'])
  })

  it('does not take a session brought over, or one of a task, for a conversation the user had', () => {
    expect(thingsLeft({ ...nothing, conversations: { a: chat({ projectGroupPath: '/w' }), b: chat({ taskId: 't' }) } })).toContain('understand')
    expect(thingsLeft({ ...nothing, conversations: { a: chat({ projectGroupPath: '/w', chat: { turn: 'idle' } }) } })).not.toContain('understand')
  })

  it('is about the project of the latest conversation, by its source rather than its worktree', () => {
    expect(latestProject({})).toBeNull()
    const older = chat({ projectPaths: ['/old'], updatedAt: 1 })
    expect(latestProject({ older, newer: chat({ projectPaths: ['/trees/shop'], projectGroupPath: '/shop', updatedAt: 2 }), none: chat({ updatedAt: 3 }) })).toBe('/shop')
    expect(latestProject({ older })).toBe('/old')
  })

  it('has the usual agent ask and another ready one review', () => {
    expect(reviewPair(['claude', 'codex'], 'codex', ['claude', 'codex'])).toEqual({ caller: 'codex', reviewer: 'claude' })
    expect(reviewPair(['claude', 'codex'], null, ['claude', 'codex'])).toEqual({ caller: 'claude', reviewer: 'codex' })
    expect(reviewPair(['claude', 'codex'], 'codex', ['claude'])).toBeNull()
    expect(reviewPair(['claude'], 'claude', ['claude', 'codex'])).toBeNull()
  })

  it('replaces only the words another card left, never what the user wrote', () => {
    const understand = t('FirstThings.understandText')
    const review = t('FirstThings.reviewText', { reviewer: 'Codex' })
    const first = withFirstThing({ text: '', mentions: [] }, understand)
    expect(first.text).toBe(understand)
    expect(withFirstThing(first, review).text).toBe(review)
    expect(withFirstThing({ text: review, mentions: [] }, understand).text).toBe(understand)
    expect(withFirstThing({ text: 'mine', mentions: [] }, review).text).toBe(`mine\n\n${review}`)
  })

  it('knows words of a card that say "this project", also with some of the user\'s around them', () => {
    for (const words of ['understandText', 'discussText', 'changeTask', 'changeDetails'] as const) expect(aboutAProject(`Hi. ${t(`FirstThings.${words}`)}`)).toBe(true)
    expect(aboutAProject(t('FirstThings.reviewText', { reviewer: 'Codex' }))).toBe(true)
    expect(aboutAProject('Write a haiku')).toBe(false)
  })

  it('names the reviewer without leaving the @ menu open at the end of the words', () => {
    for (const language of LANGUAGES) {
      setLocale(language)
      const review = t('FirstThings.reviewText', { reviewer: 'Codex' })
      expect(review).toContain('@Codex ')
      expect(mentionQuery(review, review.length)).toBeNull()
    }
    setLocale('en')
  })
})
