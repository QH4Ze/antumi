import { z } from 'zod'
import { Device, DeviceAction, DeviceId, DevicePlatform, DevicePlatformStatus, DeviceSettings, DeviceStream } from '@antumi/protocol'

// What core and its device process say to each other over the IPC channel (device-host-main.ts).

export const DeviceHostState = z.object({
  platforms: z.array(DevicePlatformStatus),
  // Without the conversation using each, which core knows.
  devices: z.array(Device),
  // Someone watches a screen, or something is being fetched or started: not to be stopped.
  busy: z.boolean()
})
export type DeviceHostState = z.infer<typeof DeviceHostState>

export const DeviceHostRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('refresh') }),
  z.object({ type: z.literal('settings'), settings: DeviceSettings }),
  z.object({ type: z.literal('download'), platform: DevicePlatform }),
  z.object({ type: z.literal('open'), id: DeviceId }),
  z.object({ type: z.literal('shutdown'), id: DeviceId }),
  z.object({ type: z.literal('act'), id: DeviceId, action: DeviceAction }),
  // The conversation using it is done with it.
  z.object({ type: z.literal('release'), id: DeviceId })
])
export type DeviceHostRequest = z.infer<typeof DeviceHostRequest>

export const DeviceHostAnswer = z.object({
  stream: DeviceStream.optional(),
  acted: z.object({ device: Device, text: z.string(), image: z.object({ data: z.string(), mimeType: z.string() }).optional() }).optional()
})
export type DeviceHostAnswer = z.infer<typeof DeviceHostAnswer>

export const CoreToDeviceHost = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('start'), dir: z.string(), settings: DeviceSettings,
    // The emulators Antumi started, as an earlier device process told.
    startedHere: z.array(DeviceId)
  }),
  z.object({ type: z.literal('request'), requestId: z.number().int(), request: DeviceHostRequest })
])
export type CoreToDeviceHost = z.infer<typeof CoreToDeviceHost>

export const DeviceHostToCore = z.discriminatedUnion('type', [
  z.object({ type: z.literal('state'), state: DeviceHostState }),
  z.object({ type: z.literal('answer'), requestId: z.number().int(), answer: DeviceHostAnswer }),
  z.object({ type: z.literal('refused'), requestId: z.number().int(), reason: z.string(), message: z.string() })
])
export type DeviceHostToCore = z.infer<typeof DeviceHostToCore>
