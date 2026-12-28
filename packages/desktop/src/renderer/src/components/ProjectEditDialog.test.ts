import { readFileSync } from 'node:fs'
import { generate, parse, walk } from 'css-tree'
import { describe, expect, it } from 'vitest'
import { MAX_TASK_REPOS } from '@antumi/protocol'
import { appendSourceFolder, folderListChanged } from './ProjectEditDialog'

describe('appendSourceFolder', () => {
  it('adds a folder once, up to the repo limit', () => {
    expect(appendSourceFolder(['/code/app'], '/code/app/')).toEqual(['/code/app'])
    expect(appendSourceFolder(['/code/app'], '/code/./app')).toEqual(['/code/app'])
    expect(appendSourceFolder(['/code/app'], '/code/other/../app/')).toEqual(['/code/app'])
    expect(appendSourceFolder(['C:\\Code\\App'], 'c:/code/./app\\')).toEqual(['C:\\Code\\App'])
    expect(appendSourceFolder(['/code/app'], '  /code/web  ')).toEqual(['/code/app', '/code/web'])
    expect(appendSourceFolder(['/code/app'], '   ')).toEqual(['/code/app'])

    const full = Array.from({ length: MAX_TASK_REPOS }, (_, index) => `/code/p${index}`)
    expect(appendSourceFolder(full, '/code/overflow')).toEqual(full)
  })

  it('detects whether additional folders actually changed before writing', () => {
    expect(folderListChanged(['/code/web'], ['/code/web'])).toBe(false)
    expect(folderListChanged(['/code/web'], ['/code/web', '/code/api'])).toBe(true)
    expect(folderListChanged(['/code/web', '/code/api'], ['/code/api', '/code/web'])).toBe(true)
  })
})

describe('ProjectEditDialog styles', () => {
  it('bounds dialog height to the viewport and keeps the footer reachable', () => {
    const ast = parse(readFileSync(new URL('../styles.css', import.meta.url), 'utf8'))
    const rulesFor = (selector: string): Record<string, string> => {
      const declarations: Record<string, string> = {}
      walk(ast, {
        visit: 'Rule',
        enter(node) {
          const selectors = generate(node.prelude).split(',').map((each) => each.trim())
          if (!selectors.includes(selector)) return
          walk(node.block, {
            visit: 'Declaration',
            enter(decl) { declarations[decl.property] = generate(decl.value).trim() }
          })
        }
      })
      return declarations
    }

    expect(rulesFor('.project-edit-dialog .modal-body')).toMatchObject({
      'max-height': 'calc(100dvh - 32px)',
      'box-sizing': 'border-box',
      'overflow-y': 'auto'
    })
    expect(rulesFor('.project-edit-section')).toMatchObject({ 'min-height': '0' })
    expect(rulesFor('.project-edit-folders')).toMatchObject({ 'overflow-y': 'auto' })
    expect(rulesFor('.project-edit-dialog .modal-footer')).toMatchObject({ 'flex-shrink': '0' })
  })
})
