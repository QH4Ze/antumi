import path from 'node:path'
import { ChatItem, type MobilePreviewRef } from '@antumi/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MobilePreviews } from './mobile-previews'
import { Rejection } from './rejection'

const page = path.resolve('/work/a.html')
const ref: MobilePreviewRef = { conversationId: '11111111-1111-4111-8111-111111111111', stageId: 's', itemId: 't', path: page }
const shown = (extra: Record<string, unknown> = {}) => ChatItem.parse({
  kind: 'tool', id: 't', stageId: 's', revision: 1, at: 1, name: 'mcp__antumi__show_preview', title: page,
  input: JSON.stringify({ path: page }), status: 'done', output: null, ...extra
})

function reader() {
  const listeners: (() => void)[] = []
  return { onClose: (listener: () => void) => { listeners.push(listener); return () => {} }, close: () => listeners.forEach((listener) => listener()) }
}

describe('pages phones open', () => {
  let item: ChatItem | null
  let read: ReturnType<typeof vi.fn<(id: string, entry: string, resource?: string, limit?: number) => Promise<Buffer | null>>>
  let readDocument: ReturnType<typeof vi.fn<(id: string, file: string, limit: number) => Promise<Buffer | null>>>
  let previews: MobilePreviews
  beforeEach(() => {
    vi.useFakeTimers()
    item = shown()
    read = vi.fn(async (_id, _entry, resource) => resource === undefined ? Buffer.from('<img src="b.png"><p>页面</p>') : Buffer.from('B'))
    readDocument = vi.fn(async () => Buffer.from('# a'))
    previews = new MobilePreviews({ read, readDocument }, () => item, 1000)
  })
  afterEach(() => { vi.useRealTimers() })

  it('hands a page over in pieces, once', async () => {
    const phone = reader()
    const { id, size, omitted } = await previews.open(phone, ref)
    expect(omitted).toBe(0)
    const parts = []
    for (let offset = 0; offset < size; offset += 100) parts.push(previews.read(phone, id, offset, 100))
    const text = Buffer.concat(parts).toString()
    expect(text).toContain('<p>页面</p>')
    expect(text).toContain('data:image/png;base64,Qg==')
    expect(() => previews.read(phone, id, 0, 100)).toThrow(Rejection)
  })

  it('hands over a Markdown document a call wrote, as written, an empty one as a blank line', async () => {
    const doc = path.resolve('/work/a.md')
    item = shown({ name: 'Write', title: doc, input: null, diffs: [{ path: doc, change: 'add', patch: '' }] })
    for (const [written, sent] of [['# 标题\n![图](b.png)\n', '# 标题\n![图](b.png)\n'], ['', '\n']] as const) {
      readDocument.mockResolvedValue(Buffer.from(written))
      const phone = reader()
      const { id, size, omitted } = await previews.open(phone, { ...ref, path: doc })
      expect(omitted).toBe(0)
      expect(previews.read(phone, id, 0, size).toString()).toBe(sent)
    }
    expect(read).not.toHaveBeenCalled()
  })

  it('refuses a document no finished call wrote', async () => {
    const doc = path.resolve('/work/a.md')
    const diff = { path: doc, change: 'add', patch: '' }
    for (const other of [shown(), shown({ name: 'Write', status: 'running', diffs: [diff] }), shown({ name: 'Write', status: 'denied', diffs: [diff] }), shown({ name: 'Write', diffs: [{ ...diff, change: 'delete' }] })]) {
      item = other
      await expect(previews.open(reader(), { ...ref, path: doc })).rejects.toMatchObject({ reason: 'preview-not-shown' })
    }
    item = shown({ name: 'Write', diffs: [diff] })
    await expect(previews.open(reader(), { ...ref, path: path.resolve('/work/secret.md') })).rejects.toMatchObject({ reason: 'preview-not-shown' })
    expect(readDocument).not.toHaveBeenCalled()
  })

  it('refuses a file no call showed, whatever the project holds', async () => {
    const phone = reader()
    await expect(previews.open(phone, { ...ref, path: path.resolve('/work/secret.html') })).rejects.toMatchObject({ reason: 'preview-not-shown' })
    for (const other of [null, shown({ name: 'Read' }), shown({ status: 'running' }), shown({ status: 'denied' })]) {
      item = other
      await expect(previews.open(phone, ref)).rejects.toMatchObject({ reason: 'preview-not-shown' })
    }
    expect(read).not.toHaveBeenCalled()
  })

  it('passes on that the user has not allowed a file outside the project', async () => {
    read.mockRejectedValue(new Rejection('visualization-outside-workspace'))
    await expect(previews.open(reader(), ref)).rejects.toMatchObject({ reason: 'visualization-outside-workspace' })
  })

  it('keeps a page to the connection that opened it, until it goes or goes quiet', async () => {
    const phone = reader()
    const first = await previews.open(phone, ref)
    expect(() => previews.read(reader(), first.id, 0, 10)).toThrow(Rejection)
    const second = await previews.open(phone, ref)
    expect(() => previews.read(phone, first.id, 0, 10)).toThrow(Rejection)
    vi.advanceTimersByTime(900)
    previews.read(phone, second.id, 0, 10)
    vi.advanceTimersByTime(900)
    previews.read(phone, second.id, 0, 10)
    vi.advanceTimersByTime(1100)
    expect(() => previews.read(phone, second.id, 0, 10)).toThrow(Rejection)
    const third = await previews.open(phone, ref)
    phone.close()
    expect(() => previews.read(phone, third.id, 0, 10)).toThrow(Rejection)
  })
})
