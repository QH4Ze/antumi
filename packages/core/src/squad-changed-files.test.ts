import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { squadChangedFiles, squadOutOfScope } from './squad-changed-files'

describe('squadChangedFiles', () => {
  let root: string
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('lists a scope reached through a link to the checkout, as git names it by real path', async () => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), 'squad-files-')))
    const real = path.join(root, 'real')
    mkdirSync(path.join(real, 'api'), { recursive: true })
    execFileSync('git', ['init', '-q', real])
    writeFileSync(path.join(real, 'api', 'new.js'), 'x')
    writeFileSync(path.join(real, 'other.js'), 'y')
    const linked = path.join(root, 'linked')
    symlinkSync(real, linked)
    const task = { repos: [{ path: linked, worktreePath: linked, reference: false }] }
    const work = { scope: [path.join(linked, 'api')], conversationId: null }
    const listed = await squadChangedFiles(work, task, { chatPage: () => { throw new Error('not read') } })
    expect(listed.changedFiles).toEqual(['api/new.js'])
  })
})

describe('squadOutOfScope', () => {
  let root: string
  beforeEach(() => { root = realpathSync(mkdtempSync(path.join(tmpdir(), 'squad-scope-'))) })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const edit = (title: string, name = 'Write') => ({ id: title, stageId: 'stage', revision: 1, at: 0, kind: 'tool' as const, status: 'done' as const, name, title, input: '', output: '', diffs: [] })
  const chat = (...items: ReturnType<typeof edit>[]) => ({ chatPage: () => ({ items, before: null }) })
  const scoped = (dir: string) => ({ capability: 'develop' as const, scope: [path.join(dir, 'api')], conversationId: 'member-chat' })

  it('lists edits outside the directories, once each, and ignores reads and edits inside them', async () => {
    const task = { repos: [{ path: root, worktreePath: null, reference: false }] }
    const chats = chat(edit(path.join('api', 'new.ts')), edit(path.join('ui', 'other.ts')), edit(path.join(root, 'ui', 'other.ts'), 'Edit'), edit(path.join(root, 'docs', 'guide.md'), 'Edit'), edit(path.join('ui', 'read.ts'), 'Read'))
    expect(await squadOutOfScope(scoped(root), task, chats)).toEqual({ files: [path.join('ui', 'other.ts'), path.join('docs', 'guide.md')], truncated: false })
    expect(await squadOutOfScope({ ...scoped(root), scope: null }, task, chats)).toEqual({ files: [], truncated: false })
    expect(await squadOutOfScope({ ...scoped(root), capability: 'readOnly' }, task, chats)).toEqual({ files: [], truncated: false })
  })

  it('takes a file named by its real path for the one in a scope reached through a link', async () => {
    const real = path.join(root, 'real')
    mkdirSync(path.join(real, 'api'), { recursive: true })
    const linked = path.join(root, 'linked')
    symlinkSync(real, linked, 'junction')
    const task = { repos: [{ path: linked, worktreePath: linked, reference: false }] }
    const chats = chat(edit(path.join(real, 'api', 'new.ts')), edit(path.join(real, 'ui', 'other.ts')))
    expect((await squadOutOfScope(scoped(linked), task, chats)).files).toEqual([path.join('ui', 'other.ts')])
  })

  it('leaves out files of no project, and names one in the original checkout or a reference in full', async () => {
    const project = path.join(root, 'project')
    const worktree = path.join(root, 'worktree')
    const reference = path.join(root, 'reference')
    const task = { repos: [{ path: project, worktreePath: worktree, reference: false }, { path: reference, worktreePath: null, reference: true }] }
    const chats = chat(edit(path.join(root, 'scratch', 'plan.md')), edit(path.join(project, 'api', 'a.ts')), edit(path.join(reference, 'b.ts')))
    expect((await squadOutOfScope(scoped(worktree), task, chats)).files).toEqual([path.join(project, 'api', 'a.ts'), path.join(reference, 'b.ts')])
  })

  it('names only the first few, so the list does not crowd out the result', async () => {
    const task = { repos: [{ path: root, worktreePath: null, reference: false }] }
    const found = await squadOutOfScope(scoped(root), task, chat(...Array.from({ length: 30 }, (_, n) => edit(path.join('ui', `${n}.ts`)))))
    expect(found.files).toHaveLength(20)
    expect(found.truncated).toBe(true)
  })
})
