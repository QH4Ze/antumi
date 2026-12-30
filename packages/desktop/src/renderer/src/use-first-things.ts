import { useMemo } from 'react'
import { useCore } from './core-store'
import { FIRST_THINGS, latestProject, thingsLeft, type FirstThing } from './first-things'
import { usePreferences } from './preferences'
import { availableProjects, useRecentProjectChoices } from './project-choices'

const FEATURE: Partial<Record<FirstThing, string>> = { review: 'direct-agent-calls', discuss: 'discussions' }

// What is left to try on this host, and whether the user has yet to have a conversation here: until
// then the cards stand wherever a start is made, after that only on an overview with nothing on it.
export function useFirstThings(): { things: readonly FirstThing[]; newcomer: boolean } {
  const hidden = usePreferences((state) => state.firstThingsHidden)
  const features = useCore((state) => state.connection === 'connected' ? state.rpc?.features : undefined)
  const tasks = useCore((state) => state.tasks)
  const conversations = useCore((state) => state.conversations)
  const discussions = useCore((state) => state.discussions)
  return useMemo(() => {
    if (hidden || !features) return { things: [], newcomer: false }
    const left = thingsLeft({ tasks, conversations, discussions })
    const things = FIRST_THINGS.filter((thing) => {
      const feature = FEATURE[thing]
      return left.includes(thing) && (!feature || features.includes(feature))
    })
    return { things, newcomer: left.includes('understand') }
  }, [hidden, features, tasks, conversations, discussions])
}

// The project they are about until the user picks one: the last worked in, or else one brought over.
export function useLikelyProject(): string | null {
  const latest = useCore((state) => latestProject(state.conversations))
  return availableProjects(useRecentProjectChoices(false), [])[0]?.path ?? latest
}
