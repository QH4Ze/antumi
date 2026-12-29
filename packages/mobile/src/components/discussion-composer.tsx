import { useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ArrowUp, Plus, Square, Users } from 'lucide-react-native'
import { EVERYONE, DEFAULT_CHAT_IMAGES, MAX_DISCUSSION_TEXT, mentionChoices, mentionedMembers, mentionQuery, type Discussion } from '@antumi/protocol'
import { composerAction, composerShape, draftEmpty } from '../composer-state'
import { canStop, composerPlaceholder, discussionControls, mentionBlock, placeMention } from '../discussion-controls'
import { controlDiscussion, postToDiscussion } from '../discussions'
import { t } from '../i18n'
import { EMPTY_DRAFT, setDraft, setDraftText, useSession } from '../session'
import { radius, space, type, useTheme } from '../theme'
import { AttachmentStrip, useAttachmentPicker } from './attachment-picker'
import { composerBox } from './composer-box'
import { MemberMark } from './discussion-members'
import { Chip, ScreenFooter, confirmTap, tap, useKeyboardCovers } from './ui'

// Speaking in a group chat, in the chat composer's shape: words and pictures, @ to have members
// answer now, and what else the user can do with the discussion as it stands.

export type DiscussionComposerHandle = { mention: (name: string) => void }

