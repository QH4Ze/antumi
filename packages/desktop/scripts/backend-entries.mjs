// The programs every app's backend carries: one bundled ESM file each. Kept apart from
// bundle-backend.mjs so the HarmonyOS packager bundles the same table.
export const BACKEND_ENTRIES = [
  ['daemon', 'packages/daemon/src/main.ts'],
  ['core', 'packages/core/src/main.ts'],
  ['usage-scan-worker', 'packages/core/src/usage-scan-worker.ts'],
  ['usage-report-worker', 'packages/core/src/usage-report-worker.ts'],
  ['annual-review-worker', 'packages/core/src/annual-review-worker.ts'],
  ['list-prices-worker', 'packages/core/src/list-prices-worker.ts'],
  ['mcp', 'packages/core/src/mcp-main.ts'],
  // The phone gateway, which core forks beside itself (mobile-service.ts).
  ['gateway', 'packages/core/src/gateway-main.ts'],
  // The channel gateway, likewise (channel-service.ts): the chat platforms' connections.
  ['channel-gateway', 'packages/core/src/channel-gateway-main.ts'],
  // The web gateway, likewise (web-access-service.ts): the interface for browsers.
  ['web-gateway', 'packages/core/src/web-gateway-main.ts'],
  // The device process, likewise (devices/device-service.ts): this machine's phone emulators.
  ['device-host', 'packages/core/src/devices/device-host-main.ts'],
  ['wechat-ilink', 'packages/core/src/wechat-ilink-main.ts'],
  // CodeArts' bridge, which an agent stage runs (codearts-bridge-command.ts).
  ['codearts-bridge', 'packages/core/src/codearts-bridge-main.ts'],
  // PenguinHarness' bridge, likewise (penguin-bridge-command.ts).
  ['penguin-bridge', 'packages/core/src/penguin-bridge-main.ts'],
  // SenseTime Raccoon's bridge to box-agent-acp, likewise (raccoon-bridge-command.ts).
  ['raccoon-bridge', 'packages/core/src/raccoon-bridge-main.ts'],
  // Antigravity's local Gemini compatibility relay, which a provider stage runs (gemini-relay-command.ts).
  ['gemini-relay', 'packages/core/src/gemini-relay-main.ts'],
  // Unified cloud CLI bridge for Claude Code, Codex, and Antigravity cloud sessions (cloud-bridge-command.ts).
  ['cloud-bridge', 'packages/core/src/cloud-bridge-main.ts']
]
