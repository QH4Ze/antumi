import { z } from 'zod'
import { antumiToolName } from './chat'

// The phone emulators of core's own machine (docs/DEVICES.md): Android's, HarmonyOS' and Apple's,
// shown in a panel and driven there. Only emulators, never a phone that is plugged in.
export const DevicePlatform = z.enum(['android', 'harmony', 'ios'])
export type DevicePlatform = z.infer<typeof DevicePlatform>
export const DEVICE_PLATFORMS = DevicePlatform.options

// `<platform>:<name or udid>`, the same whether it runs or not.
export const DeviceId = z.string().min(3).max(300)

export const DeviceState = z.enum(['shutdown', 'booting', 'booted'])
export type DeviceState = z.infer<typeof DeviceState>

export const Device = z.object({
  id: DeviceId,
  platform: DevicePlatform,
  name: z.string().max(200),
  osVersion: z.string().max(100).nullable(),
  state: DeviceState,
  // Antumi started it, so closing it from the panel may shut it down without asking.
  startedHere: z.boolean().default(false),
  // The conversation whose agent is using it.
  conversationId: z.string().uuid().nullable().default(null)
})
export type Device = z.infer<typeof Device>

// missing: the SDK or IDE the user installs themselves is not there · unsupported: this kind of
// computer cannot run it · needs-setup: it is there but not ready (Xcode's licence, no emulator made).
export const DeviceToolState = z.enum(['checking', 'ready', 'missing', 'needs-setup', 'unsupported', 'error'])
export type DeviceToolState = z.infer<typeof DeviceToolState>

// What Antumi itself needs to show the platform's screen, fetched once from where its authors
// publish it. HarmonyOS' comes out of the user's own DevEco Studio, so it needs none.
export const DeviceComponent = z.object({
  state: z.enum(['none', 'needed', 'downloading', 'ready', 'failed']),
  // The download's size, for the button that starts it.
  bytes: z.number().int().nonnegative().nullable(),
  received: z.number().int().nonnegative().default(0),
  error: z.string().max(1000).nullable().default(null)
})
export type DeviceComponent = z.infer<typeof DeviceComponent>

export const DevicePlatformStatus = z.object({
  platform: DevicePlatform,
  state: DeviceToolState,
  // Where the SDK or IDE is.
  path: z.string().max(4096).nullable(),
  message: z.string().max(1000).nullable().default(null),
  component: DeviceComponent
})
export type DevicePlatformStatus = z.infer<typeof DevicePlatformStatus>

// Which emulator a new panel opens: the last used, one of the user's choosing, or none.
export const DeviceOpening = z.union([z.literal('last'), z.literal('ask'), DeviceId])
export type DeviceOpening = z.infer<typeof DeviceOpening>

export const DeviceSettings = z.object({
  opening: DeviceOpening.catch('last'),
  // Text copied on an Android emulator is copied on this computer too.
  androidClipboard: z.boolean().catch(false),
  // Given by the user where it was not found by itself; null looks in the usual places.
  androidSdk: z.string().max(4096).nullable().catch(null),
  devecoStudio: z.string().max(4096).nullable().catch(null)
})
export type DeviceSettings = z.infer<typeof DeviceSettings>

// What a client sends: a value no version knows is refused here, not read as the default.
export const DeviceSettingsChange = z.object({
  opening: DeviceOpening, androidClipboard: z.boolean(),
  androidSdk: z.string().min(1).max(4096).nullable(), devecoStudio: z.string().min(1).max(4096).nullable()
}).partial()
export type DeviceSettingsChange = z.infer<typeof DeviceSettingsChange>

export const DevicesStatus = z.object({
  enabled: z.boolean(),
  settings: DeviceSettings,
  // Empty while off, and until the first check is done.
  platforms: z.array(DevicePlatformStatus),
  devices: z.array(Device),
  lastDeviceId: DeviceId.nullable().default(null)
})
export type DevicesStatus = z.infer<typeof DevicesStatus>

// Where the panel connects for a device's screen: the device process' own loopback socket, so
// frames never pass through core. The token is good for that device until its session closes.
export const DeviceStream = z.object({ url: z.string().max(1000) })
export type DeviceStream = z.infer<typeof DeviceStream>

export const DeviceOrientation = z.enum(['portrait', 'landscape-left', 'portrait-upside-down', 'landscape-right'])
export type DeviceOrientation = z.infer<typeof DeviceOrientation>
export const DeviceButton = z.enum(['home', 'back', 'recents', 'power', 'volume-up', 'volume-down'])
export type DeviceButton = z.infer<typeof DeviceButton>

// ---- the stream socket. Text frames are the JSON below; a binary frame is one byte saying what it
// is, then its bytes.

