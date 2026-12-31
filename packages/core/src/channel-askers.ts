import type { ConversationChannel } from '@antumi/protocol'
import type { StoredChannel } from './channel-store'

// Who is asking on a connection, and what that lets them have. Everything here reads the
// connection as it is now: a change counts from the next question on.

// Whether this is the paired owner. An ID is one app's in one workspace, so a pairing made with
// other credentials says nothing of whoever has that ID here.
export function isOwner(channel: StoredChannel, user: string): boolean {
  const { owner } = channel
  return !!owner && owner.user === user && owner.tenant === channel.tenant && owner.botUserId === channel.botUserId
}

// Whether they may ask here. The owner always may in a direct chat. A group is always one named, as
// the answer is read by all in it; its members are named too, unless the connection lets in whoever
// is in the group (allowGroupMembers).
export function mayAsk(channel: StoredChannel, user: string, direct: boolean, place: string): boolean {
  const owner = isOwner(channel, user)
  const named = channel.allowedUsers.includes(user)
  if (direct) return owner || (named && channel.allowDirect)
  return channel.allowedPlaces.includes(place) && (owner || named || channel.allowGroupMembers === true)
}

// Whether a conversation opened for them now runs open.
export function opensFor(channel: StoredChannel, user: string): boolean {
  return (isOwner(channel, user) ? channel.ownerOpen ?? channel.open : channel.open) === true
}

// Whether a conversation still is what one opened for them now would be. An open one is told whose
// words it follows, so becoming the owner, or no longer being, needs another as well.
export function stillFits(conversation: ConversationChannel | null | undefined, open: boolean, owner: boolean): boolean {
  return (conversation?.open === true) === open && (!open || (conversation?.owner === true) === owner)
}

// Whose click on a task's card counts as the owner's.
export function cardOwners(channel: StoredChannel): string[] {
  const { owner } = channel
  return [...new Set([...(owner && isOwner(channel, owner.user) ? [owner.user] : []), ...(channel.ownerUsers ?? [])])]
}
