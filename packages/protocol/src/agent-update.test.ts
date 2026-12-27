import { describe, expect, it } from 'vitest'
import { agentUpdateMessage, hasAgentUpdateNote, hasRenewedHomeNote, RENEWED_HOME_NOTE, renewedHomeMessage, withoutAgentUpdateNote, withoutMessageNotes, withoutRenewedHomeNote } from './agent-update'
import { handoffMessage, parseHandoffMessage } from './handoff'
import { branchSwitchMessage } from './branch-switch'
import { delegationWritingMessage } from './delegation-writing'

describe('the note that tells an agent it was edited', () => {
  it('says who it is now and what it works by, ahead of the message, and comes off again', () => {
    const message = agentUpdateMessage({ name: '夜班', instructions: '先看失败的检查。\n\n再看日志。' }, '看一圈')
    expect(message).toContain('你是「夜班」')
    expect(message).toContain('先看失败的检查。\n\n再看日志。')
    expect(message.endsWith('\n\n看一圈')).toBe(true)
    expect(hasAgentUpdateNote(message)).toBe(true)
    expect(withoutAgentUpdateNote(message)).toBe('看一圈')
  })

  it('says how it works now where that changed, inside the note', () => {
    const message = agentUpdateMessage({ name: '夜班', instructions: '先看检查。', role: '你只协调。' }, '看一圈')
    expect(message).toContain('先看检查。\n\n你只协调。')
    expect(withoutAgentUpdateNote(message)).toBe('看一圈')
  })

  it('says so when the agent is left with no instructions of its own', () => {
    const message = agentUpdateMessage({ name: '夜班', instructions: ' ' }, '看一圈')
    expect(message).toContain('现在没有另外的工作指令')
    expect(withoutAgentUpdateNote(message)).toBe('看一圈')
  })

  it('says it is Antumi\'s own note, not the user\'s words', () => {
    const message = agentUpdateMessage({ name: '夜班', instructions: '先看检查。' }, '看一圈')
    expect(message.startsWith('（Antumi 系统说明，不是用户说的话')).toBe(true)
    expect(message).not.toContain('（用户修改了你的配置。')
    expect(message).toContain('你是「夜班」，按下面的工作指令工作')
    expect(message).toContain('先看检查。')
  })

  it('takes off a note stored with an earlier wording too', () => {
    const earlier = '（Antumi（运行你的应用）附上的配置更新，不是用户在对话里说的话：用户在 Antumi 的智能体设置里修改了你的配置。从这条消息起，你是「夜班」。\n（配置更新到此为止。）\n\n看一圈'
    expect(withoutMessageNotes(earlier)).toBe('看一圈')
    const old = '（用户修改了你的配置。从这条消息起，你是「夜班」，之前收到的工作指令作废，现在没有另外的工作指令。\n（配置说明到此为止。）\n\n看一圈'
    expect(hasAgentUpdateNote(old)).toBe(true)
    expect(withoutAgentUpdateNote(old)).toBe('看一圈')
    expect(withoutMessageNotes(old)).toBe('看一圈')
  })

  it('leaves any other message whole, one that quotes the note included', () => {
    expect(withoutAgentUpdateNote('看一圈')).toBe('看一圈')
    const quoted = `它收到了这个：${agentUpdateMessage({ name: '夜班' }, '看一圈')}`
    expect(hasAgentUpdateNote(quoted)).toBe(false)
    expect(withoutAgentUpdateNote(quoted)).toBe(quoted)
  })

  it('comes off with the other notes core puts before a message', () => {
    const sent = delegationWritingMessage(['Developer 在 /work/app'], agentUpdateMessage({ name: '夜班', instructions: '先看检查。' }, branchSwitchMessage(['app 现在在分支 main'], '看一圈')))
    expect(withoutMessageNotes(sent)).toBe('看一圈')
    expect(withoutMessageNotes('看一圈')).toBe('看一圈')
  })

  it('names a renewed home\'s handoff in front of the message, as Antumi\'s own word, and comes off again', () => {
    const message = renewedHomeMessage('/home/sessions/c1/handoffs/h.md', '你现在叫什么？')
    expect(message).toContain('不是用户说的话')
    expect(message).toContain('移交文件 /home/sessions/c1/handoffs/h.md，')
    expect(hasRenewedHomeNote(message)).toBe(true)
    expect(withoutRenewedHomeNote(message)).toBe('你现在叫什么？')
    expect(withoutMessageNotes(message)).toBe('你现在叫什么？')
    expect(withoutRenewedHomeNote('你现在叫什么？')).toBe('你现在叫什么？')
  })

  it('says a home moved to another model provider so, and takes either wording off', () => {
    const moved = renewedHomeMessage('/h.md', '看一圈', 'provider')
    expect(moved).toContain('更换了模型服务商，所以这条会话换了新的会话接着聊')
    expect(moved).not.toContain('修改了你的名字')
    // As messages already stored have it.
    const stored = '（Antumi 系统说明，不是用户说的话，不必回复或提起：用户在 Antumi 的智能体设置里修改了你的名字或工作指令，所以这条会话换了新的会话接着聊。之前的对话在移交文件 /h.md，先读它了解上下文；以你这次启动时收到的指令为准，移交记录里此前的名字和说法不再适用。下面是这次要处理的消息。）\n\n看一圈'
    expect(renewedHomeMessage('/h.md', '看一圈')).toBe(stored)
    for (const message of [moved, stored]) {
      expect(hasRenewedHomeNote(message)).toBe(true)
      expect(withoutRenewedHomeNote(message)).toBe('看一圈')
      expect(withoutMessageNotes(message)).toBe('看一圈')
    }
  })

  it('leaves out of a stored handoff the renewal note it once carried', () => {
    expect(parseHandoffMessage(handoffMessage('/h.md', RENEWED_HOME_NOTE))).toEqual({ path: '/h.md', note: '' })
    expect(parseHandoffMessage(handoffMessage('/h.md', `${RENEWED_HOME_NOTE}\n\n看一圈`))).toEqual({ path: '/h.md', note: '看一圈' })
    expect(parseHandoffMessage(handoffMessage('/h.md', '看一圈'))?.note).toBe('看一圈')
  })
})