export const DEVICE_FRAME = {
  // H.264's decoder configuration (an avcC record), before the key frame it belongs to.
  description: 1,
  // An H.264 access unit, length-prefixed (AVCC) after a description, Annex B when none was sent.
  key: 2,
  delta: 3,
  // A whole picture as a JPEG.
  jpeg: 4
} as const

export const DeviceStreamEvent = z.discriminatedUnion('type', [
  // Sent first, and again whenever the picture's size or the way it is turned changes. `codec` is
  // what WebCodecs takes, or jpeg. With `turn`, frames lie on their side and are shown turned
  // clockwise by that much, the size being the shown one.
  z.object({
    type: z.literal('screen'), width: z.number().int().positive(), height: z.number().int().positive(),
    codec: z.string().max(100), buttons: z.array(DeviceButton), rotates: z.boolean(),
    turn: z.union([z.literal(90), z.literal(180), z.literal(270)]).optional()
  }),
  z.object({ type: z.literal('clipboard'), text: z.string().max(200_000) }),
  // An agent acted at a point, 0 to 1, for the panel to mark; without one it acted elsewhere.
  z.object({ type: z.literal('agent'), x: z.number().nullable(), y: z.number().nullable() }),
  z.object({ type: z.literal('ended'), message: z.string().max(1000).nullable() })
])
export type DeviceStreamEvent = z.infer<typeof DeviceStreamEvent>

const Unit = z.number().min(0).max(1)
// Points are 0 to 1 across the picture as it is shown, from its top left.
export const DeviceInput = z.discriminatedUnion('type', [
  z.object({ type: z.literal('touch'), phase: z.enum(['down', 'move', 'up', 'cancel']), x: Unit, y: Unit }),
  // Wheel movement, in notches.
  z.object({ type: z.literal('scroll'), x: Unit, y: Unit, dx: z.number().min(-20).max(20), dy: z.number().min(-20).max(20) }),
  z.object({ type: z.literal('text'), text: z.string().min(1).max(10_000) }),
  // A key that writes nothing by itself, by its KeyboardEvent.code (Enter, Backspace, ArrowLeft…).
  z.object({ type: z.literal('key'), code: z.string().min(1).max(40) }),
  z.object({ type: z.literal('button'), button: DeviceButton }),
  z.object({ type: z.literal('rotate') })
])
export type DeviceInput = z.infer<typeof DeviceInput>

// ---- what agents do (the MCP server's device_* tools)

// An element of the last snapshot, by its [ref=e12].
export const DeviceRef = z.string().regex(/^e\d+$/)
const Target = { ref: DeviceRef.optional(), x: z.number().nonnegative().optional(), y: z.number().nonnegative().optional() }

export const DeviceAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('open') }),
  z.object({ type: z.literal('close') }),
  z.object({ type: z.literal('snapshot') }),
  z.object({ type: z.literal('screenshot') }),
  // By ref, or by a point in the screenshot's own pixels.
  z.object({ type: z.literal('tap'), ...Target, long: z.boolean().optional() }),
  z.object({ type: z.literal('type'), ...Target, text: z.string().min(1).max(10_000), submit: z.boolean().optional() }),
  z.object({ type: z.literal('swipe'), direction: z.enum(['up', 'down', 'left', 'right']), ref: DeviceRef.optional() }),
  z.object({ type: z.literal('press'), button: DeviceButton }),
  z.object({ type: z.literal('install'), path: z.string().min(1).max(32_768) }),
  z.object({ type: z.literal('launch'), app: z.string().min(1).max(300) }),
  z.object({ type: z.literal('terminate'), app: z.string().min(1).max(300) }),
  z.object({ type: z.literal('openUrl'), url: z.string().min(1).max(4096) }),
  z.object({ type: z.literal('logs'), lines: z.number().int().min(1).max(500).optional(), app: z.string().max(300).optional() })
])
export type DeviceAction = z.infer<typeof DeviceAction>
export type DeviceActionName = DeviceAction['type']

export const DeviceActionResult = z.object({
  device: Device,
  text: z.string(),
  image: z.object({ data: z.string(), mimeType: z.string() }).optional()
})
export type DeviceActionResult = z.infer<typeof DeviceActionResult>

export const DEVICE_TOOL_KINDS = ['list', 'open', 'close', 'snapshot', 'screenshot', 'tap', 'type', 'swipe', 'press', 'app', 'logs'] as const
export type DeviceToolKind = (typeof DEVICE_TOOL_KINDS)[number]
// Those that only read, served to a read-only conversation too and asking nothing of the user.
export const DEVICE_READ_TOOL_KINDS = ['list', 'snapshot', 'screenshot', 'logs'] as const
export function deviceToolName<K extends DeviceToolKind>(kind: K): `device_${K}` {
  return `device_${kind}`
}
export function deviceToolKind(name: string): DeviceToolKind | null {
  const own = antumiToolName(name)
  return DEVICE_TOOL_KINDS.find((kind) => own === deviceToolName(kind)) ?? null
}
