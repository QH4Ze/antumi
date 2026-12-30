import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Conversation } from '@antumi/protocol'
import { setLocale, t } from '../i18n'
import { renderToStaticMarkup } from '../test-host'
import type { RequestItem } from './ChatRequestCards'
import { ChatSurfaceContext } from './chat-surface'
import { PendingRequests } from './PendingRequests'
import { popupSurface } from './RequestPopup'

vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})

beforeEach(() => setLocale('zh-CN'))

const conversation: Conversation = {
  id: 'c', title: '会话', titleLocked: false, agent: 'claude', workspacePath: '/w', projectPaths: [], managedWorkspace: true,
  sessionId: 's', createdAt: 0, updatedAt: 0, lastExit: null, chat: { turn: 'awaiting' }, taskId: null
}
const plan: RequestItem = {
  id: 'p', stageId: 's', revision: 1, at: 0, kind: 'approval', requestId: 'plan', tool: 'ExitPlanMode',
  title: 'Plan', toolItemId: null, detail: 'Plan', decisions: ['allow', 'deny'], resolution: null
}
const surface = popupSurface('local', { conversationId: 'c', title: '会话', target: { kind: 'conversation', id: 'c' }, request: { requestId: 'plan', kind: 'approval', tool: 'ExitPlanMode', title: 'Plan', decisions: ['allow', 'deny'], open: 1 } }, conversation, {}, {})
const card = (escapeToSkip?: boolean) => renderToStaticMarkup(createElement(ChatSurfaceContext.Provider, { value: surface },
  createElement(PendingRequests, { conversation, pending: [plan], tools: new Map(), modes: [], escapeToSkip })))

it('leaves Escape to what holds a plan card: in the popup and by the pet it closes that, and stops no agent', () => {
  expect(card()).toContain(t('ChatPlan.numberKeysToSelectEnterToSubmitEsc'))
  const held = card(false)
  expect(held).not.toContain(t('ChatPlan.numberKeysToSelectEnterToSubmitEsc'))
  expect(held).toContain(t('ChatRequestCards.numberKeysToSelectEnterToSubmit'))
})
