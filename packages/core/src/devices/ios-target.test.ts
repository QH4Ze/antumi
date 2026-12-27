import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { StreamEvents } from './driver'
import type { ServeSim } from './ios-serve-sim'
import { jsonOf, type ScreenConfig } from './ios-stream-protocol'
import { IosTarget } from './ios-target'

const upright: ScreenConfig = { width: 1206, height: 2622, turn: 0, held: 'portrait', input: true }
const DESCRIPTION = Buffer.from('01640033ffe1001127640033ac56804c0149e6a806d044235001000428ee3cb0', 'hex')

class FakeServeSim implements ServeSim {
  screen = upright
  sent: Record<string, unknown>[] = []
  pasted: string[] = []
  videos: { frame: Parameters<ServeSim['video']>[0]; stopped: boolean }[] = []
  closed = false
  onConfig: ServeSim['onConfig'] = null
  onEnd: ServeSim['onEnd'] = null
  config = () => this.screen
  send = (messages: readonly Buffer[]) => { this.sent.push(...messages.map((message) => ({ tag: message[0], ...jsonOf(message) }))) }
  settle = async () => {}
  paste = async (text: string) => { this.pasted.push(text); this.sent.push({ pasted: text }) }
  front: string | null = 'com.example.app'
  foreground = async () => this.front
  elements = async (): Promise<unknown> => [{ type: 'Application', frame: { x: 0, y: 0, width: 402, height: 874 }, children: [] }]
  video = (frame: Parameters<ServeSim['video']>[0]) => {
    const video = { frame, stopped: false }
    this.videos.push(video)
    return { stop: () => { video.stopped = true } }
  }
  close = async () => { this.closed = true }
}

function setup(answer: (args: readonly string[]) => string = () => '') {
  const started: FakeServeSim[] = []
  const ran: string[][] = []
  const pastedInto: (string | null)[] = []
  const done: boolean[] = []
  const simctl = {
    run: async (args: readonly string[]) => { ran.push([...args]); return answer(args) }
  }
  const target = new IosTarget('ios:U', 'iPhone', 'U', {
    simctl,
    pasting: { into: (app, paste) => { pastedInto.push(app); return paste() }, close: async () => {} },
    start: async () => {
      const serveSim = new FakeServeSim()
      started.push(serveSim)
      return serveSim
    },
    done: async (serveSim, sound) => { done.push(sound); await serveSim.close() }
  })
  return { target, started, ran, pastedInto, done }
}

function listening() {
  const heard: unknown[] = []
  const events: StreamEvents = {
    screen: (screen) => heard.push(screen),
    frame: (kind) => heard.push(kind),
    clipboard: () => {},
    ended: (message) => heard.push({ ended: message })
  }
  return { heard, events }
}

