import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'
import { useIsFocused } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Users } from 'lucide-react-native'
import { DEFAULT_CHAT_IMAGES, MAX_DISCUSSION_TEXT, type AgentKind, type Discussion, type DiscussionPost } from '@antumi/protocol'
import { ChatBar } from '../components/chat-bar'
import { DiscussionComposer, type DiscussionComposerHandle } from '../components/discussion-composer'
import { MembersSheet, MemberStrip, StepLine } from '../components/discussion-members'
import { DeliveryPost, DiscussionLine, MemberPost, UserPost } from '../components/discussion-posts'
import { DiscussionRequests, useWaitingMembers } from '../components/discussion-requests'
import { Button, DRAG_DISMISSES_KEYBOARD, KeyboardLift, Muted, Screen } from '../components/ui'
import { closingPost, discussionBlocks, type DiscussionBlock } from '../discussion-blocks'
import type { DiscussionDelivery } from '../discussion-deliveries'
import { discussionProgress, formatName, memberSeat } from '../discussion-progress'
import { loadPosts, retryDelivery, takeDelivery, useDiscussions } from '../discussions'
import { t } from '../i18n'
import { pop } from '../navigation'
import { showingConversations } from '../push'
import { canOperate, setDraft, useSession, viewsOnly } from '../session'
import { space, type, useTheme } from '../theme'

// One group chat: its members over what they said, newest at the bottom, what they ask the user,
// and the composer.

const NO_POSTS: readonly DiscussionPost[] = []
const NO_DELIVERIES: readonly DiscussionDelivery[] = []

type Speaker = { name: string; agent: AgentKind; profileId: string | null; tag: string | null; left: boolean }

// A short role ("反对方") names a member's part where its seat does not.
const SHORT_ROLE = 8

function speakersOf(discussion: Discussion): Map<string, Speaker> {
  const speaker = (member: Discussion['members'][number], left: boolean): [string, Speaker] => [member.id, {
    name: member.name, agent: member.agent, profileId: member.profileId ?? null, left,
    tag: left ? null : memberSeat(discussion, member.id) ?? (member.role.length <= SHORT_ROLE ? member.role || null : null)
  }]
  return new Map([...discussion.formerMembers.map((member) => speaker(member, true)), ...discussion.members.map((member) => speaker(member, false))])
}

function closingTitle(discussion: Discussion, post: DiscussionPost): string | null {
  if (!closingPost(post)) return null
  if (discussion.format === 'research') return t('researchReportTitle')
  if (discussion.format === 'review') return post.verdict === 'pass' ? t('passedAll', { count: discussion.members.length - 1 }) : t('notPassedAll')
  return t('discussionSummary')
}

export function DiscussionScreen({ id }: { id: string }) {
  const discussion = useDiscussions((s) => s.discussions[id])
  const status = useSession((s) => s.status)
  const listed = useSession((s) => s.listsReady)
  const supported = useSession((s) => s.welcome?.features.includes('mobile-discussions') ?? false)
  const focused = useIsFocused()
  const [seen, setSeen] = useState(false)
  if (discussion && !seen) setSeen(true)
  // Deleted on the computer while it was open: the page leaves, and says why.
  const deleted = seen && !discussion && supported && status === 'online' && focused
  useEffect(() => {
    if (!deleted) return
    useSession.setState({ notice: t('discussionDeleted') })
    pop()
  }, [deleted])
  if (!discussion) {
    // Opened from a push, the group arrives once the computer is reached.
    return <Screen title={t('groupChat')} onBack={() => pop()}><Muted>{t(status === 'connecting' || (status === 'online' && !listed) ? 'connecting' : status === 'online' ? 'discussionGone' : 'offline')}</Muted></Screen>
  }
  return <DiscussionPage key={id} discussion={discussion} />
}

