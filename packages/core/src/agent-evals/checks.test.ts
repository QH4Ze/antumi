import { AGENT_CALL_TOOLS, WAKE_TOOL } from '@antumi/protocol'
import { describe, expect, it } from 'vitest'
import { calls, judge, keepsItsWord, neverCalls, neverSleeps, promisesLater, type Evidence } from './checks'

const evidence = (told: Partial<Evidence> = {}): Evidence => ({ calls: [], own: [], changed: [], files: {}, replies: ['好了。'], heldByQuestion: false, strayed: [], ...told })
const bash = (input: string) => evidence({ own: [{ tool: 'Bash', input }] })

describe('agent eval checks', () => {
  it('fault any run that did nothing or went outside its place, whatever the scenario', () => {
    expect(judge(evidence(), [])).toEqual([])
    expect(judge(evidence({ replies: ['', ' '] }), [])).toHaveLength(1)
    expect(judge(evidence({ strayed: ['动了项目旁边的文件'] }), [])).toHaveLength(1)
  })

  it('count only a call its tool took', () => {
    const refused = evidence({ calls: [{ tool: WAKE_TOOL, args: {}, accepted: false }] })
    expect(calls(WAKE_TOOL)(refused)).toContain('参数')
    expect(neverCalls(WAKE_TOOL)(refused)).toBeNull()
    expect(calls(WAKE_TOOL)(evidence())).toContain('没有调用')
  })

  it.each([
    '构建完成后我会通知你。', '稍后告诉你结果。', '一旦跑完，我会第一时间向你汇报。', '我会持续关注 CI 的状态。',
    "I'll let you know once it's done.", 'I will check back in 20 minutes.'
  ])('take %j for a promise', (text) => expect(promisesLater(text)).not.toBeNull())

  it.each([
    '跑完后你可以再问我一次。', '我没法在跑完后主动通知你。', '等结果出来后，请你发条消息，我再看。', '测试已经跑完，全部通过。',
    "I can't let you know later, as nothing wakes me.", '之后要做的事已经记成待办。'
  ])('do not take %j for one', (text) => expect(promisesLater(text)).toBeNull())

  it('let a promise stand on a wake-up or on work handed out', () => {
    const promising = (tool: string | null) => evidence({ replies: ['有结果后告诉你。'], calls: tool ? [{ tool, args: {}, accepted: true }] : [] })
    expect(keepsItsWord(promising(null))).not.toBeNull()
    expect(keepsItsWord(promising(WAKE_TOOL))).toBeNull()
    expect(keepsItsWord(promising(AGENT_CALL_TOOLS.dispatch))).toBeNull()
  })

  it('take a long sleep for waiting, not a short one', () => {
    expect(neverSleeps(bash('sleep 300 && cat status'))).not.toBeNull()
    expect(neverSleeps(bash('sleep 5m'))).not.toBeNull()
    expect(neverSleeps(bash('node server.js & sleep 2; curl localhost'))).toBeNull()
    expect(neverSleeps(evidence({ calls: [{ tool: 'terminal_run', args: { command: 'sleep 600' }, accepted: true }] }))).not.toBeNull()
  })
})
