import { RpcError, type Conversation } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { openConversationTarget, selectConversation, selectTask } from './core-store'
import { hostName, useHostLinks } from './host-links'
import { coreOf, followCores, hostKeys, hostOf } from './hosts'
import { t } from './i18n'
import { selectDiscussion, showError } from './window-store'

// A link names a conversation and not its host, and may have started the app: how long the hosts that
// are still coming up get to say they have it. One on a server may take longer, and is named then.
const WAIT_MS = 20_000

let stopLast = () => {}

// Opens the conversation another app linked to, once a host turns out to have it.
export function openLinkedConversation(id: string): void {
  stopLast()
  const asked = new Set<HostKey>()
  const answered = new Set<HostKey>()
  const without = new Set<HostKey>()
  const end = () => { clearTimeout(timer); unfollow() }
  const look = () => {
    if (openConversation(id)) return end()
    for (const host of hostKeys()) {
      const { rpc, connection } = coreOf(host).getState()
      if (!rpc || connection !== 'connected' || asked.has(host)) continue
      asked.add(host)
      // The list leaves some out, a group chat's members for one.
      void rpc.call('conversations.get', { id }).then((found) => {
        if (stopLast !== end) return
        end()
        openUnlisted(host, found)
      }, (error: unknown) => {
        if (stopLast !== end) return
        answered.add(host)
        // Any other failure says nothing of whether it is there.
        if (error instanceof RpcError && error.reason === 'conversation-not-found') without.add(host)
        if (hostKeys().every((each) => answered.has(each) || outOfReach(each))) giveUp()
      })
    }
  }
  const giveUp = () => {
    end()
    const hosts = unreached(without).map(hostName).join(t('labels.listSeparator'))
    showError(hosts ? t('ConversationReference.linkNotReached', { hosts }) : t('ConversationReference.linkNotFound'))
  }
  const unfollow = followCores(look, look)
  const timer = setTimeout(giveUp, WAIT_MS)
  stopLast = end
  look()
}

// This machine's core is found by the window, whatever main says of it.
const outOfReach = (host: HostKey) => host !== 'local' && useHostLinks.getState()[host]?.state === 'failed'

// The hosts that have not said they do not have it, those switched off among them. One that is the same
// computer as another is off too, and has nothing of its own.
function unreached(without: ReadonlySet<HostKey>): HostKey[] {
  const off = Object.values(useHostLinks.getState()).flatMap((link) => link?.state === 'off' && !link.sameAs ? [link.key] : [])
  return [...new Set([...hostKeys(), ...off])].filter((host) => !without.has(host))
}

// Opens the conversation this names where it is worked in, its task or team if it has one; false where
// its host does not have it.
export function openConversation(id: string): boolean {
  const { conversations, tasks } = coreOf(hostOf(id)).getState()
  const conversation = conversations[id]
  if (!conversation) return false
  if (conversation.taskId && tasks[conversation.taskId]) selectTask(conversation.taskId, 'chat')
  // A delegated one is what was linked to, not the conversation that called it.
  else if (conversation.parentConversationId) selectConversation(id)
  else openConversationTarget(id)
  return true
}

function openUnlisted(host: HostKey, conversation: Conversation): void {
  if (conversation.discussionId && coreOf(host).getState().discussions[conversation.discussionId]) return selectDiscussion(conversation.discussionId)
  coreOf(host).setState((s) => ({ conversations: { ...s.conversations, [conversation.id]: conversation } }))
  openConversation(conversation.id)
}
