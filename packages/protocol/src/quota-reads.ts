import { z } from 'zod'

// How often core asks a service for an agent's quota by itself. auto: every 15 minutes, and when its
// numbers likely moved; manual: only when the user refreshes, or spends a reset.
export const QuotaReads = z.enum(['auto', 'hourly', 'manual'])
export type QuotaReads = z.infer<typeof QuotaReads>
