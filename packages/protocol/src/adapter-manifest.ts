import { z } from 'zod'

// What a user's own agent is connected with (docs/ADAPTERS.md): a manifest saying how it starts,
// and an optional bridge that turns a private protocol into ACP on stdio. A manifest of another
// version is refused rather than half-read; a field this version does not know is ignored.
export const ADAPTER_PROTOCOL = 'antumi-adapter/1'

export const AdapterId = z.string().min(2).max(40).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'kebab-case, 2-40 characters')

// The modes a manifest may map to its agent's own. Not bypass: Antumi cannot tell what an outside
// agent does with nothing asked, so whoever wants that says it in the agent's command.
export const AdapterMode = z.enum(['ask', 'acceptEdits', 'plan', 'auto', 'readOnly'])

export const AdapterCommand = z.object({
  argv: z.array(z.string().min(1).max(4096)).min(1).max(32),
  env: z.record(z.string(), z.string()).default({}),
  unsetEnv: z.array(z.string().min(1)).default([])
})

const Label = z.string().min(1).max(80)
const Help = z.object({ install: z.string().min(1).max(2000).optional(), signIn: z.string().min(1).max(2000).optional() })

// It says nothing of what the agent may do: whatever a manifest claimed, Antumi could not hold it
// to, so every connector is taken as the most careful kind (agents/connector.ts).
export const AdapterManifest = z.object({
  protocol: z.literal(ADAPTER_PROTOCOL),
  // Unique among the connectors, and what a conversation records as its backend.
  id: AdapterId,
  label: Label,
  command: AdapterCommand,
  // The ids its ACP sessions list for Antumi's modes. A mode left out is not offered.
  modeValues: z.partialRecord(AdapterMode, z.string().min(1).max(200)).default({}),
  environment: Help.default({}),
  // A png or svg beside the manifest.
  icon: z.string().regex(/^[A-Za-z0-9._-]+\.(?:png|svg)$/i).optional(),
  // Any of these on the PATH means the agent is installed; left out, the command itself does.
  detect: z.object({ commands: z.array(z.string().min(1).max(120)).min(1).max(8) }).optional(),
  translations: z.object({ en: z.object({ label: Label.optional(), environment: Help.optional() }).optional() }).optional()
})
export type AdapterManifest = z.infer<typeof AdapterManifest>

// dir: its folder, which its icon and bridge are read from.
export type LoadedAdapterManifest = { manifest: AdapterManifest; dir: string }

// What clients show of a connector. Never its command or environment, which may hold a key.
export const ConnectorInfo = z.object({
  id: z.string(),
  label: z.string(),
  labelEn: z.string().optional(),
  // The icon file as a data URL.
  icon: z.string().optional(),
  // Whether the agent's command is on this computer; install is what the manifest says to do if not.
  found: z.boolean(),
  install: z.string().optional(),
  installEn: z.string().optional()
})
export type ConnectorInfo = z.infer<typeof ConnectorInfo>

// A folder that did not load as a connector, and why.
export const ConnectorProblem = z.object({ dir: z.string(), error: z.string() })
export type ConnectorProblem = z.infer<typeof ConnectorProblem>

export function parseAdapterManifest(text: string): { ok: true; manifest: AdapterManifest } | { ok: false; error: string } {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    // The parser's own message quotes the text, which may hold a key.
    return { ok: false, error: 'manifest.json is not valid JSON' }
  }
  const parsed = AdapterManifest.safeParse(json)
  if (parsed.success) return { ok: true, manifest: parsed.data }
  const problem = parsed.error.issues[0]
  return { ok: false, error: `manifest.json: ${problem?.path.join('.') || '(root)'}: ${problem?.message ?? 'invalid'}` }
}
