import { expect, it } from 'vitest'
import type { ChatItem } from './chat'
import { QUIET_REPLY } from './quiet-reply'
import { heldReplies } from './quiet-turn'
import { scheduledRunMessage, UNATTENDED_NOTE, WAKE_NOTE } from './scheduled-run-note'

const user = (text: string, fields: { steer?: boolean } = {}): ChatItem => ({ kind: 'user', id: `u:${text.length}`, stageId: 's', revision: 0, at: 1, text, images: [], ...fields })
const reply = (text: string, id = 'a'): ChatItem => ({ kind: 'assistant', id, stageId: 's', revision: 1, at: 2, text, streaming: true })
const ended: ChatItem = { kind: 'turn', id: 'turn:1', stageId: 's', revision: 1, at: 3, state: 'completed', error: null, durationMs: 1, usage: null }
const run = user(scheduledRunMessage(UNATTENDED_NOTE, '看一圈', '晨报', true))
const wake = user(scheduledRunMessage(WAKE_NOTE, '看 CI', null, true))

it.each<[string, ChatItem[], string[]]>([
  ['a run\'s reply on the way to the mark', [run, reply('NO_')], ['a']],
  ['the mark itself, the turn not yet over', [run, reply(QUIET_REPLY)], ['a']],
  ['a wake-up\'s', [wake, reply('`NO')], ['a']],
  ['nothing once it says something else', [run, reply('NO_REPLY 不过 CI 挂了')], []],
  ['only the one that may be it, past what was said before', [run, reply('先看检查', 'first'), reply('NO', 'last')], ['last']],
  ['nothing once the turn is over, which core has read', [run, reply(QUIET_REPLY), ended], []],
  ['nothing of a turn the user began', [user('回我 NO_REPLY'), reply('NO_REPLY')], []],
  ['nothing of a run told nothing of the mark', [user(scheduledRunMessage(UNATTENDED_NOTE, '看一圈')), reply('NO')], []],
  ['nothing with a word from the user in it', [run, user('先停一下', { steer: true }), reply('NO')], []],
  ['nothing of a turn after it', [run, reply(QUIET_REPLY), ended, user('怎么样'), reply('N', 'b')], []]
])('holds back %s', (_name, items, held) => {
  expect([...heldReplies(items)].map((item) => item.id)).toEqual(held)
})
