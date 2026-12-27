import { create } from 'zustand'
import type { ReadAloudResult, ReadAloudVoice } from '../../../shared/read-aloud'
import { t } from '../i18n'
import { usePreferences } from '../preferences'
import { showError } from '../window-store'
import { speakPiece, stopSpeaking } from './read-aloud-bridge'
import { voiceOf } from './read-aloud-preferences'
import { localModelOf, useReadAloudReadiness } from './read-aloud-readiness'
import { speechPieces, spokenText } from './spoken-text'

// `key` names the passage: a reply by its own key, so its button shows how the reading goes.
export type Reading = { key: string; conversationId: string | null; phase: 'loading' | 'playing' | 'paused' }

export const useReading = create<{ reading: Reading | null }>()(() => ({ reading: null }))

type Session = { audio: HTMLAudioElement; paused: boolean; waiting: boolean; ended: boolean; finish: () => void }
let session: Session | null = null

// The last passage's sound, so hearing it again neither waits nor costs.
let kept: { voice: string; pieces: Map<string, Blob> } = { voice: '', pieces: new Map() }

const patch = (next: Partial<Reading>) => useReading.setState(({ reading }) => ({ reading: reading && { ...reading, ...next } }))

// One passage at a time: a new one takes the last one's place.
export async function readAloud(passage: { key: string; conversationId: string | null; markdown: string }): Promise<void> {
  stopReading()
  const prefs = usePreferences.getState().readAloud
  const voice = voiceOf(prefs, localModelOf(prefs, useReadAloudReadiness.getState()))
  const pieces = speechPieces(spokenText(passage.markdown), voice.engine !== 'kokoro')
  if (pieces.length === 0) return
  const own: Session = { audio: new Audio(), paused: false, waiting: true, ended: false, finish: () => {} }
  own.audio.preservesPitch = true
  session = own
  useReading.setState({ reading: { key: passage.key, conversationId: passage.conversationId, phase: 'loading' } })
  const voiceKey = JSON.stringify(voice)
  if (kept.voice !== voiceKey || !kept.pieces.has(pieces[0] ?? '')) kept = { voice: voiceKey, pieces: new Map() }

  // The next piece is made while this one plays, never two at once: a local voice takes much of the computer.
  let ahead = sound(pieces[0] ?? '', voice)
  for (let index = 0; index < pieces.length; index += 1) {
    own.waiting = true
    if (!own.paused) patch({ phase: 'loading' })
    const made = await ahead
    if (own.ended) return
    if (!(made instanceof Blob)) {
      stopReading()
      // Stopped from another window: nothing went wrong.
      if (made.code !== 'canceled') showError(readAloudError(made))
      return
    }
    const next = pieces[index + 1]
    if (next !== undefined) ahead = sound(next, voice)
    own.waiting = false
    const played = await play(own, made)
    if (own.ended) return
    if (!played) {
      stopReading()
      showError(t('ReadAloud.errPlayback'))
      return
    }
  }
  stopReading()
}

async function sound(text: string, voice: ReadAloudVoice): Promise<Blob | Extract<ReadAloudResult, { ok: false }>> {
  const { pieces } = kept
  const had = pieces.get(text)
  if (had) return had
  const made = await speakPiece({ text, voice })
  if (!made.ok) return made
  const blob = new Blob([new Uint8Array(made.audio)], { type: made.type })
  pieces.set(text, blob)
  return blob
}

function play(own: Session, blob: Blob): Promise<boolean> {
  const url = URL.createObjectURL(blob)
  return new Promise<boolean>((resolve) => {
    own.finish = () => resolve(true)
    own.audio.onended = () => resolve(true)
    own.audio.onerror = () => resolve(false)
    own.audio.src = url
    own.audio.playbackRate = usePreferences.getState().readAloud.speed
    if (own.paused) return
    patch({ phase: 'playing' })
    // Refused only by a pause or a stop that came first; sound that cannot be read comes as an error.
    own.audio.play().catch(() => {})
  }).finally(() => URL.revokeObjectURL(url))
}

export function pauseReading(): void {
  if (!session || session.paused) return
  session.paused = true
  session.audio.pause()
  patch({ phase: 'paused' })
}

export function resumeReading(): void {
  if (!session?.paused) return
  session.paused = false
  patch({ phase: session.waiting ? 'loading' : 'playing' })
  if (!session.waiting) session.audio.play().catch(() => {})
}

// `conversationId`: only a reading of that conversation's.
export function stopReading(conversationId?: string): void {
  const own = session
  if (!own || (conversationId !== undefined && useReading.getState().reading?.conversationId !== conversationId)) return
  session = null
  own.ended = true
  own.audio.pause()
  own.finish()
  own.audio.onerror = null
  own.audio.removeAttribute('src')
  useReading.setState({ reading: null })
  stopSpeaking()
}

usePreferences.subscribe(({ readAloud: { speed } }) => { if (session) session.audio.playbackRate = speed })

export function readAloudError({ code, message }: Extract<ReadAloudResult, { ok: false }>): string {
  switch (code) {
    case 'not-installed': return t('ReadAloud.errNotInstalled')
    case 'api-key-missing': return t('ReadAloud.errKeyMissing')
    case 'auth-failed': return t('ReadAloud.errAuth')
    case 'quota-exhausted': return t('ReadAloud.errQuota')
    case 'rate-limited': return t('ReadAloud.errRateLimited')
    case 'timeout': return t('ReadAloud.errTimeout')
    default: return t('ReadAloud.errOther', { detail: message })
  }
}
