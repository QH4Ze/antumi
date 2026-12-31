import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ChatItem, MAX_ATTACHMENT_BYTES } from '@antumi/protocol'
import { antigravity } from './agents/antigravity/antigravity-adapter'
import { AttachmentStore } from './attachment-store'
import { gifBytes, jpegBytes, pngBytes, webpBytes } from './image-fixtures'
import { mobileReplyImage } from './mobile-reply-image'

const reply = (text: string, streaming = false) => ChatItem.parse({
  kind: 'assistant', at: 1, revision: 1, id: 'a', stageId: 's', text, streaming
})

describe('local images in a phone reply', () => {
  let home: string
  let cwd: string
  let store: AttachmentStore
  beforeEach(async () => {
    home = await mkdtemp(path.join(tmpdir(), 'antumi-image-'))
    cwd = path.join(home, 'project')
    await mkdir(cwd)
    await mkdir(path.join(home, 'held'))
    store = new AttachmentStore(path.join(home, 'held'))
  })
  afterEach(async () => { await rm(home, { recursive: true, force: true }) })

  it.each([
    ['screen.PNG', pngBytes(7, 5)], ['a.jpg', jpegBytes(7, 5)], ['b.jpeg', jpegBytes(7, 5)],
    ['c.gif', gifBytes(7, 5)], ['d.webp', webpBytes(7, 5)]
  ] as const)('holds %s by content without persisting a copy', async (file, bytes) => {
    await writeFile(path.join(cwd, file), bytes)
    const item = reply('- [shot](' + file + ')\n- ![shot](./' + file + ')')
    for (const href of [file, './' + file]) {
      const info = await mobileReplyImage(href, item, [{ path: cwd }], store)
      expect(info).toMatchObject({ width: 7, height: 5 })
      expect([...await store.read(info.id, 0, info.size)]).toEqual([...bytes])
    }
    expect(await readdir(path.join(home, 'held'))).toEqual([])
  })

  it.each(['agy-cli', 'managed-acp'])('limits %s scratch pictures to the originating session', async (backend) => {
    const context = { backend, accountHome: home, conversationId: 'chat', sessionsRoot: home }
    const root = antigravity.replyImageRoot?.({ ...context, providerSessionId: 'one' })
    const other = antigravity.replyImageRoot?.({ ...context, providerSessionId: 'two' })
    if (!root || !other) throw new Error('missing scratch root')
    expect(antigravity.replyImageRoot?.({ ...context, providerSessionId: '../two' })).toBeNull()
    await mkdir(root.path, { recursive: true })
    const file = path.join(root.path, '结果 1.png')
    await writeFile(file, pngBytes(1920, 922))
    const href = pathToFileURL(file).href
    const item = reply('- [screenshot][shot]\n\n[shot]: ' + href)
    await expect(mobileReplyImage(href, item, [{ path: cwd }, root], store)).resolves.toMatchObject({ width: 1920, height: 922 })
    await expect(mobileReplyImage(href, item, [{ path: cwd }, other], store)).rejects.toMatchObject({ reason: 'visualization-outside-workspace' })
  })

  it('requires an actual link in the finished reply', async () => {
    const href = 'secret.png'
    await writeFile(path.join(cwd, href), pngBytes(7, 5))
    const link = '[x](secret.png)'
    for (const item of [null, reply(link, true), reply(href), reply('`' + link + '`'), reply('    ' + link), reply('[x](other.png)')]) {
      await expect(mobileReplyImage(href, item, [{ path: cwd }], store)).rejects.toMatchObject({ reason: 'preview-not-shown' })
    }
  })

  it('checks the file and its contents even for links the reply included', async () => {
    await writeFile(path.join(home, 'outside.png'), pngBytes(7, 5))
    await writeFile(path.join(cwd, 'fake.png'), 'plain text')
    await writeFile(path.join(cwd, 'huge.png'), Buffer.alloc(MAX_ATTACHMENT_BYTES + 1))
    await symlink(home, path.join(cwd, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
    for (const [href, reason] of [
      ['../outside.png', 'visualization-outside-workspace'], ['link/outside.png', 'visualization-path-invalid'],
      ['fake.png', 'attachment-not-image'], ['huge.png', 'visualization-too-large'], ['gone.png', 'visualization-unreadable']
    ] as const) {
      await expect(mobileReplyImage(href, reply('![](' + href + ')'), [{ path: cwd }], store)).rejects.toMatchObject({ reason })
    }
  })
})
