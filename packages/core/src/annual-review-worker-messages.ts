import { z } from 'zod'
import { AnnualReview, AnnualReviewParams, ModelPrice } from '@antumi/protocol'

const Asked = z.object({ database: z.string(), params: AnnualReviewParams })
export const AnnualRequest = z.discriminatedUnion('kind', [
  Asked.extend({
    kind: z.literal('review'), routed: z.set(z.string()), prices: z.array(ModelPrice),
    lookup: z.object({ sessionsDir: z.string().nullable(), sessions: z.map(z.string(), z.string()), known: z.array(z.string()) }),
    folders: z.map(z.string(), z.string())
  }),
  Asked.extend({ kind: z.literal('words'), prompts: z.array(z.string()) })
])
export type AnnualRequest = z.input<typeof AnnualRequest>
export const AnnualAnswer = z.object({ review: AnnualReview, folders: z.map(z.string(), z.string()) })
export type AnnualAnswer = z.infer<typeof AnnualAnswer>
