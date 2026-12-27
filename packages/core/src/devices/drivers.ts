import { androidDriver } from './android'
import type { DevicePlatformDriver } from './driver'
import { harmonyDriver } from './harmony'
import { iosDriver } from './ios'

// The platforms this build can show, in the order they are listed. One without a driver here is
// not offered.
export const DEVICE_DRIVERS: readonly DevicePlatformDriver[] = [androidDriver, harmonyDriver, iosDriver]
