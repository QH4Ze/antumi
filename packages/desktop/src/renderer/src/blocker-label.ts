import { parseProcessOwner, type AgentKind } from '@antumi/protocol'
import type { DetachedProcessBlocker } from '../../shared/app-update'
import { t } from './i18n'
import { agentLabel } from './labels'
import type { CoreState } from './core-store'

type Named = Pick<CoreState, 'terminals' | 'conversations' | 'tasks'>

// A session or detached background process that keeps the backend from being replaced, as the app
// shows it: its terminal, task, conversation or background command.
export function describeBlocker(
  { sessionId, agent, process }: { sessionId: string; agent?: AgentKind | undefined; process?: DetachedProcessBlocker | undefined },
  { terminals, conversations, tasks }: Named
) {
  if (process) {
    const base = t('AppUpdate.blockerBackgroundProcess', { command: process.command, pid: process.pid })
    const parsed = parseProcessOwner(process.owner)
    const ownerConversation = parsed?.kind === 'conversation' ? conversations[parsed.id] : undefined
    const ownerTask = ownerConversation?.taskId ? tasks[ownerConversation.taskId] : null
    const ownerTerminal = parsed?.kind === 'terminal' ? terminals.find((each) => each.id === parsed.id) : undefined
    const source = ownerTask ? t('AppUpdate.blockerTask', { title: ownerTask.title })
      : ownerConversation ? t('AppUpdate.blockerConversation', { title: ownerConversation.title })
      : ownerTerminal ? t('AppUpdate.blockerTerminal', { title: ownerTerminal.title })
      : null
    return {
      sessionId,
      label: source ? `${base} · ${source}` : base,
      terminal: undefined,
      conversation: ownerConversation
    }
  }
  const terminal = terminals.find((each) => each.sessionId === sessionId)
  const conversation = Object.values(conversations).find((each) => each.sessionId === sessionId)
  const task = conversation?.taskId ? tasks[conversation.taskId] : null
  const label = terminal ? t('AppUpdate.blockerTerminal', { title: terminal.title })
    : task ? t('AppUpdate.blockerTask', { title: task.title })
    : conversation ? t('AppUpdate.blockerConversation', { title: conversation.title })
    : [agent ? t('AppUpdate.blockerAgent', { agent: agentLabel(agent) }) : t('AppUpdate.blockerUnknown'), sessionId].join(' · ')
  return { sessionId, label, terminal, conversation }
}
