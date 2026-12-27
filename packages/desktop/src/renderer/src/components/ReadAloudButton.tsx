import { t } from '../i18n'
import { usePreferences } from '../preferences'
import { useCanReadAloud } from '../read-aloud/read-aloud-readiness'
import { pauseReading, readAloud, resumeReading, stopReading, useReading } from '../read-aloud/read-aloud-player'
import { PauseIcon, PlayIcon, SpeakerIcon, StopIcon } from './icons'
import { Spinner } from './Spinner'

// Reads a reply aloud, then pauses and goes on; while it does, stopping has a button of its own.
export function ReadAloudButton({ conversationId, passage, text }: { conversationId: string; passage: string; text: string }) {
  const prefs = usePreferences((state) => state.readAloud)
  const can = useCanReadAloud(prefs)
  const phase = useReading(({ reading }) => reading?.key === passage && reading.conversationId === conversationId ? reading.phase : null)
  if (!phase && (!can || !text.trim())) return null
  const label = phase === null ? t('ReadAloud.read') : phase === 'paused' ? t('ReadAloud.resume') : phase === 'loading' ? t('ReadAloud.loading') : t('ReadAloud.pause')
  const press = () => {
    if (phase === null) void readAloud({ key: passage, conversationId, markdown: text })
    else if (phase === 'paused') resumeReading()
    else pauseReading()
  }
  return (
    <>
      <button type="button" className="copy-button" aria-label={label} data-tooltip={label} data-reading={phase ?? undefined} onClick={press}>
        {phase === null ? <SpeakerIcon /> : phase === 'paused' ? <PlayIcon /> : phase === 'loading' ? <Spinner /> : <PauseIcon />}
      </button>
      {phase && (
        <button type="button" className="copy-button" aria-label={t('ReadAloud.stop')} data-tooltip={t('ReadAloud.stop')} onClick={() => stopReading()}>
          <StopIcon />
        </button>
      )}
    </>
  )
}
