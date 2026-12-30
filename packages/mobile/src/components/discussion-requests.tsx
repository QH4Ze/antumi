import { useEffect, useMemo, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import type { Discussion, DiscussionMember } from '@antumi/protocol'
import { discussionRequests } from '../discussion-progress'
import { openRequest } from '../open-request'
import { holdConversation, unwatch, useSession, watch } from '../session'
import { space } from '../theme'
import { ApprovalDock, approvalTool, ProjectRoots, QuestionDock } from './chat'
import { MemberMark } from './discussion-members'
import { Chip, Muted } from './ui'

// What a group chat's members ask the user, answered on its page as in their own chats. Only the
// one shown is watched, and only while it is.

// The members that wait on the user, by either of the two ways the phone is told: the group's word
// for a member, and the member's own conversation.
export function useWaitingMembers(discussion: Discussion | undefined): DiscussionMember[] {
  // Joined, so another conversation changing is no change here.
  const asking = useSession((s) => discussion ? discussionRequests(discussion, s.conversations).map((conversation) => conversation.id).join(' ') : '')
  return useMemo(() => {
    if (!discussion || discussion.archivedAt !== null) return []
    const ids = new Set(asking.split(' '))
    return discussion.members.filter((member) => member.status === 'awaiting' || ids.has(member.conversationId))
  }, [discussion, asking])
}

export function DiscussionRequests({ waiting }: { waiting: readonly DiscussionMember[] }) {
  const [picked, setPicked] = useState<string | null>(null)
  const shown = waiting.find((member) => member.id === picked) ?? waiting[0]
  const shownId = shown?.id ?? null
  // The one being read stays when a member seated before it starts to wait as well.
  useEffect(() => { setPicked(shownId) }, [shownId])
  if (!shown) return null
  return (
    <>
      {waiting.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.tabs} contentContainerStyle={styles.tabsContent}>
          {waiting.map((member) => <Chip key={member.id} small shrink={false} active={member.id === shown.id} value={member.name} onPress={() => setPicked(member.id)} />)}
        </ScrollView>
      ) : null}
      <MemberRequest key={shown.conversationId} member={shown} />
    </>
  )
}

function MemberRequest({ member }: { member: DiscussionMember }) {
  const id = member.conversationId
  const conversation = useSession((s) => s.conversations[id])
  const items = useSession((s) => s.chats[id]?.items)
  useEffect(() => {
    void holdConversation(id)
    void watch(id)
    return () => unwatch(id)
  }, [id])
  const request = useMemo(() => items ? openRequest(items) : null, [items])
  if (!conversation || !request) return <View style={styles.loading}><Muted center>…</Muted></View>
  const who = { name: member.name, mark: <MemberMark agent={member.agent} profileId={member.profileId} size={18} /> }
  return (
    <ProjectRoots.Provider value={conversation.projectPaths}>
      {request.kind === 'approval'
        ? <ApprovalDock key={request.requestId} item={request} tool={items ? approvalTool(items, request) : undefined} conversation={conversation} who={who} />
        : <QuestionDock key={request.requestId} item={request} conversation={conversation} who={who} />}
    </ProjectRoots.Provider>
  )
}

const styles = StyleSheet.create({
  tabs: { flexGrow: 0, flexShrink: 0 },
  tabsContent: { gap: 6, paddingHorizontal: space.md, paddingBottom: space.sm },
  loading: { paddingVertical: space.sm }
})
