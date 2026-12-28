import { describe, expect, it } from 'vitest'
import { MAX_WAKE_RELAYS, type ChatItem } from '@antumi/protocol'
import { CodexAppServer } from './codex-app-server'

// The order of events is codex-cli 0.180.0's: a request's usage comes once the calls it made have
// returned, and a look at a command left running (write_stdin) has no event of its own.
const THREAD = 'thread-1'
const MINUTE = 60_000

function chat() {
  const driver = new CodexAppServer('stage-1', { cwd: '/work', extraDirs: [], resume: null, preferred: { permissionMode: 'readOnly' } })
  let at = 0, turns = 0, turn = ''
  const receive = (method: string, params: object) => driver.apply({ dir: 'in', at, frame: { method, params: { threadId: THREAD, turnId: turn, ...params } } })
  const send = (frames: unknown[], ref?: string) => frames.forEach((frame) => driver.apply({ dir: 'out', at, frame, ...(ref ? { ref } : {}) }))
  const answer = (id: string, result: unknown) => driver.apply({ dir: 'in', at, frame: { id, result } })
  send(driver.due())
  answer('antumi-init', {})
  send(driver.due())
  answer('antumi-skills', { data: [] })
  answer('antumi-thread', { thread: { id: THREAD } })
  const command = (id: string, status: string, exitCode: number | null = null, aggregatedOutput: string | null = null) =>
    ({ item: { type: 'commandExecution', id, processId: `p-${id}`, command: `run ${id}`, status, exitCode, aggregatedOutput } })
  const resumes = () => driver.due().filter((frame): frame is { id: string; method: string; params: { input: { text: string }[]; sandboxPolicy: unknown } } =>
    JSON.stringify(frame).includes('"antumi-resume-'))
  const self = {
    driver, resumes, send,
    later: (ms: number) => { at += ms },
    begins: () => { turn = `turn-${++turns}`; receive('turn/started', { turn: { id: turn, status: 'inProgress' } }) },
    message: () => { send([driver.send('接着做').wire], `m${turns}`); self.begins() },
    resume: () => { send(resumes()); self.begins() },
    starts: (id: string) => receive('item/started', command(id, 'inProgress')),
    ends: (id: string, exitCode = 0, output = `${id} done\n`) => receive('item/completed', command(id, exitCode ? 'failed' : 'completed', exitCode, output)),
    request: () => receive('thread/tokenUsage/updated', { tokenUsage: { last: { totalTokens: 1, inputTokens: 1, outputTokens: 0, cachedInputTokens: 0 } } }),
    over: (status = 'completed') => receive('turn/completed', { turn: { id: turn, status } }),
    turns: () => driver.items.list().filter((item): item is Extract<ChatItem, { kind: 'turn' }> => item.kind === 'turn')
  }
  return self
}

// A turn that left the command running and said so.
function left(id = 'build') {
  const each = chat()
  each.message()
  each.starts(id)
  each.request()
  each.request()
  each.over()
  return each
}

