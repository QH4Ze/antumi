import { describe, expect, it } from 'vitest'
import { scheduledRunIn, withoutMessageNotes } from './agent-update'
import { workNoteMessage } from './handed-out-work'
import { EARLIER_QUIET_NOTE, LOOK_ONLY_NOTE, mayEndQuietly, QUIET_RUN_NOTE, QUIET_WAKE_NOTE, WAKE_NOTE, UNATTENDED_NOTE, UNATTENDED_WAITS_NOTE, parseScheduledRun, scheduledRunMessage } from './scheduled-run-note'

describe('scheduled run messages', () => {
  it('names the routine before the note and gives both back, with what the run asked', () => {
    const message = scheduledRunMessage(UNATTENDED_NOTE, '写今天的日报', '日报')
    expect(message.startsWith('（定时任务「日报」）')).toBe(true)
    expect(parseScheduledRun(message)).toEqual({ routine: '日报', note: UNATTENDED_NOTE, text: '写今天的日报' })
  })

  it('reads a run from before routines were named, a held one, and one told to only look', () => {
    expect(parseScheduledRun(`${UNATTENDED_NOTE}\n\n看一圈`)).toEqual({ routine: null, note: UNATTENDED_NOTE, text: '看一圈' })
    expect(parseScheduledRun(scheduledRunMessage(UNATTENDED_WAITS_NOTE + LOOK_ONLY_NOTE, '看一圈', '晨报')))
      .toEqual({ routine: '晨报', note: UNATTENDED_WAITS_NOTE + LOOK_ONLY_NOTE, text: '看一圈' })
    expect(parseScheduledRun(UNATTENDED_NOTE)).toEqual({ routine: null, note: UNATTENDED_NOTE, text: '' })
  })

  it('keeps a title with brackets of its own whole', () => {
    expect(parseScheduledRun(scheduledRunMessage(UNATTENDED_NOTE, 'go', '「周报」）草稿'))?.routine).toBe('「周报」）草稿')
  })

  it('ends with how to say there is nothing to say where it may, and gives back the words alone', () => {
    const message = scheduledRunMessage(UNATTENDED_NOTE + LOOK_ONLY_NOTE, '看一圈', '晨报', true)
    expect([mayEndQuietly(message), mayEndQuietly(scheduledRunMessage(UNATTENDED_NOTE, '看一圈'))]).toEqual([true, false])
    expect(message.endsWith(`看一圈\n\n${QUIET_RUN_NOTE}`)).toBe(true)
    expect(parseScheduledRun(message)).toEqual({ routine: '晨报', note: UNATTENDED_NOTE + LOOK_ONLY_NOTE + QUIET_RUN_NOTE, text: '看一圈' })
    // Pictures alone.
    expect(parseScheduledRun(scheduledRunMessage(UNATTENDED_NOTE, '', '晨报', true))?.text).toBe('')
  })

  it('ends a wake-up with words of its own', () => {
    const message = scheduledRunMessage(WAKE_NOTE, '看 CI', null, true)
    expect(message.endsWith(`看 CI\n\n${QUIET_WAKE_NOTE}`)).toBe(true)
    expect(mayEndQuietly(message)).toBe(true)
    expect(parseScheduledRun(message)).toEqual({ routine: null, note: WAKE_NOTE + QUIET_WAKE_NOTE, text: '看 CI', wake: true })
  })

  it('still reads the ones that ended as both once did', () => {
    const [run, wake] = [`（定时任务「晨报」）${UNATTENDED_NOTE}\n\n看一圈\n\n${EARLIER_QUIET_NOTE}`, `${WAKE_NOTE}\n\n看 CI\n\n${EARLIER_QUIET_NOTE}`]
    expect([mayEndQuietly(run), mayEndQuietly(wake)]).toEqual([true, true])
    expect(parseScheduledRun(run)).toEqual({ routine: '晨报', note: UNATTENDED_NOTE + EARLIER_QUIET_NOTE, text: '看一圈' })
    expect(parseScheduledRun(wake)).toEqual({ routine: null, note: WAKE_NOTE + EARLIER_QUIET_NOTE, text: '看 CI', wake: true })
  })

  it('leaves alone a message that only starts like one', () => {
    expect(parseScheduledRun(`${UNATTENDED_NOTE}然后呢`)).toBeNull()
    expect(parseScheduledRun('（定时任务「日报」）写今天的日报')).toBeNull()
    expect(parseScheduledRun('写今天的日报')).toBeNull()
  })

  it('is found past the notes core puts before a message, and comes off with them', () => {
    const message = workNoteMessage('- 任务 abc 待验收', scheduledRunMessage(UNATTENDED_NOTE, '看一圈', '晨报'))
    expect(scheduledRunIn(message)?.routine).toBe('晨报')
    expect(withoutMessageNotes(message)).toBe('看一圈')
  })
})
