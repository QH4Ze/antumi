import { describe, expect, it } from 'vitest'
import { MAX_TASK_REPOS } from '@antumi/protocol'
import { appendSourceFolder } from './ProjectEditDialog'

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
})