describe('commands Codex leaves running', () => {
  it('starts a turn of its own once one ends, with how it ended, in the mode the chat is in', () => {
    const each = left()
    expect(each.resumes()).toEqual([])
    each.later(20 * MINUTE)
    each.ends('build', 2, `${'x'.repeat(9000)}\n3 tests failed\n`)
    const [frame] = each.resumes()
    expect(frame).toMatchObject({ id: 'antumi-resume-1', method: 'turn/start', params: { threadId: THREAD, sandboxPolicy: { type: 'readOnly' } } })
    const said = frame!.params.input[0]!.text
    expect(said).toContain('命令：run build\n退出码：2')
    expect(said).toContain('3 tests failed')
    expect(said.length).toBeLessThan(5000)

    each.resume()
    expect(each.resumes()).toEqual([])
    expect(each.driver.activity()).toBe('running')
    expect(each.driver.betweenTurns()).toBe(false)
    each.request()
    each.over()
    expect(each.turns().at(-1)).toMatchObject({ id: 'turn:resume-1', state: 'completed', resumed: true, resumedBy: 'command' })
    // Nobody typed it.
    expect(each.driver.items.list().filter((item) => item.kind === 'user')).toHaveLength(1)
    expect(each.resumes()).toEqual([])
  })

  it('keeps the output tail for resuming a command even when the log clips the card', () => {
    const each = left()
    each.message()
    const item = { type: 'commandExecution', id: 'build', command: 'run build', status: 'failed', exitCode: 2, aggregatedOutput: 'x'.repeat(80_000) + '3 tests failed' }
    const frame = each.driver.logged({ method: 'item/completed', params: { threadId: THREAD, turnId: 'turn-1', item } })
    each.driver.apply({ dir: 'in', at: 1, frame })
    each.driver.replayed()
    each.over()
    expect(each.resumes()[0]?.params.input[0]?.text).toContain('3 tests failed')
  })

  it('takes several that ended together in one, and says what still runs', () => {
    const each = chat()
    each.message()
    for (const id of ['build', 'lint', 'test']) each.starts(id)
    each.request()
    each.later(MINUTE)
    each.request()
    // As it wrote its last words, and just after.
    each.over()
    each.driver.apply({ dir: 'queue', at: MINUTE, ref: 'q', text: '另外', held: true })
    each.ends('build')
    each.ends('lint', 1)
    const frames = each.resumes()
    expect(frames).toHaveLength(1)
    expect(frames[0]!.params.input[0]!.text).toMatch(/还有 1 个命令在跑[\s\S]*run build[\s\S]*run lint/)
  })

  it('tells of one that ended as the agent wrote its last words, however short', () => {
    const each = chat()
    each.message()
    each.starts('build')
    each.request()
    each.later(5000)
    each.ends('build')
    each.request()
    each.over()
    expect(each.resumes()).toHaveLength(1)
  })

  it('tells of one that ended while the agent did something else, and it never looked', () => {
    const each = chat()
    each.message()
    each.starts('build')
    each.request()
    each.starts('grep')
    each.later(5 * MINUTE)
    each.ends('build')
    each.ends('grep')
    each.request()
    each.request()
    each.over()
    const frames = each.resumes()
    expect(frames).toHaveLength(1)
    expect(frames[0]!.params.input[0]!.text).not.toContain('run grep')
  })

  it.each([
    ['one it waited on to the end', (each: ReturnType<typeof chat>) => { each.request(); each.later(5 * MINUTE); each.ends('build'); each.request() }],
    ['one it looked at after it ended', (each: ReturnType<typeof chat>) => {
      each.starts('grep'); each.later(5 * MINUTE); each.ends('build'); each.ends('grep'); each.request()
      each.request()
    }],
    ['one it killed', (each: ReturnType<typeof chat>) => { each.starts('pkill'); each.later(5 * MINUTE); each.ends('build', 143); each.ends('pkill'); each.request() }],
    ['one that returned within its call', (each: ReturnType<typeof chat>) => { each.starts('grep'); each.later(9000); each.ends('build'); each.ends('grep'); each.request() }]
  ])('says nothing of %s', (_name, does) => {
    const each = chat()
    each.message()
    each.starts('build')
    each.request()
    does(each)
    each.request()
    each.over()
    expect(each.resumes()).toEqual([])
  })

  it('says nothing of one the user stopped, nor after a turn the user stopped', () => {
    const stopped = left()
    stopped.send(stopped.driver.stopBackground('t:build'))
    stopped.ends('build', -1)
    expect(stopped.resumes()).toEqual([])

    const interrupted = left()
    interrupted.message()
    interrupted.over('interrupted')
    interrupted.ends('build')
    expect(interrupted.resumes()).toEqual([])
  })

  it('lets a message of the user go first, then tells what is still unseen', () => {
    const each = left()
    each.driver.apply({ dir: 'queue', at: 0, ref: 'q', text: '先看这个' })
    each.ends('build')
    expect(each.resumes()).toEqual([])
    each.driver.apply({ dir: 'queue', at: 0, ref: 'q', text: null })
    each.message()
    each.request()
    each.over()
    expect(each.resumes()).toHaveLength(1)
  })

  it('stops going on by itself after so many in a row, until a message', () => {
    const each = left('again-0')
    for (let nth = 0; nth < MAX_WAKE_RELAYS; nth++) {
      each.ends(`again-${nth}`)
      each.resume()
      each.starts(`again-${nth + 1}`)
      each.request()
      each.over()
    }
    each.ends(`again-${MAX_WAKE_RELAYS}`)
    expect(each.resumes()).toEqual([])
    expect(each.driver.items.list().filter((item) => item.kind === 'notice')).toHaveLength(1)
    each.message()
    each.starts('more')
    each.request()
    each.over()
    each.ends('more')
    expect(each.resumes()).toHaveLength(1)
  })

  it('leaves what a log replayed at a start says as it is, but not what ends after', () => {
    const past = left()
    past.ends('build')
    past.driver.replayed()
    expect(past.resumes()).toEqual([])
    const running = left()
    running.driver.replayed()
    running.ends('build')
    expect(running.resumes()).toHaveLength(1)
  })
})
