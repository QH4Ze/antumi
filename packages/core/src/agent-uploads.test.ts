import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentKind, BrowserAction, ChatDecision } from '@antumi/protocol'
import { AgentUploads } from './agent-uploads'
import type { UploadFile } from './browser-upload'
import { Rejection } from './rejection'

const result: BrowserAction = { tab: { id: 't', conversationId: 'c', url: 'https://a.example/', title: '', loading: false, active: true, userDriving: false, agentActing: false, viewport: null, createdAt: 0 }, snapshot: '' }
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('AgentUploads', () => {
  let directory: string
  let first: string
  let second: string
  beforeEach(async () => {
    directory = await realpath(await mkdtemp(path.join(tmpdir(), 'antumi-uploads-')))
    first = path.join(directory, 'a.png')
    second = path.join(directory, 'b.png')
    await writeFile(first, 'a')
    await writeFile(second, 'b')
  })
  afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

  function setup(agent: AgentKind, decide: () => Promise<ChatDecision>, waitMs = 1_000) {
    const upload = vi.fn(async (_conversation: string, _tab: string, _ref: string, _files: readonly UploadFile[], _site: string) => result)
    const uploadSite = vi.fn((_conversation: string, _tab: string) => 'a.example')
    const ask = vi.fn((_conversation: string, _site: string, _files: readonly string[]) => decide())
    return { upload, uploadSite, ask, uploads: new AgentUploads(() => agent, { upload, uploadSite }, ask, waitMs) }
  }

  it('asks where the agent asks nothing itself, and uploads on a yes to the site asked about', async () => {
    const { uploads, upload, ask } = setup('codex', async () => 'allow')
    expect(await uploads.run('c', 't', 'e1', [first, second])).toBe(result)
    expect(ask.mock.calls).toEqual([['c', 'a.example', [first, second]]])
    expect(upload).toHaveBeenCalledWith('c', 't', 'e1', [{ path: first, name: 'a.png' }, { path: second, name: 'b.png' }], 'a.example')
  })

  it('leaves an agent that asks for MCP tools itself to its own mode', async () => {
    const { uploads, upload, ask } = setup('claude', async () => 'deny')
    expect(await uploads.run('c', 't', 'e1', [first])).toBe(result)
    expect(ask).not.toHaveBeenCalled()
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it.skipIf(process.platform === 'win32')('asks about the file a link leads to, and again once it leads elsewhere', async () => {
    const link = path.join(directory, 'cover.png')
    await symlink(first, link)
    let answer: (decision: ChatDecision) => void = () => {}
    const { uploads, upload, ask } = setup('codex', () => new Promise((resolve) => { answer = resolve }), 5)
    await expect(uploads.run('c', 't', 'e1', [link])).rejects.toMatchObject({ reason: 'browser-upload-awaiting-user' })
    expect(ask).toHaveBeenLastCalledWith('c', 'a.example', [first])
    answer('allow')
    await settled()
    await rm(link)
    await symlink(second, link)
    await expect(uploads.run('c', 't', 'e1', [link])).rejects.toMatchObject({ reason: 'browser-upload-awaiting-user' })
    expect(ask).toHaveBeenLastCalledWith('c', 'a.example', [second])
    expect(upload).not.toHaveBeenCalled()
  })

  it('takes a late yes on the next try, once', async () => {
    let answer: (decision: ChatDecision) => void = () => {}
    const { uploads, upload, ask } = setup('codex', () => new Promise((resolve) => { answer = resolve }), 5)
    await expect(uploads.run('c', 't', 'e1', [first])).rejects.toMatchObject({ reason: 'browser-upload-awaiting-user' })
    answer('allow')
    await settled()
    // The ref may have changed with the snapshot taken since.
    expect(await uploads.run('c', 't', 'e7', [first])).toBe(result)
    expect(ask).toHaveBeenCalledTimes(1)
    await expect(uploads.run('c', 't', 'e7', [first])).rejects.toMatchObject({ reason: 'browser-upload-awaiting-user' })
    expect(ask).toHaveBeenCalledTimes(2)
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it('keeps a yes for the conversation to that site and that conversation', async () => {
    const { uploads, uploadSite, ask } = setup('codex', async () => 'allowForSession')
    await uploads.run('c', 't', 'e1', [first])
    await uploads.run('c', 't', 'e1', [second])
    expect(ask).toHaveBeenCalledTimes(1)
    await uploads.run('other', 't', 'e1', [first])
    uploadSite.mockReturnValue('b.example')
    await uploads.run('c', 't', 'e1', [first])
    expect(ask).toHaveBeenCalledTimes(3)
  })

  it('uploads nothing on a no, or when there is no chat to ask in', async () => {
    for (const decide of [async (): Promise<ChatDecision> => 'deny', async () => { throw new Error('no chat') }]) {
      const { uploads, upload } = setup('codex', decide)
      await expect(uploads.run('c', 't', 'e1', [first])).rejects.toMatchObject({ reason: 'browser-upload-denied' })
      expect(upload).not.toHaveBeenCalled()
    }
  })

  it('asks nothing about a tab it may not use or a file that is not there', async () => {
    const { uploads, uploadSite, ask } = setup('codex', async () => 'allow')
    await expect(uploads.run('c', 't', 'e1', [path.join(directory, 'missing')])).rejects.toMatchObject({ reason: 'browser-upload-file' })
    await expect(uploads.run('c', 't', 'e1', [directory])).rejects.toMatchObject({ reason: 'browser-upload-file' })
    uploadSite.mockImplementation(() => { throw new Rejection('browser-tab-not-found') })
    await expect(uploads.run('c', 't', 'e1', [first])).rejects.toMatchObject({ reason: 'browser-tab-not-found' })
    expect(ask).not.toHaveBeenCalled()
  })
})
