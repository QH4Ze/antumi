import { createServer, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { Hdc, HdcDevice } from './harmony-hdc'
import { forwardToService, isJpeg, jpegSize, MessageReader, wrap } from './harmony-uitest'

// The start of a picture as the service sends it, 990x1674.
const jpeg = (width = 990, height = 1674, more = 0) => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]), Buffer.alloc(more, 7), Buffer.from([0xff, 0xd9])
])
const wrapped = (body: Buffer) => {
  const message = wrap('')
  message.writeInt32BE(body.length, 32)
  return Buffer.concat([message.subarray(0, 36), body, message.subarray(36)])
}

describe('the test service\'s messages', () => {
  it('are put together from any pieces', () => {
    const all = Buffer.concat([wrap('{"result":true}'), wrapped(jpeg()), wrap('{}')])
    for (const size of [1, 7, 64, all.length]) {
      const reader = new MessageReader()
      const messages: Buffer[] = []
      for (let at = 0; at < all.length; at += size) messages.push(...reader.push(all.subarray(at, at + size)))
      expect(messages.map((message) => (isJpeg(message) ? jpegSize(message) : message.toString()))).toEqual(['{"result":true}', { width: 990, height: 1674 }, '{}'])
    }
    // Byte for byte what DevEco Studio's own client sends.
    expect(wrap('{}').toString('latin1')).toBe('_uitestkit_rpc_message_head_\x44\x41\x7a\x9f\0\0\0\x02{}_uitestkit_rpc_message_tail_')
  })

  it('that are none are refused', () => {
    expect(() => new MessageReader().push(Buffer.from('{"result":"Driver#0","pts":1798133977420}'))).toThrow('not a message')
    const long = wrap('')
    long.writeInt32BE(2 ** 30, 32)
    expect(() => new MessageReader().push(long)).toThrow('too long')
    expect(jpegSize(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull()
  })
})

describe('the way to the test service', () => {
  let server: Server | null = null
  afterEach(async () => { await new Promise((resolve) => (server ? server.close(resolve) : resolve(null))) })

  // hdc, and the service behind the port it forwards. `missing` times nothing is there yet.
  function setup(answer: (api: string, socket: Socket) => unknown, missing = 0) {
    const rules: string[] = []
    const heard: string[] = []
    const sockets: Socket[] = []
    class FakeDevice extends HdcDevice {
      override async run(args: readonly string[]): Promise<string> {
        if (args[1] === 'rm') { rules.splice(rules.indexOf(args.slice(2).join(' ')), 1); return '' }
        rules.push(args.slice(1).join(' '))
        if (missing-- > 0) return ''
        server = createServer((socket) => {
          sockets.push(socket)
          socket.on('error', () => {})
          const reader = new MessageReader()
          socket.on('data', (chunk: Buffer) => {
            for (const message of reader.push(chunk)) {
              const { api } = JSON.parse(message.toString()).params
              heard.push(api)
              const reply = answer(api, socket)
              if (reply !== undefined) socket.write(wrap(JSON.stringify(reply)))
            }
          })
        })
        await new Promise<void>((resolve) => server?.listen(Number(args[1]?.slice(4)), '127.0.0.1', resolve))
        return ''
      }
    }
    return { rules, heard, sockets, device: new FakeDevice(new Hdc('hdc', {}), '127.0.0.1:5555') }
  }

  it('is laid anew until the service is there, and taken up again', async () => {
    const { rules, device } = setup(() => ({ result: 'Driver#0' }), 2)
    const forward = await forwardToService(device, 'localabstract:uitest_socket')
    expect(rules).toHaveLength(1)
    expect(rules[0]).toMatch(/^tcp:\d+ localabstract:uitest_socket$/)
    await forward.remove()
    expect(rules).toEqual([])
  })

  it('answers in order, says what was refused, and lets go of what it cannot answer', async () => {
    const { device, sockets } = setup((api) => api === 'Driver.nope' ? { exception: { code: 17000006, message: 'No handler' } } : api === 'Driver.hang' ? undefined : { result: api })
    const forward = await forwardToService(device, 'tcp:8012')
    const connection = await forward.connect()
    expect(await Promise.all([connection.driver('a', []), connection.driver('b', [])])).toEqual(['Driver.a', 'Driver.b'])
    await expect(connection.driver('nope', [])).rejects.toThrow('No handler')
    let ended = false
    connection.ended = () => { ended = true }
    const hanging = connection.driver('hang', [])
    await new Promise((resolve) => setTimeout(resolve, 20))
    sockets.at(-1)?.destroy()
    await expect(hanging).rejects.toThrow('disconnected')
    expect([ended, connection.open]).toEqual([true, false])
    await expect(connection.driver('a', [])).rejects.toThrow()
  })

  it('takes over pictures still being made for someone gone, and passes on only the last of several', async () => {
    let busy = true
    const { device, heard } = setup((api, socket) => {
      if (api === 'stopCaptureScreen') busy = false
      if (api !== 'startCaptureScreen') return { result: true }
      if (busy) return { result: null, exception: 'Capture already running: copyScreen' }
      setTimeout(() => socket.write(Buffer.concat([wrapped(jpeg(1, 2)), wrapped(jpeg(3, 4)), wrapped(jpeg(5, 6))])), 5)
      return { result: true }
    })
    const connection = await (await forwardToService(device, 'tcp:8012')).connect()
    const seen: unknown[] = []
    await connection.capture(0.5, (picture) => seen.push(jpegSize(picture)))
    expect(heard.slice(-3)).toEqual(['startCaptureScreen', 'stopCaptureScreen', 'startCaptureScreen'])
    await expect.poll(() => seen).toEqual([{ width: 5, height: 6 }])
    connection.close()
  })
})
