import { z } from 'zod'

// How long this home has been used and what came of it, for the letters the desktop hands over on
// the 7th, 30th and 100th day. Read from this home's own records; nothing in it leaves the computer
// core runs on but to a client that asks.
export const Milestones = z.object({
  // When Antumi was first used here. Homes from before core kept it have a reckoned one, which errs late.
  startedAt: z.number(),
  // Days on which an agent finished a turn, in core's time zone.
  activeDays: z.number().int().nonnegative(),
  turns: z.number().int().nonnegative(),
  tasksDone: z.number().int().nonnegative(),
  // The turn that ended deepest into a night (midnight to five), whoever started it; null for none.
  // Work runs on by itself, so this never says the user was up.
  latestNightTurnAt: z.number().nullable()
})
export type Milestones = z.infer<typeof Milestones>
