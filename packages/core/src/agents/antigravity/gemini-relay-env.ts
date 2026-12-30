// Apart from gemini-relay.ts for the reason gemini-home.ts gives.
export const GEMINI_RELAY_ENV = {
  upstreamUrl: 'ANTUMI_GEMINI_UPSTREAM_URL',
  auth: 'ANTUMI_GEMINI_AUTH',
  proxy: 'ANTUMI_GEMINI_PROXY',
  headers: 'ANTUMI_GEMINI_HEADERS',
  modelPaths: 'ANTUMI_GEMINI_MODEL_PATHS'
} as const
