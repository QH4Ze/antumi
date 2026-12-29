import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { FileText } from 'lucide-react-native'
import type { DiscussionTextFile } from '@antumi/protocol'
import { readDiscussionText } from '../discussions'
import { laidOutAsMarkdown } from '../document-layout'
import { t } from '../i18n'
import { useSession } from '../session'
import { textPages } from '../text-pages'
import { radius, space, type, useTheme } from '../theme'
import { Markdown } from './markdown'
import { Sheet } from './sheet'
import { Muted, tap } from './ui'

// A text file sent in a group chat: a card in the post, which opens a sheet that reads it from the
// computer.

export function DiscussionFileCard({ discussionId, postId, file }: { discussionId: string; postId: string; file: DiscussionTextFile }) {
  const theme = useTheme()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={file.name} onPress={() => { tap(); setOpen(true) }}
        style={({ pressed }) => [styles.card, { backgroundColor: theme.raised, borderColor: theme.border, opacity: pressed ? 0.7 : 1 }]}>
        <View style={[styles.icon, { backgroundColor: theme.surface }]}><FileText size={16} color={theme.textMuted} /></View>
        <View style={styles.flex}>
          <Text style={[type.secondary, { color: theme.text }]} numberOfLines={1}>{file.name}</Text>
          <Text style={[type.caption, { color: theme.textMuted }]}>{t('textFile')}</Text>
        </View>
      </Pressable>
      {open ? <TextFileSheet discussionId={discussionId} postId={postId} file={file} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

function TextFileSheet({ discussionId, postId, file, onClose }: { discussionId: string; postId: string; file: DiscussionTextFile; onClose: () => void }) {
  const theme = useTheme()
  const online = useSession((s) => s.status === 'online')
  const [read, setRead] = useState<{ text: string; cut: boolean } | 'failed' | null>(null)
  useEffect(() => {
    // What was read stays through a dropped link; a read that failed is tried again on the next.
    if (read !== null && read !== 'failed') return
    if (!online) { setRead('failed'); return }
    let current = true
    setRead(null)
    void readDiscussionText(discussionId, postId, file).then((result) => { if (current) setRead(result ?? 'failed') })
    return () => { current = false }
  }, [discussionId, postId, file, online])
  const shown = read !== null && read !== 'failed' ? read : null
  // A Markdown file cut short may end inside a table or a fence, so it is shown as it is written.
  const markdown = shown !== null && !shown.cut && laidOutAsMarkdown(file.name, shown.text)
  const pages = useMemo(() => shown && !markdown ? textPages(shown.text) : [], [shown, markdown])
  return (
    <Sheet title={file.name} onClose={onClose}>
      {read === 'failed' ? <Muted center>{t('textFileFailed')}</Muted>
        : !shown ? <ActivityIndicator color={theme.textMuted} style={styles.loading} />
        : markdown ? <Markdown text={shown.text} />
        : <View>{pages.map((page, index) => <Text key={index} selectable style={[type.secondary, { color: theme.text }]}>{page}</Text>)}</View>}
      {shown?.cut ? <Muted center>{t('textFileCut')}</Muted> : null}
    </Sheet>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  card: { width: 220, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: space.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.control, padding: space.sm },
  icon: { width: 30, height: 30, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  loading: { padding: space.xl }
})
