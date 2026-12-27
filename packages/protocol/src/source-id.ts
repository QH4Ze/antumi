import { z } from 'zod'

// Provider and instance ids end up in file keys and task records, so they stay plain. Apart from
// source.ts, whose imports lead back to plugin views.
export const SOURCE_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/
export const SourceId = z.string().regex(SOURCE_ID_PATTERN)