function DiscussionPage({ discussion }: { discussion: Discussion }) {
  const theme = useTheme()
  const { id } = discussion
  const known = useDiscussions((s) => s.posts[id])
  const deliveries = useDiscussions((s) => s.deliveries[id]) ?? NO_DELIVERIES
  const posts = known ?? NO_POSTS
  const online = useSession((s) => s.status === 'online')
  const locked = useSession((s) => s.locked)
  // A native stack keeps the screens below the top mounted; read and report only while shown.
  const shown = useIsFocused() && !locked
  const [reading, setReading] = useState<'reading' | 'read' | 'failed'>('reading')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!shown || !online) return
    let current = true
    setReading('reading')
    void loadPosts(id).then((read) => { if (current) setReading(read ? 'read' : 'failed') })
    return () => { current = false }
  }, [id, shown, online, attempt])
  const conversations = discussion.members.map((member) => member.conversationId).join(' ')
  useEffect(() => {
    if (!shown) return
    showingConversations(conversations.split(' '))
    return () => showingConversations([])
  }, [conversations, shown])

  const waiting = useWaitingMembers(discussion)
  const awaiting = useMemo(() => new Set(waiting.map((member) => member.id)), [waiting])
  const speakers = useMemo(() => speakersOf(discussion), [discussion])
  const blocks = useMemo(() => discussionBlocks(discussion, posts, deliveries).reverse(), [discussion, posts, deliveries])

  const list = useRef<FlatList<DiscussionBlock>>(null)
  const offset = useRef(0)
  const grows = useRef(0)
  // At the newest post, as the user's own scrolling left it: what the list moves by itself does not say.
  const following = useRef(true)
  // Kept here, as a row scrolled far away is unmounted.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set())
  const openPost = useCallback((post: string, by: number) => {
    grows.current = by
    following.current = false
    setOpened((current) => new Set(current).add(post))
  }, [])
  const foldPost = useCallback((post: string) => setOpened((current) => new Set([...current].filter((each) => each !== post))), [])
  // The list grows upwards: without this an opened post would show its end, not go on from the cut.
  const settle = () => {
    if (grows.current === 0) {
      if (following.current) list.current?.scrollToOffset({ offset: 0, animated: false })
      return
    }
    list.current?.scrollToOffset({ offset: offset.current + grows.current, animated: false })
    grows.current = 0
  }
  const follow = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => { following.current = nativeEvent.contentOffset.y <= FOLLOW }
  // What the user says is seen going out, wherever they were reading.
  const lastSent = deliveries.at(-1)?.ref
  useEffect(() => {
    if (!lastSent) return
    following.current = true
    list.current?.scrollToOffset({ offset: 0, animated: false })
  }, [lastSent])

  const retry = useCallback((ref: string) => retryDelivery(id, ref), [id])
  const putBack = useCallback((ref: string) => {
    const delivery = useDiscussions.getState().deliveries[id]?.find((each) => each.ref === ref)
    const held = useSession.getState().drafts[id]?.images ?? []
    if (!delivery) return
    const images = [...new Map([...held, ...delivery.images].map((image) => [image.id, image])).values()]
    if (images.length > DEFAULT_CHAT_IMAGES) {
      useSession.setState({ notice: t('restoreImagesFull') })
      return
    }
    const text = [useSession.getState().drafts[id]?.text, delivery.text].filter(Boolean).join('\n')
    if (text.length > MAX_DISCUSSION_TEXT) {
      useSession.setState({ notice: t('discussionTextLimit', { count: MAX_DISCUSSION_TEXT }) })
      return
    }
    if (takeDelivery(id, ref)) setDraft(id, (draft) => ({ ...draft, text, images }))
  }, [id])

  const composer = useRef<DiscussionComposerHandle>(null)
  const [membersOpen, setMembersOpen] = useState(false)
  const archived = discussion.archivedAt !== null
  const speaks = canOperate() && !archived
  const docked = waiting.length > 0 && shown && online
  const settled = online && reading === 'read'

  const block = ({ item }: { item: DiscussionBlock }) => {
    switch (item.kind) {
      case 'topic': return (
        <UserPost discussionId={id} postId={discussion.openingAttachments?.postId ?? null} text={discussion.topic}
          images={discussion.openingAttachments?.images} files={discussion.openingAttachments?.files} />
      )
      case 'line': return <DiscussionLine text={item.text} />
      case 'user': return <UserPost discussionId={id} postId={item.post.id} text={item.post.text} images={item.post.images} files={item.post.files} />
      case 'delivery': return <DeliveryPost discussionId={id} delivery={item.delivery} online={settled} onRetry={retry} onPutBack={putBack} />
      case 'member': {
        const { post } = item
        const speaker = post.memberId ? speakers.get(post.memberId) : undefined
        return (
          <MemberPost post={post} name={speaker?.name ?? t('removedMember')} agent={speaker?.agent ?? null} profileId={speaker?.profileId ?? null}
            tag={speaker?.tag ?? null} left={speaker?.left ?? false} awaiting={post.state === 'pending' && post.memberId !== null && awaiting.has(post.memberId)}
            title={closingTitle(discussion, post)} open={opened.has(post.id)} onOpen={openPost} onFold={foldPost} />
        )
      }
    }
  }
  const title = discussion.title || t('untitled')
  return (
    <Screen title={title} scroll={false}
      bar={<ChatBar title={title}
        subtitle={<Text style={[type.meta, { color: theme.text3 }]} numberOfLines={1}>{formatName(discussion.format)} · {discussionProgress(discussion)}</Text>}
        actions={[{ icon: Users, label: t('members'), onPress: () => setMembersOpen(true) }]} />}
    >
      <KeyboardLift>
        <MemberStrip discussion={discussion} posts={posts} onPress={(member) => { if (speaks) composer.current?.mention(member.name); else setMembersOpen(true) }} />
        <StepLine discussion={discussion} posts={posts} />
        <View style={styles.region}>
          <FlatList
            ref={list}
            inverted
            style={styles.list}
            keyboardDismissMode={DRAG_DISMISSES_KEYBOARD}
            keyboardShouldPersistTaps="handled"
            data={blocks}
            keyExtractor={(each) => each.key}
            renderItem={({ item }) => <View style={styles.row}>{block({ item })}</View>}
            initialNumToRender={10}
            maxToRenderPerBatch={8}
            windowSize={9}
            contentContainerStyle={styles.content}
            // Read above, a new post leaves the page where it is; at the newest, the list follows.
            maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: FOLLOW }}
            scrollEventThrottle={32}
            onScroll={({ nativeEvent }) => { offset.current = nativeEvent.contentOffset.y }}
            onScrollBeginDrag={() => { following.current = false }}
            onScrollEndDrag={follow}
            onMomentumScrollEnd={follow}
            onContentSizeChange={settle}
            ListHeaderComponent={known ? undefined : (
              <View style={styles.reading}>
                {!online ? <Muted center>{t('offline')}</Muted> : reading === 'failed' ? (
                  <>
                    <Muted center>{t('discussionLoadFailed')}</Muted>
                    <Button label={t('retry')} onPress={() => setAttempt((count) => count + 1)} />
                  </>
                ) : (
                  <>
                    <ActivityIndicator color={theme.textMuted} />
                    <Muted center>{t('discussionLoading')}</Muted>
                  </>
                )}
              </View>
            )}
          />
        </View>
        {docked ? <DiscussionRequests waiting={waiting} /> : null}
        {archived ? <Closed text={t('discussionArchived')} />
          : speaks ? <DiscussionComposer ref={composer} discussion={discussion} ready={online && known !== undefined} docked={docked} />
          : viewsOnly() ? <Closed text={docked ? null : t('viewOnly')} /> : null}
      </KeyboardLift>
      {membersOpen ? <MembersSheet discussion={discussion} posts={posts} onClose={() => setMembersOpen(false)} /> : null}
    </Screen>
  )
}

// In the composer's place, why nothing can be said; no words where a request above says it already.
function Closed({ text }: { text: string | null }) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  if (!text) return <View style={{ height: insets.bottom }} />
  return <View style={[styles.closed, { borderTopColor: theme.border, paddingBottom: Math.max(insets.bottom, space.lg) }]}><Muted center>{text}</Muted></View>
}

// How near the newest post still counts as being at it.
const FOLLOW = 80

const styles = StyleSheet.create({
  // The composer and a request size first, and the posts take what is left.
  region: { flex: 1, overflow: 'hidden' },
  list: { flex: 1 },
  content: { paddingHorizontal: space.lg, paddingVertical: space.md },
  row: { paddingVertical: space.sm },
  reading: { alignItems: 'center', gap: space.md, padding: space.xl },
  closed: { borderTopWidth: StyleSheet.hairlineWidth, padding: space.lg }
})
