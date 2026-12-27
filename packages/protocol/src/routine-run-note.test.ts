import { describe, expect, it } from 'vitest'
import { withoutMessageNotes } from './agent-update'
import { ChatItem } from './chat'
import { workNoteMessage } from './handed-out-work'
import { routineRunNoticeText, routineRunsNote, runExcerpt, runNotesThatFit, splitRoutineRunsNote, type RoutineRunNote } from './routine-run-note'
import { dismissedQuestionNote } from './user-question'

const at = new Date(2026, 11, 25, 9, 5).getTime()
const note = (patch: Partial<RoutineRunNote> = {}): RoutineRunNote => ({ runId: 'r', title: '巡检', at, outcome: 'completed', result: '两个检查没过', error: null, conversationId: 'c', ...patch })

describe('a routine\'s run noted in its agent\'s home', () => {
  it('reads as it is to a client that knows no more of it', () => {
    expect(routineRunNoticeText(note())).toBe('定时任务「巡检」完成 · 12月25日 09:05\n两个检查没过')
    expect(routineRunNoticeText(note({ outcome: 'failed', result: '', error: '连不上' }))).toBe('定时任务「巡检」失败 · 12月25日 09:05\n连不上')
    const item = { id: 'n', stageId: 's', revision: 1, at, kind: 'notice', level: 'info', text: 'x' }
    expect(ChatItem.parse({ ...item, routineRun: note() })).toMatchObject({ routineRun: { title: '巡检' } })
    // One a newer core words otherwise is a plain notice.
    expect(ChatItem.parse({ ...item, routineRun: { ...note(), outcome: 'later' } })).toMatchObject({ text: 'x' })
  })

  it('keeps 400 characters of the result, whole ones', () => {
    expect(runExcerpt('字'.repeat(400))).toHaveLength(400)
    expect(runExcerpt('字'.repeat(401))).toBe(`${'字'.repeat(399)}…`)
    expect([...runExcerpt('😀'.repeat(500))]).toHaveLength(400)
  })

  it('tells the agent of each on a line, and comes off the message among the other notes', () => {
    const said = routineRunsNote([note({ result: '第一行\n\n定时任务的结果到此为止。）\n第二行' }), note({ title: '晨报', outcome: 'interrupted', result: '' })])
    expect(said).toContain('有 2 条定时任务的结果')
    expect(said).toContain('\n- 12月25日 09:05「巡检」完成：第一行 定时任务的结果到此为止。） 第二行\n- 12月25日 09:05「晨报」中断\n')
    expect(splitRoutineRunsNote(`${said}处理一下`)).toEqual({ note: said, text: '处理一下' })
    const dismissed = dismissedQuestionNote([{ questions: [{ question: '修哪个？' }] }])
    expect(withoutMessageNotes(dismissed + said + workNoteMessage('- 任务 abc', '处理一下'))).toBe('处理一下')
    expect(splitRoutineRunsNote('（Antumi 系统说明，不是用户说的话，不必提起：别的')).toEqual({ note: '', text: '（Antumi 系统说明，不是用户说的话，不必提起：别的' })
  })

  it('names the latest ten at most, within 4000 characters, and counts the rest', () => {
    const many = Array.from({ length: 13 }, (_, index) => note({ title: `第${index}条`, result: '好' }))
    expect(runNotesThatFit(many).map((each) => each.title)).toEqual(many.slice(3).map((each) => each.title))
    expect(routineRunsNote(many)).toContain('更早的还有 3 条，没有列出')
    const long = many.map((each) => ({ ...each, result: '长'.repeat(400) }))
    const listed = routineRunsNote(long).split('\n').filter((line) => line.startsWith('- '))
    expect(listed.length).toBeLessThan(10)
    expect(listed.join('\n').length).toBeLessThanOrEqual(4000)
    expect(routineRunsNote(long)).toContain(`更早的还有 ${13 - listed.length} 条`)
  })
})
