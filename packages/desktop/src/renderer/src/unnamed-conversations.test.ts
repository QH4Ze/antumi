import { afterEach, describe, expect, it } from 'vitest'
import { UNNAMED_CONVERSATION } from '@antumi/protocol'
import { setLocale } from './i18n'
import { seedConversation, testCore } from './test-host'

const id = '00000000-0000-4000-8000-000000000001'
const put = (fields: { title: string; titleLocked?: boolean }) => {
  const conversation = { ...seedConversation(id), ...fields }
  testCore.setState((s) => ({ conversations: { ...s.conversations, [id]: conversation } }))
}
const title = () => testCore.getState().conversations[id]?.title

describe('a conversation nothing has named', () => {
  afterEach(() => { setLocale('zh-CN'); testCore.setState({ conversations: {} }) })

  it('reads in the interface language, and follows it as it changes', () => {
    setLocale('en')
    put({ title: UNNAMED_CONVERSATION })
    expect(title()).toBe('New conversation')
    setLocale('zh-CN')
    expect(title()).toBe('新会话')
    setLocale('en')
    expect(title()).toBe('New conversation')
  })

  it('leaves alone a name it was given, the same words too where the user chose them', () => {
    setLocale('en')
    put({ title: 'Review invoice totals' })
    expect(title()).toBe('Review invoice totals')
    put({ title: UNNAMED_CONVERSATION, titleLocked: true })
    expect(title()).toBe(UNNAMED_CONVERSATION)
  })
})
