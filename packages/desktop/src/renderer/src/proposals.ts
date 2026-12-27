import type { EditedProposal } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { perform } from './core-store'

// Which proposal a form was filled from (antumi_propose): saving the form makes it as edited there,
// in one step with settling the proposal.
export type ProposalRef = { conversationId: string; requestId: string }

export function acceptProposal(host: HostKey, { conversationId, requestId }: ProposalRef, edited: EditedProposal) {
  return perform(host, (rpc) => rpc.call('conversations.acceptProposal', { id: conversationId, requestId, edited }))
}
