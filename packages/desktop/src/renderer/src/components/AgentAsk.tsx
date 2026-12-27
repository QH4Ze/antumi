import { proposalOf, type ChatItem } from '@antumi/protocol'
import { useCore } from '../core-store'
import { ChatQuestionCard } from './ChatRequestCards'
import { ProposalCard } from './ProposalCard'

// A question or a proposal an agent left, answered on its page with the card its chat has. Apart
// from the page, which loads it only once there is one: the cards bring much of the chat with them.
export function AgentAsk({ conversationId, item }: { conversationId: string; item: ChatItem }) {
  const editable = useCore((s) => s.rpc?.features.includes('proposals') ?? false)
  if (item.kind !== 'question') return null
  const proposal = proposalOf(item)
  return <div className="agent-work-ask">{proposal ? <ProposalCard conversationId={conversationId} item={item} proposal={proposal} editable={editable} />
    : <ChatQuestionCard conversationId={conversationId} item={item} escapeToSkip={false} autoFocus={false} />}</div>
}
