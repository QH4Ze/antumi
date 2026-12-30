import { useState } from 'react'

// Words about "this project" with none picked. asked: counts the tries to send them so, each of which
// opens the picker in place of sending.
export type ProjectWanted = { asked: number }

export function useProjectWanted(missing: boolean): { wanted: ProjectWanted | undefined; ask: () => boolean } {
  const [asked, setAsked] = useState(0)
  return {
    wanted: missing ? { asked } : undefined,
    ask: () => {
      if (missing) setAsked((count) => count + 1)
      return missing
    }
  }
}
