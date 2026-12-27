import { type RoutineRunNote } from '@antumi/protocol'
import { openConversationTarget, useCore } from '../core-store'
import { t } from '../i18n'
import { reasonText } from '../labels'
import { scheduleTime } from '../schedules'
import { ClockIcon } from './icons'

const OUTCOME = {
  completed: 'RoutineRunNotice.completed', failed: 'RoutineRunNotice.failed', interrupted: 'RoutineRunNotice.interrupted', 'not-started': 'RoutineRunNotice.notStarted'
} as const

// How a routine's run came out, in the home conversation of the agent it ran as: which one, how its
// result begins, and the way to the run. For the user to read; the agent is told with its next message.
export function RoutineRunNotice({ run }: { run: RoutineRunNote }) {
  const { conversationId } = run
  const there = useCore((s) => conversationId !== null && s.conversations[conversationId] !== undefined)
  const error = run.outcome !== 'completed' && run.error ? reasonText(run.error, run.error) : null
  return (
    <div className="chat-routine-run" role="group" aria-label={t('routines.routine', { value1: run.title })}>
      <div className="chat-routine-run-head">
        <ClockIcon />
        <span className="chat-routine-run-title">{run.title}</span>
        <span className="chat-routine-run-state" data-outcome={run.outcome}>{t(OUTCOME[run.outcome], { at: scheduleTime(run.at, Date.now()) })}</span>
        {there && conversationId && <button type="button" className="link-button" onClick={() => openConversationTarget(conversationId)}>{t('RoutineRunNotice.open')}</button>}
      </div>
      {error && <p className="chat-routine-run-error">{error}</p>}
      {run.result && <p className="chat-routine-run-result">{run.result}</p>}
    </div>
  )
}
