import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrowserTab, Conversation, Task } from '@antumi/protocol'
import { browserContextText, browserConversationChoices, browserConversationTarget, browserQuoteText, sendBrowserContextToComposer, shownChoices } from './browser-context'
import { useWindow } from './window-store'
import { takeComposerInsertions } from './composer-insertions'
import { composeMessage, looseImages, parseQuotes, quoteShown } from './chat-quotes'
import { TEST_HOST, testCore } from './test-host'

vi.mock('./helper-conversations', () => ({ focusChatInput: vi.fn() }))

const conversation = Conversation.parse({ id: '11111111-1111-4111-8111-111111111111', title: 'Web app', titleLocked: false, agent: 'claude', workspacePath: '/project', managedWorkspace: false, sessionId: null, projectPaths: [], createdAt: 1, updatedAt: 1 })
const tab = BrowserTab.parse({ id: '55555555-5555-4555-8555-555555555555', conversationId: null, userOwned: true, url: 'http://localhost/', title: 'Example', loading: false, active: true, createdAt: 1 })

beforeEach(() => { testCore.setState(testCore.getInitialState(), true); useWindow.setState(useWindow.getInitialState(), true); takeComposerInsertions(null); takeComposerInsertions(conversation.id) })
afterEach(() => vi.unstubAllGlobals())

describe('browser feedback in the chat composer', () => {
  it('queues page context and its image without CSS by default, without starting a conversation or replacing existing input', async () => {
    testCore.setState({ conversations: { [conversation.id]: conversation } })
    useWindow.setState({ section: 'conversations', selectedConversationId: conversation.id, overviewOpen: false })
    const context = { url: tab.url, title: 'Example', text: 'Selected text', selector: '#buy', html: '<button id="buy">Buy</button>', styles: { display: 'flex' } }
    const text = browserContextText(context, tab.id)
    await sendBrowserContextToComposer(TEST_HOST, tab, text, [{ id: `${'a'.repeat(64)}.jpg`, width: 100, height: 60 }])
    const pending = takeComposerInsertions(conversation.id)
    expect(pending).toHaveLength(1)
    expect(pending[0]?.text).toContain('#buy')
    expect(pending[0]?.text).toContain('<button id="buy">Buy</button>')
    expect(pending[0]?.text).not.toContain('CSS:')
    expect(pending[0]?.text).not.toContain('display: flex;')
    expect(pending[0]?.images).toHaveLength(1)
    expect(takeComposerInsertions(conversation.id)).toEqual([])
    expect(useWindow.getState().conversationDraft).toBe(false)
  })

  it('includes computed CSS only when requested and styles are present', () => {
    const context = { url: tab.url, title: 'Example', text: '', selector: '#buy', html: '<button id="buy">Buy</button>', styles: { display: 'flex', color: 'rgb(0, 0, 0)' } }
    const withCss = browserContextText(context, tab.id, { includeStyles: true })
    expect(withCss).toContain('CSS:\ndisplay: flex;\ncolor: rgb(0, 0, 0);')
    const emptyCss = browserContextText({ ...context, styles: {} }, tab.id, { includeStyles: true })
    expect(emptyCss).not.toContain('CSS:')
  })

  it('quotes a picked element as a card that shows its name and comment, not its HTML', async () => {
    testCore.setState({ conversations: { [conversation.id]: conversation } })
    useWindow.setState({ section: 'conversations', selectedConversationId: conversation.id, overviewOpen: false })
    const context = { url: tab.url, title: 'Example', text: 'Buy\n now', selector: 'main > button.primary:nth-of-type(2)', html: `<button>${'x'.repeat(9000)}</button>`, styles: {} }
    const image = { id: `${'a'.repeat(64)}.jpg`, width: 100, height: 60 }
    await sendBrowserContextToComposer(TEST_HOST, tab, browserQuoteText('element', context, tab.id), [image], { quote: true, note: 'Make it blue', stay: true })
    const [pending] = takeComposerInsertions(conversation.id)
    expect(pending).toMatchObject({ text: '', images: [image], quotes: [{ source: 'browser', note: 'Make it blue', image: image.id }] })
    const sent = parseQuotes(composeMessage(pending?.quotes ?? [], 'Please fix'))
    expect(sent.body).toBe('Please fix')
    expect(sent.quotes).toHaveLength(1)
    expect(sent.quotes.map(quoteShown)).toEqual(['button.primary · Buy now'])
    expect(sent.quotes[0]?.text).toContain('main > button.primary:nth-of-type(2)')
    expect(looseImages([image, { id: 'other' }], pending?.quotes ?? [])).toEqual([{ id: 'other' }])
    expect(sent.quotes[0]?.text.length).toBeLessThan(5000)
  })

  it('uses the task conversation even if it is not listed as a free conversation', () => {
    const task = Task.parse({ id: 'task', title: 'Fix checkout', details: '', status: 'running', agent: 'claude', repos: [], dependsOn: [], conversationId: 'task-conversation', createdAt: 1, updatedAt: 1 })
    testCore.setState({ tasks: { [task.id]: task } })
    useWindow.setState({ section: 'tasks', overviewOpen: false, selectedId: task.id })
    expect(browserConversationTarget(useWindow.getState(), testCore.getState(), tab)).toBe('task-conversation')
    expect(browserConversationChoices(testCore.getState())).toContainEqual({ id: 'task-conversation', title: 'Fix checkout' })
  })

  it('offers context on the new-conversation page when no existing conversation is selected', async () => {
    await sendBrowserContextToComposer(TEST_HOST, tab, 'Page feedback')
    expect(useWindow.getState().conversationDraft).toBe(true)
    expect(takeComposerInsertions(null)).toEqual([{ text: 'Page feedback', images: [] }])
  })
  it('keeps context in an open new-conversation draft even if the page belongs to another chat', async () => {
    testCore.setState({ conversations: { [conversation.id]: conversation } })
    useWindow.setState({ section: 'conversations', overviewOpen: false, conversationDraft: true })
    await sendBrowserContextToComposer(TEST_HOST, { ...tab, conversationId: conversation.id }, 'Draft feedback')
    expect(takeComposerInsertions(null)).toEqual([{ text: 'Draft feedback', images: [] }])
    expect(takeComposerInsertions(conversation.id)).toEqual([])
  })

  it('forwards detached browser feedback with its image and waits for the main window receipt', async () => {
    vi.stubGlobal('location', { hash: '#panel-browser' })
    let accept: ((value: boolean) => void) | undefined
    const send = vi.fn(() => new Promise<boolean>((resolve) => { accept = resolve }))
    vi.stubGlobal('window', { antumi: { sendPanelBrowserContext: send } })
    const images = [{ id: `${'a'.repeat(64)}.jpg`, width: 100, height: 60 }]
    const sending = sendBrowserContextToComposer(TEST_HOST, tab, 'Feedback', images)
    expect(send).toHaveBeenCalledWith({ tab, text: 'Feedback', images })
    expect(takeComposerInsertions(null)).toEqual([])
    expect(takeComposerInsertions(conversation.id)).toEqual([])
    expect(useWindow.getState().conversationDraft).toBe(false)
    if (!accept) throw new Error('Missing IPC request')
    accept(true)
    expect(await sending).toBe(true)
  })

  it('shows rejected or disconnected chat deliveries instead of reporting success', async () => {
    vi.stubGlobal('location', { hash: '#panel-browser' })
    const send = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('Disconnected'))
    vi.stubGlobal('window', { antumi: { sendPanelBrowserContext: send } })
    expect(await sendBrowserContextToComposer(TEST_HOST, tab, 'Feedback')).toBe(false)
    expect(useWindow.getState().error).toBeTruthy()
    expect(await sendBrowserContextToComposer(TEST_HOST, tab, 'Feedback')).toBe(false)
    expect(useWindow.getState().error).toBe('Disconnected')
    expect(takeComposerInsertions(null)).toEqual([])
  })

})

