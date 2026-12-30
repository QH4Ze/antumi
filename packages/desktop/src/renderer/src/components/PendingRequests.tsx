import { useContext, useState } from 'react'
import { isPlanApproval, proposalName, proposalOf, type ChatItem, type Conversation } from '@antumi/protocol'
import { holdsSquadResult } from '../attention'
import { itemKey } from '../chat-state'
import { toolLabel } from '../chat-tools'
import { useCore } from '../core-store'
import { t, tr } from '../i18n'
import { ChatPlanCard } from './ChatPlan'
import { ChatApprovalCard, ChatQuestionCard, type RequestItem } from './ChatRequestCards'
import { ChatPaths } from './ChatToolCard'
import { ProposalCard } from './ProposalCard'

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

// What a waiting request is called on its tab: the call it asks about, or what it asks.
function RequestTabLabel({ item }: { item: RequestItem }) {
  const shorten = useContext(ChatPaths)
  const proposal = item.kind === 'question' ? proposalOf(item) : null
  if (proposal) return <>{t('ProposalCard.tab', { name: proposalName(proposal) })}</>
  if (item.kind === 'question') return <>{tr('ChatDock.question', { value1: item.questions[0]?.header ? ` · ${item.questions[0].header}` : '' })}</>
  if (isPlanApproval(item)) return <>{t('chatTools.plan')}</>
  return <>{toolLabel(item.tool)} <span className="mono">{shorten(item.title)}</span></>
}

// The requests waiting on the user, in the composer's place: one at a time, behind a tab each when
// there are several, so the newest cannot push the rest out of reach. editable: whether a proposal may
// be changed first, in the main window's own forms.
export function PendingRequests({ conversation, pending, tools, modes, escapeToSkip = true, autoFocus = true, editable = false }: { conversation: Conversation; pending: readonly RequestItem[]; tools: ReadonlyMap<string, ToolItem>; modes: readonly string[]; escapeToSkip?: boolean; autoFocus?: boolean; editable?: boolean }) {
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const shown = pending.find((item) => itemKey(item) === activeKey) ?? pending[0]
  const resultHeld = useCore((state) => {
    const run = conversation.squadRunId && state.squadRuns[conversation.squadRunId]
    return !!run && holdsSquadResult(run, conversation)
  })
  if (!shown) return null
  const at = pending.indexOf(shown)
  const proposal = shown.kind === 'question' ? proposalOf(shown) : null
  return (
    <div className="chat-intervention" data-pending-hotkey-scope>
      {pending.length > 1 && (
        <div className="chat-intervention-tabs" role="tablist" aria-label={t('ChatDock.requestsAwaitingYourResponse')}>
          {pending.map((item) => (
            <button
              key={itemKey(item)}
              type="button"
              role="tab"
              aria-selected={item === shown}
              className="chat-intervention-tab"
              onClick={() => setActiveKey(itemKey(item))}
            >
              <RequestTabLabel item={item} />
            </button>
          ))}
          <span className="chat-intervention-count">{at + 1} / {pending.length}</span>
        </div>
      )}
      {shown.kind === 'question'
        ? proposal ? <ProposalCard key={itemKey(shown)} conversationId={conversation.id} item={shown} proposal={proposal} editable={editable} />
        : <ChatQuestionCard resultHeld={resultHeld} key={itemKey(shown)} conversationId={conversation.id} item={shown} escapeToSkip={escapeToSkip} autoFocus={autoFocus} />
        : isPlanApproval(shown)
          ? <ChatPlanCard key={itemKey(shown)} conversationId={conversation.id} item={shown} modes={modes} escapeToStop={escapeToSkip} />
          : <ChatApprovalCard singleApproval={Boolean(conversation.helperOf)} key={itemKey(shown)} conversationId={conversation.id} item={shown} tool={shown.toolItemId ? tools.get(shown.toolItemId) : undefined} autoFocus={autoFocus} conversation={conversation} />}
    </div>
  )
}
