import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConversationPreviews } from './conversation-previews'
import { readCodexVisualization } from './agents/codex/codex-visualizations'

describe('conversation previews', () => {
  let root: string
  let artifacts: string
  let previews: ConversationPreviews
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'antumi-preview-'))
    artifacts = path.join(root, 'first.previews')
    await mkdir(artifacts)
    previews = new ConversationPreviews((id) => [{ path: path.join(root, `${id}.previews`), anchor: root }])
  })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  it('shares the artifact directory across preview types and checks each page resource', async () => {
    const page = path.join(artifacts, 'report.html')
    const stylesheet = path.join(artifacts, 'report.css')
    const external = path.join(root, 'other.css')
    await Promise.all([writeFile(page, '<main>Report</main>'), writeFile(stylesheet, 'main {}'), writeFile(external, 'body {}')])
    await expect(previews.check('first', page)).resolves.toEqual({ external: false })
    expect((await previews.read('first', page, stylesheet))?.toString()).toBe('main {}')
    await expect(previews.read('first', page, external)).rejects.toMatchObject({ reason: 'visualization-outside-workspace' })
    await expect(previews.check('second', page)).rejects.toMatchObject({ reason: 'visualization-outside-workspace' })
    expect((await readCodexVisualization({ roots: [], threadId: null, startedAt: 0 }, page, [{ path: artifacts, anchor: root }]))?.contents).toBe('<main>Report</main>')
  })

  it('grants exactly the selected file to one conversation across preview types', async () => {
    const page = path.join(root, 'shared.html')
    const sibling = path.join(root, 'other.html')
    await Promise.all([writeFile(page, '<main>Shared</main>'), writeFile(sibling, '<main>Other</main>')])
    await expect(previews.check('first', page)).rejects.toMatchObject({ reason: 'visualization-outside-workspace' })
    await previews.grant('first', page)
    await expect(previews.check('first', page)).resolves.toEqual({ external: true })
    expect((await previews.read('first', page, page))?.toString()).toBe('<main>Shared</main>')
    expect((await readCodexVisualization({ roots: [], threadId: null, startedAt: 0 }, page, [], previews.granted('first', page)))?.contents).toBe('<main>Shared</main>')
    await expect(previews.read('first', page, sibling)).rejects.toMatchObject({ reason: 'visualization-outside-workspace' })
    await expect(previews.check('second', page)).rejects.toMatchObject({ reason: 'visualization-outside-workspace' })
  })

  it('reads a written document only from the conversation\'s folders, a relative one from the first', async () => {
    const doc = path.join(artifacts, 'plan.md')
    const outside = path.join(root, 'plan.md')
    await Promise.all([writeFile(doc, '# in'), writeFile(outside, '# out'), writeFile(path.join(artifacts, 'key.txt'), 'x')])
    await symlink(outside, path.join(artifacts, 'link.md'))
    expect((await previews.readDocument('first', doc, 100))?.toString()).toBe('# in')
    expect((await previews.readDocument('first', 'plan.md', 100))?.toString()).toBe('# in')
    expect(await previews.readDocument('first', 'gone.md', 100)).toBeNull()
    for (const file of [outside, '../plan.md']) await expect(previews.readDocument('first', file, 100)).rejects.toMatchObject({ reason: 'visualization-outside-workspace' })
    for (const file of ['key.txt', 'link.md']) await expect(previews.readDocument('first', file, 100)).rejects.toMatchObject({ reason: 'visualization-path-invalid' })
    await expect(previews.readDocument('first', doc, 2)).rejects.toMatchObject({ reason: 'visualization-too-large' })
  })

  it('refuses resources below a linked directory', async () => {
    const elsewhere = path.join(root, 'external')
    const page = path.join(artifacts, 'report.html')
    const link = path.join(artifacts, 'linked')
    await mkdir(elsewhere)
    await Promise.all([writeFile(page, '<main>Report</main>'), writeFile(path.join(elsewhere, 'report.css'), 'main {}')])
    await symlink(elsewhere, link, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(previews.read('first', page, path.join(link, 'report.css'))).rejects.toMatchObject({ reason: 'visualization-path-invalid' })
  })
})