describe('conversations a page can be shared with', () => {
  it('lists task chats among the rest by time, the latest first', () => {
    const at = (id: string, title: string, updatedAt: number) => ({ ...conversation, id, title, updatedAt })
    const task = Task.parse({ id: 'task', title: 'Fix checkout', details: '', status: 'running', agent: 'claude', repos: [], dependsOn: [], conversationId: 'task-conversation', createdAt: 1, updatedAt: 20 })
    testCore.setState({ conversations: { old: at('old', 'Old', 10), new: at('new', 'New', 30) }, tasks: { [task.id]: task } })
    expect(browserConversationChoices(testCore.getState()).map((item) => item.title)).toEqual(['New', 'Fix checkout', 'Old'])
  })

  it('shows the first few and counts the rest, keeping the picked one listed', () => {
    const choices = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, title: id }))
    expect(shownChoices(choices, 2, null)).toEqual({ shown: [choices[0], choices[1]], more: 3 })
    expect(shownChoices(choices, 2, 'a')).toEqual({ shown: [choices[0], choices[1]], more: 3 })
    expect(shownChoices(choices, 2, 'd')).toEqual({ shown: [choices[0], choices[1], choices[3]], more: 2 })
    expect(shownChoices(choices, 10, null)).toEqual({ shown: choices, more: 0 })
  })
})