// ready: the posts are in and the computer is reached, so a message can go.
// docked: a request is shown above, which the chips make room for.
export function DiscussionComposer({ discussion, ready, docked, ref }: { discussion: Discussion; ready: boolean; docked: boolean; ref: Ref<DiscussionComposerHandle> }) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const keyboardOpen = useKeyboardCovers()
  const { id } = discussion
  const { text, images } = useSession((s) => s.drafts[id]) ?? EMPTY_DRAFT
  const input = useRef<React.ComponentRef<typeof TextInput>>(null)
  const [focused, setFocused] = useState(false)
  // Null while a range is selected.
  const [caret, setCaret] = useState<number | null>(text.length)
  const [acting, setActing] = useState(false)
  const picker = useAttachmentPicker({
    images: {
      count: () => useSession.getState().drafts[id]?.images.length ?? 0, max: DEFAULT_CHAT_IMAGES,
      add: ({ id: image, width, height }) => setDraft(id, (draft) => draft.images.length >= DEFAULT_CHAT_IMAGES || draft.images.some((each) => each.id === image)
        ? draft : { ...draft, images: [...draft.images, { id: image, width, height }] })
    }
  })
  const { uploading } = picker
  const place = (from: number, to: number, name: string) => {
    const current = useSession.getState().drafts[id]?.text ?? ''
    const placed = placeMention(current, Math.min(from, current.length), Math.min(to, current.length), name)
    setDraftText(id, placed.text)
    setCaret(placed.caret)
    input.current?.focus()
    // Once the field holds the new text, else the caret is clamped to the old one's end.
    requestAnimationFrame(() => input.current?.setSelection(placed.caret, placed.caret))
  }
  useImperativeHandle(ref, () => ({ mention: (name) => { const at = caret ?? text.length; place(at, at, name) } }))
  const draft = { text, images: images.length, files: 0, uploading }
  const pill = composerShape(draft, focused) === 'pill'
  const stop = composerAction(draft, canStop(discussion)) === 'stop'
  const blocked = mentionBlock(discussion, text)
  const canSend = ready && !draftEmpty(draft) && !uploading && blocked === null
  const query = focused && caret !== null ? mentionQuery(text, caret) : null
  const choices = query ? mentionChoices(discussion.members, query.query) : []
  const controls = docked ? [] : discussionControls(discussion)
  const send = () => {
    if (picker.busy()) return
    const said = text.trim()
    if (!postToDiscussion(id, { text: said, images, mentions: mentionedMembers(said, discussion.members) })) return
    tap()
    setDraft(id, () => EMPTY_DRAFT)
    setCaret(0)
  }
  const control = async (action: Parameters<typeof controlDiscussion>[1]) => {
    setActing(true)
    await controlDiscussion(id, action)
    setActing(false)
  }
  const plus = (
    <Pressable key="plus" accessibilityRole="button" accessibilityLabel={t('addImage')} disabled={uploading} hitSlop={4} onPress={() => { tap(); picker.open() }}
      style={({ pressed }) => [composerBox.round, { opacity: uploading ? 0.5 : pressed ? 0.6 : 1 }]}>
      <Plus size={20} color={theme.textMuted} strokeWidth={1.9} />
    </Pressable>
  )
  const button = stop ? (
    <Pressable key="send" accessibilityRole="button" accessibilityLabel={t('interrupt')} disabled={acting} onPress={() => { confirmTap(); void control('stop') }}
      style={({ pressed }) => [composerBox.round, { backgroundColor: theme.raised, opacity: acting ? 0.5 : pressed ? 0.7 : 1 }]}>
      <Square size={12} color={theme.text} fill={theme.text} />
    </Pressable>
  ) : (
    <Pressable key="send" accessibilityRole="button" accessibilityLabel={t('send')} accessibilityState={{ disabled: !canSend }} disabled={!canSend} onPress={send}
      style={({ pressed }) => [composerBox.round, { backgroundColor: canSend ? theme.accent : theme.sunken, opacity: pressed ? 0.75 : 1 }]}>
      <ArrowUp size={19} color={canSend ? theme.accentText : theme.text3} strokeWidth={2.4} />
    </Pressable>
  )
  return (
    <ScreenFooter style={[composerBox.composerWrap, { paddingBottom: keyboardOpen ? space.sm : Math.max(insets.bottom, space.sm) }]}>
      {query && choices.length > 0 ? (
        <ScrollView keyboardShouldPersistTaps="always" nestedScrollEnabled style={[styles.menu, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          {choices.map((choice) => {
            const everyone = choice === EVERYONE
            const name = everyone ? EVERYONE : choice.name
            return (
              <Pressable key={everyone ? 'everyone' : choice.id} accessibilityRole="button" onPress={() => { tap(); place(query.start, caret ?? text.length, name) }}
                style={({ pressed }) => [styles.choice, { backgroundColor: pressed ? theme.press : 'transparent' }]}>
                {everyone ? <View style={[styles.everyone, { backgroundColor: theme.raised }]}><Users size={14} color={theme.textMuted} /></View>
                  : <MemberMark agent={choice.agent} profileId={choice.profileId} size={28} />}
                <View style={styles.flex}>
                  <Text style={[type.rowTitle, { color: theme.text }]} numberOfLines={1}>{everyone ? t('everyone') : name}</Text>
                  {everyone ? <Text style={[type.meta, { color: theme.text3 }]} numberOfLines={1}>{t('askEveryone')}</Text>
                    : choice.status !== 'idle' ? <Text style={[type.meta, { color: theme.text3 }]} numberOfLines={1}>{t(choice.status === 'awaiting' ? 'needsApproval' : 'speaking')}</Text> : null}
                </View>
              </Pressable>
            )
          })}
        </ScrollView>
      ) : controls.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.controls} contentContainerStyle={styles.controlsContent}>
          {controls.map(({ action, label }) => <Chip key={action} shrink={false} value={label} disabled={acting || !ready} onPress={() => void control(action)} />)}
        </ScrollView>
      ) : null}
      {/* Keys keep the field the same element as the pill grows into the box, so it keeps focus. */}
      <View style={[pill ? composerBox.pill : composerBox.box, { backgroundColor: theme.composer, borderColor: pill ? theme.border : theme.borderStrong }]}>
        {pill ? plus : null}
        {!pill && (images.length > 0 || uploading) ? (
          <AttachmentStrip key="attachments" images={images} files={[]} uploading={uploading} onRemoveFile={() => {}}
            onRemoveImage={(image) => setDraft(id, (current) => ({ ...current, images: current.images.filter((each) => each.id !== image) }))} />
        ) : null}
        <TextInput key="input" ref={input} style={[type.body, pill ? composerBox.pillInput : composerBox.input, { color: theme.text }]}
          placeholder={composerPlaceholder(discussion)} placeholderTextColor={theme.text3} accessibilityLabel={composerPlaceholder(discussion)}
          value={text} onChangeText={(next) => setDraftText(id, next)} maxLength={MAX_DISCUSSION_TEXT} multiline
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onSelectionChange={({ nativeEvent: { selection } }) => setCaret(selection.start === selection.end ? selection.end : null)} />
        {pill ? button : (
          <View key="actions" style={composerBox.actionRow}>
            {plus}
            <View style={styles.flex}>{blocked ? <Text accessibilityLiveRegion="polite" style={[type.meta, { color: theme.waiting }]} numberOfLines={2}>{blocked}</Text> : null}</View>
            {button}
          </View>
        )}
      </View>
      {picker.sheet}
    </ScreenFooter>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  menu: { maxHeight: 220, flexGrow: 0, borderRadius: radius.group, borderWidth: StyleSheet.hairlineWidth, marginBottom: space.sm },
  choice: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44, paddingHorizontal: space.md, paddingVertical: 6 },
  everyone: { width: 28, height: 28, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  controls: { flexGrow: 0, marginHorizontal: -space.md },
  controlsContent: { gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.sm }
})
