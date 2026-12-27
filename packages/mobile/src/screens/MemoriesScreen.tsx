import { useEffect, useRef, useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import { NotebookText, RefreshCw, Trash2 } from 'lucide-react-native'
import type { AgentMemory } from '@antumi/protocol'
import { Button, EmptyState, IconButton, ListGroup, Muted, RowDivider, Screen, confirmTap } from '../components/ui'
import { t } from '../i18n'
import { afterAccept, afterRemove, memoryMeta, memorySections, replacesText } from '../memory-list'
import { pop } from '../navigation'
import { acceptMemory, memoriesSupported, removeMemory, useSession, viewsOnly, watchAgentMemories, type AgentMemoryList } from '../session'
import { space, type, useTheme } from '../theme'

// How long after an entry went the next may be accepted: the list has moved up under the finger,
// and the second tap of a double tap would land on its neighbour.
const SETTLE_MS = 500

// What a saved agent remembers: accepted or deleted here, written and edited on the computer.
export function MemoriesScreen({ id }: { id: string }) {
  const theme = useTheme()
  const profile = useSession((s) => s.agents?.find((each) => each.id === id))
  const online = useSession((s) => s.status === 'online')
  const welcome = useSession((s) => s.welcome)
  const operates = useSession((s) => s.status === 'online' && s.welcome?.access === 'operate')
  // Kept while the link is down, read-only, as every page keeps what it last read.
  const [list, setList] = useState<AgentMemoryList | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const movedAt = useRef(0)
  const supported = memoriesSupported(welcome)
  useEffect(() => {
    if (!online) return
    setProblem(null)
    return watchAgentMemories(id, (next) => { setList(next); setProblem(null) }, setProblem)
  }, [id, online, welcome, retry])
  const act = async (memory: AgentMemory, action: () => Promise<((current: AgentMemoryList) => AgentMemoryList) | null>) => {
    if (busy || Date.now() - movedAt.current < SETTLE_MS) return
    confirmTap()
    setBusy(memory.id)
    const change = await action()
    if (change) setList((current) => current && change(current))
    movedAt.current = Date.now()
    setBusy(null)
  }
  const accept = (memory: AgentMemory) => act(memory, async () => {
    const accepted = await acceptMemory(memory.id)
    return accepted && ((current) => afterAccept(current, memory, accepted))
  })
  const remove = (memory: AgentMemory) => Alert.alert(t('memoryDeleteConfirm'), memory.text, [
    { text: t('back'), style: 'cancel' },
    { text: t('delete'), style: 'destructive', onPress: () => void act(memory, async () => await removeMemory(memory.id) ? (current) => afterRemove(current, memory.id) : null) }
  ])
  const memories = list?.memories ?? []
  return (
    <Screen title={t('memories')} subtitle={profile?.name} onBack={() => pop()}
      actions={online && problem ? <IconButton icon={RefreshCw} label={t('retry')} onPress={() => setRetry((count) => count + 1)} /> : null}>
      {online && !supported ? <Muted>{t('memoriesUnsupported')}</Muted> : null}
      {problem ? <Text accessibilityRole="alert" style={[type.secondary, { color: theme.danger }]}>{problem}</Text>
        : online && supported && !list ? <Muted>{t('memoriesLoading')}</Muted> : null}
      {list && !list.enabled ? <Muted>{t('memoriesOff')}</Muted> : null}
      {list && memories.length === 0 ? <EmptyState icon={NotebookText} title={t('memoriesNone')} body={t('memoriesNoneHint')} /> : null}
      {memorySections(memories).map((section) => (
        <ListGroup key={section.key} title={section.title} count={section.memories.length} footer={section.note}>
          {section.memories.map((memory) => {
            const waits = memory.status === 'pending'
            const replaces = replacesText(memories, memory)
            return (
              <View key={memory.id} style={styles.entry}>
                <RowDivider inset={14} />
                <Text selectable style={[type.secondary, { color: theme.text }]}>{memory.text}</Text>
                {replaces ? <Text style={[type.caption, { color: theme.waiting }]}>{replaces}</Text> : null}
                {memory.quote ? <Text style={[type.caption, { color: theme.textMuted }]}>{t('memoryQuote', { text: memory.quote })}</Text> : null}
                <View style={styles.foot}>
                  <Text style={[type.meta, styles.meta, { color: theme.text3 }]} numberOfLines={1}>{memoryMeta(memories, memory)}</Text>
                  {operates ? <IconButton icon={Trash2} label={`${t('delete')} · ${memory.text}`} disabled={busy !== null} onPress={() => remove(memory)} /> : null}
                  {operates && waits ? <Button label={t('memoryAccept')} busy={busy === memory.id} disabled={busy !== null && busy !== memory.id} onPress={() => void accept(memory)} /> : null}
                </View>
              </View>
            )
          })}
        </ListGroup>
      ))}
      {online && viewsOnly() && memories.length > 0 ? <Muted>{t('viewOnly')}</Muted> : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  entry: { gap: space.xs, paddingHorizontal: 14, paddingVertical: space.md },
  foot: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 36 },
  meta: { flex: 1 }
})
