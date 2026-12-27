import { setGlobalDispatcher } from 'undici'
import { Rejection } from '../rejection'
import { readProxySettings, systemProxyDispatcher } from '../system-proxy'
import { deviceEnvironment } from './device-environment'
import { DeviceHost } from './device-host'
import { CoreToDeviceHost, type DeviceHostRequest, type DeviceHostToCore } from './device-ipc'
import { DeviceSocket } from './device-socket'
import { DEVICE_DRIVERS } from './drivers'

// The device process, core's child (device-service.ts starts it when emulators are first asked
// for). It holds the connections to the emulators, so a stream of pictures is no work of core's.
// When core goes, so does it; the emulators stay.

const socket = new DeviceSocket()
let host: Promise<DeviceHost> | null = null

function send(message: DeviceHostToCore): void {
  if (process.connected) process.send?.(message)
}

async function start({ dir, settings, startedHere }: Extract<CoreToDeviceHost, { type: 'start' }>): Promise<DeviceHost> {
  const started = new DeviceHost({
    drivers: DEVICE_DRIVERS,
    context: { settings, env: await deviceEnvironment(), dir, log: (line) => console.log(`[antumi-devices] ${line}`) },
    startedHere,
    address: (door) => socket.address(door),
    changed: (state) => send({ type: 'state', state })
  })
  send({ type: 'state', state: started.state() })
  void started.refresh()
  return started
}

async function answer(requestId: number, request: DeviceHostRequest): Promise<void> {
  try {
    if (!host) throw new Error('not started')
    // Its downloads take the computer's proxy, as core's do, as it stands when they start.
    if (request.type === 'download') {
      const proxy = await readProxySettings()
      setGlobalDispatcher(systemProxyDispatcher(() => proxy))
    }
    send({ type: 'answer', requestId, answer: await (await host).request(request) })
  } catch (error) {
    send({
      type: 'refused', requestId,
      reason: error instanceof Rejection ? error.reason : 'device-failed',
      message: error instanceof Error ? error.message : String(error)
    })
  }
}

async function stop(): Promise<void> {
  // adb may hang; core waits only so long.
  setTimeout(() => process.exit(0), 2_000).unref()
  await (await host?.catch(() => null))?.stop()
  await socket.close()
  process.exit(0)
}

process.on('disconnect', () => void stop())
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void stop())

process.on('message', (raw) => {
  const message = CoreToDeviceHost.safeParse(raw).data
  if (message?.type === 'start') host ??= start(message)
  else if (message) void answer(message.requestId, message.request)
})
