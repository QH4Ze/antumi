import { z } from 'zod'

export const StarPromptState = z.object({
  // Answered, found starred or left unanswered for a week: never asked again, nor looked into.
  done: z.boolean(),
  // The day it first showed; empty until then.
  since: z.string(),
  // Nothing is shown or looked into before this day.
  askOn: z.string()
}).catch({ done: false, since: '', askOn: '' })
export type StarPromptState = z.infer<typeof StarPromptState>
