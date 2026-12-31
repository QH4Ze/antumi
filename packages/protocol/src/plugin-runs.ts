import { z } from 'zod'

// One call of a plugin's backend, as core remembers it (plugins.runs, feature plugin-runs): in
// memory only, since core started. The secrets the plugin held during it are masked throughout.
export const PluginRun = z.object({
  // The plugin protocol's method: 'page', 'event', 'list'… A newer core may name one unknown here.
  kind: z.string().max(64),
  // Which one of that kind: a page's method, a command's or view's id, the events, a source.
  name: z.string().max(200).optional(),
  at: z.number(),
  // How long it waited for its turn (PluginProcessSlots), when long enough to notice; durationMs
  // is the time after that.
  waitedMs: z.number().optional(),
  durationMs: z.number(),
  outcome: z.enum(['ok', 'failed', 'cancelled', 'timeout']).catch('failed'),
  error: z.string().optional(),
  // What it wrote to stderr, line by line.
  output: z.array(z.string()).optional()
})
export type PluginRun = z.infer<typeof PluginRun>

// totals count every run since core started, runs holds the latest, newest first. A timeout counts
// as a failure, a cancelled call does not.
// running: the process it keeps (feature plugin-background), while it runs: since when, its latest
// output and the memory it holds, where the system says. Its time is in no total.
export const PluginRunLog = z.object({ running: z.object({ at: z.number(), output: z.array(z.string()), memoryBytes: z.number().optional() }).optional(), totals: z.object({ runs: z.number(), failures: z.number(), durationMs: z.number() }), runs: z.array(PluginRun) })
export type PluginRunLog = z.infer<typeof PluginRunLog>