describe('a simulator in use', () => {
  it('shows its screen, told with the first description and again as it turns', async () => {
    const { target, started } = setup()
    const { heard, events } = listening()
    await target.stream(events)
    const [serveSim] = started
    serveSim!.onConfig?.(upright)
    expect(heard).toEqual([])
    serveSim!.videos[0]!.frame('description', DESCRIPTION)
    serveSim!.videos[0]!.frame('key', Buffer.alloc(1))
    expect(heard).toEqual([{ width: 1206, height: 2622, codec: 'avc1.640033' }, 'description', 'key'])
    serveSim!.screen = { ...upright, turn: 90, held: 'landscape_left' }
    serveSim!.onConfig?.(serveSim!.screen)
    serveSim!.onConfig?.(serveSim!.screen)
    expect(heard.slice(3)).toEqual([{ width: 2622, height: 1206, codec: 'avc1.640033', turn: 90 }])
  })

  it('connects again for a key frame, once it has had one', async () => {
    const { target, started } = setup()
    const { events } = listening()
    const stream = await target.stream(events)
    const { videos } = started[0]!
    stream.requestKeyFrame()
    expect(videos).toHaveLength(1)
    videos[0]!.frame('description', DESCRIPTION)
    stream.requestKeyFrame()
    expect(videos.map(({ stopped }) => stopped)).toEqual([true, false])
    await stream.stop()
    expect(videos[1]!.stopped).toBe(true)
    // An agent may still be using it.
    expect(started[0]!.closed).toBe(false)
  })

  it('shares one serve-sim, started again after it ended', async () => {
    const { target, started } = setup()
    const { heard, events } = listening()
    await target.tap(0.5, 0.5, false)
    await target.stream(events)
    expect(started).toHaveLength(1)
    started[0]!.onEnd?.('gone')
    expect(heard).toEqual([{ ended: 'gone' }])
    await target.tap(0.5, 0.5, false)
    expect(started).toHaveLength(2)
    await target.close()
    expect(started[1]!.closed).toBe(true)
    await expect(target.tap(0, 0, false)).rejects.toThrow('closed')
  })

  it('pastes what an agent types into the app in front', async () => {
    const { target, started, pastedInto } = setup()
    await target.text('a')
    await target.text('手机')
    expect(started[0]!.pasted).toEqual(['a', '手机'])
    expect(pastedInto).toEqual(['com.example.app', 'com.example.app'])
  })

  it('sends the panel\'s keys as keys, those after a pasted text behind it', async () => {
    const { target, started } = setup()
    const { input } = await target.stream(listening().events)
    input({ type: 'text', text: 'a' })
    input({ type: 'text', text: '手机' })
    input({ type: 'text', text: 'é' })
    input({ type: 'text', text: 'b' })
    await vi.waitFor(() => expect(started[0]!.sent).toHaveLength(6))
    expect(started[0]!.sent).toMatchObject([{ usage: 4 }, { usage: 4 }, { pasted: '手机' }, { pasted: 'é' }, { usage: 5 }, { usage: 5 }])
  })

  it('lifts a finger the panel left on it, and tells whether its picture came', async () => {
    const { target, started, done } = setup()
    const stream = await target.stream(listening().events)
    stream.input({ type: 'touch', phase: 'down', x: 0.5, y: 0.5 })
    await stream.stop()
    expect(started[0]!.sent).toMatchObject([{ tag: 3, type: 'begin' }, { tag: 3, type: 'end' }])
    await target.close()
    expect(done).toEqual([false])
  })

  it('turns between upright and lying', async () => {
    const { target, started } = setup()
    const stream = await target.stream(listening().events)
    stream.input({ type: 'rotate' })
    started[0]!.screen = { ...upright, held: 'landscape_left' }
    stream.input({ type: 'rotate' })
    expect(started[0]!.sent.map(({ orientation }) => orientation)).toEqual(['landscape_left', 'portrait'])
  })
})

describe('what an agent does with its apps', () => {
  it('takes only what names an app, a link or a package', async () => {
    const { target, ran, started } = setup()
    for (const app of ['--help', 'Safari', 'com.a b']) await expect(target.act({ type: 'launch', app })).rejects.toThrow('Bundle ID')
    await expect(target.act({ type: 'openUrl', url: '-x' })).rejects.toThrow('协议')
    await expect(target.act({ type: 'install', path: 'a.app' })).rejects.toThrow('绝对路径')
    await expect(target.act({ type: 'install', path: '/tmp/a.apk' })).rejects.toThrow('.ipa')
    const dir = await mkdtemp(path.join(tmpdir(), 'antumi-ios-'))
    await expect(target.act({ type: 'install', path: `${dir}/a.app` })).rejects.toThrow('没有这个安装包')
    await rm(dir, { recursive: true })
    expect(ran).toEqual([])
    await target.tap(0, 0, false)
    started[0]!.front = 'com.apple.mobilesafari'
    await target.act({ type: 'launch', app: 'com.apple.mobilesafari' })
    expect(ran).toEqual([['launch', 'U', 'com.apple.mobilesafari']])
  })

  it('reads the last of an app\'s log', async () => {
    const { target, ran } = setup((args) => (args[0] === 'get_app_container' ? '/Apps/My "App".app\n' : 'Timestamp  Ty Process\none\ntwo\nthree\n'))
    expect(await target.act({ type: 'logs', app: 'com.example.app', lines: 2 })).toBe('two\nthree')
    expect(ran[1]).toContain('processImagePath BEGINSWITH "/Apps/My \\"App\\".app/"')
  })
})
