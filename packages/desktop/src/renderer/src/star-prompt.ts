import type { ProjectStarIdentity, RpcClient } from '@antumi/protocol'
import { addDays, dayKey, daysBetween } from './day-key'
import { setPreference, usePreferences } from './preferences'

const MIN_ACTIVE_DAYS = 5
const MIN_TURNS = 30
const SHOWN_DAYS = 7
// Looking a star up runs gh and asks GitHub, so a new conversation page does not do it every time.
const ANSWER_MS = 60 * 60_000

const answers = new WeakMap<RpcClient, { at: number; identity: Promise<StarAsk | null> }>()

export function finishStarPrompt(): void {
  const state = usePreferences.getState().starPrompt
  if (!state.done) setPreference('starPrompt', { ...state, done: true })
}

export function postponeStarPrompt(today = dayKey(new Date())): void {
  setPreference('starPrompt', { ...usePreferences.getState().starPrompt, askOn: addDays(today, 1) })
}

// Who to ask: the account that can star at a click, or 'web' with no account to look up, where the
// star is given on GitHub's page (and may have been already). Null for not asking now.
export type StarAsk = ProjectStarIdentity | 'web'

export function askForStar(rpc: RpcClient, now = Date.now()): Promise<StarAsk | null> {
  const { done, since, askOn } = usePreferences.getState().starPrompt
  const today = dayKey(new Date(now))
  if (done || askOn > today) return Promise.resolve(null)
  if (since !== '' && daysBetween(since, today) >= SHOWN_DAYS) {
    finishStarPrompt()
    return Promise.resolve(null)
  }
  const known = answers.get(rpc)
  if (known && now - known.at < ANSWER_MS) return known.identity
  const identity = lookUp(rpc, today).catch(() => {
    answers.delete(rpc)
    return null
  })
  answers.set(rpc, { at: now, identity })
  return identity
}

async function lookUp(rpc: RpcClient, today: string): Promise<StarAsk | null> {
  if (usePreferences.getState().starPrompt.since === '') {
    const use = await rpc.call('milestones.get', {})
    if (use.activeDays < MIN_ACTIVE_DAYS || use.turns < MIN_TURNS) {
      postponeStarPrompt(today)
      return null
    }
  }
  const status = await rpc.call('support.starStatus', {})
  if (status.state === 'unavailable' && !status.noAccount) return null
  if (status.state === 'ready' && status.starred) {
    finishStarPrompt()
    return null
  }
  const state = usePreferences.getState().starPrompt
  if (state.since === '') setPreference('starPrompt', { ...state, since: today })
  return status.state === 'ready' ? status.identity : 'web'
}
