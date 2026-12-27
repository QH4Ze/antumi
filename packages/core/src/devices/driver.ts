import type { DeviceAction, DeviceButton, DeviceInput, DevicePlatform, DevicePlatformStatus, DeviceSettings, DeviceState } from '@antumi/protocol'

// What each platform gives the device process (docs/DEVICES.md): finding its tools and emulators,
// and one emulator's screen, input and what agents do with it. A platform is added by its file here.

export type FoundDevice = { id: string; platform: DevicePlatform; name: string; osVersion: string | null; state: DeviceState }

export type PlatformContext = {
  settings: DeviceSettings
  // The user's login shell environment, where ANDROID_HOME and DEVELOPER_DIR are.
  env: NodeJS.ProcessEnv
  // <home>/devices, where fetched components are kept.
  dir: string
  log(line: string): void
}

export type DeviceTarget = {
  id: string
  name: string
  // Ends everything the target started, and leaves the emulator running.
  close(): Promise<void>
  // Starts the screen. Called again after `ended`; one stream at a time.
  stream(events: StreamEvents): Promise<DeviceScreenStream>
  screenshot(): Promise<{ data: Uint8Array; mimeType: 'image/png' | 'image/jpeg' }>
  // The screen's elements, in reading order, with bounds in the screenshot's own pixels.
  elements(): Promise<DeviceElements>
  // Everything of DeviceAction but what the process does itself out of the parts above.
  act(action: Extract<DeviceAction, { type: 'install' | 'launch' | 'terminate' | 'openUrl' | 'logs' }>): Promise<string>
  // Without a stream open too: agents use these. Points are 0 to 1.
  tap(x: number, y: number, long: boolean): Promise<void>
  swipe(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void>
  text(text: string): Promise<void>
  key(code: string): Promise<void>
  button(button: DeviceButton): Promise<void>
}

// The size is the screenshot's, as the screen was turned when they were read.
export type DeviceElements = { width: number; height: number; elements: DeviceElement[] }

export type DeviceElement = {
  // button, text, input, switch, image, list… in the platform's own words, lower case.
  role: string
  label: string
  value?: string
  bounds: { x: number; y: number; width: number; height: number }
  // What of it is worth a ref: it can be tapped, typed into or scrolled.
  interactive: boolean
  depth: number
  states?: string[]
}

export type StreamEvents = {
  // The size is the picture's as it is shown, once turned clockwise by `turn` where its frames lie
  // on their side.
  screen(screen: { width: number; height: number; codec: string; turn?: 90 | 180 | 270 }): void
  frame(kind: 'description' | 'key' | 'delta' | 'jpeg', data: Uint8Array): void
  clipboard(text: string): void
  ended(message: string | null): void
}

export type DeviceScreenStream = {
  input(input: DeviceInput): void
  // A key frame soon, for a viewer that joined or fell behind; nothing to do for JPEG.
  requestKeyFrame(): void
  stop(): Promise<void>
}

export type DevicePlatformDriver = {
  platform: DevicePlatform
  buttons: readonly DeviceButton[]
  rotates: boolean
  // Runs no program that may prompt the user (xcrun without Xcode offers to install it).
  check(context: PlatformContext): Promise<Omit<DevicePlatformStatus, 'platform' | 'component'>>
  // Null for a platform that needs nothing fetched.
  component: null | {
    bytes: number
    ready(context: PlatformContext): Promise<boolean>
    download(context: PlatformContext, progress: (received: number) => void, signal: AbortSignal): Promise<void>
  }
  list(context: PlatformContext): Promise<FoundDevice[]>
  // Ends once the emulator has started up and can be used.
  boot(context: PlatformContext, id: string, signal: AbortSignal): Promise<void>
  shutdown(context: PlatformContext, id: string): Promise<void>
  target(context: PlatformContext, id: string): Promise<DeviceTarget>
}
