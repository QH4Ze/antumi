import { useHostKey } from '../host-scope'
import { AgentCalls } from './AgentCalls'
import { useAgentCalls, useAgentCallsSupported } from '../agent-calls'
import { t } from '../i18n'
import { HelperPanel } from './HelperPanel'
import { useHelper, useHelperSupported, withHelperTab } from '../helper-conversations'
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { openTodoCount, type Conversation, type FolderChanges } from '@antumi/protocol'
import { pathShortener, usePlans } from '../chat-state'
import { refreshConversationRuleSnapshots, useCodingRulesEnabled, useConversationRuleSnapshots, useCore } from '../core-store'
import { clearInspectorFile, setConversationInspectorOpen, setConversationInspectorTab, showConversationPlan, showInspectorFile, useWindow } from '../window-store'
import { createDiffFileNavigation, flattenInspectorChanges } from '../diff-file-navigation'
import { changedFileIndex } from '../inspector-file'
import { usePreferences } from '../preferences'
import { summarizeConversationRules } from '../coding-rules-presentation'
import { RulesInspector } from './RulesInspector'
import { ProjectGroups, ProjectRow, useProjectHeads } from './BranchStatus'
import { ChatPlanView } from './ChatPlan'
import { ChangedFiles, CommitList, fetchFolderChanges, FileDiffView, GIT_TABS, InspectorPanel, useFocusCount } from './Inspector'
import { TodoPanel } from './TodoPanel'
import { useConversationTodos, useTodosShown } from '../conversation-todos'
import { projectName } from './ProjectPicker'
import { WireLogView } from './WireLogView'
import { DiffCommentConversation } from './DiffComments'
import { useSourceUpdateSummary } from '../source-updates'
import { SourceUpdatesPanel } from './SourceUpdatesPanel'
import { SourceWritebackPanel, useSourceWriteback } from './SourceWritebackPanel'

const GitInspector = lazy(() => import('./GitInspector').then((m) => ({ default: m.GitInspector })))

// Read again whenever the conversation changes (every agent turn and exit), the window regains
// focus, or the user refreshes. An older core without the method has nothing to show; nor does
// no conversation (null).
export function useFolderChanges(id: string | null, updatedAt: number, refreshCount: number): FolderChanges[] | null {
  const gitRevision = useCore((state) => state.gitRevision)
  const rpc = useCore((state) => state.rpc)
  const focusCount = useFocusCount()
  const [changes, setChanges] = useState<{ id: string; changes: FolderChanges[] } | null>(null)
  useEffect(() => {
    if (!rpc || id === null) return
    let current = true
    void fetchFolderChanges(rpc, id)
      .catch(() => [])
      .then((found) => {
        if (current) setChanges({ id, changes: found })
      })
    return () => {
      current = false
    }
  }, [rpc, id, updatedAt, focusCount, refreshCount, gitRevision])
  return changes?.id === id ? changes.changes : null
}

function ChangeList({ changes, onOpen }: { changes: FolderChanges[] | null; onOpen: (project: string, file: string) => void }) {
  const host = useHostKey()
  if (changes === null) return <p className="inspector-empty muted">{t('ConversationInspector.loadingChanges')}</p>
  const repos = changes.filter((folder) => folder.head !== null || folder.files.length > 0)
  if (repos.length === 0) return <p className="inspector-empty muted">{t('ConversationInspector.thisConversationSProjectIsNotInA')}</p>
  return (
    <div className="branch-status inspector-repos">
      <ProjectGroups items={repos}>
        {(folder, primary) => (
          <section key={folder.path} className="branch-status-project inspector-repo" data-primary={primary || undefined} aria-label={projectName(host, folder.path)}>
            <ProjectRow path={folder.path} branch={folder.branch} />
            {folder.commits === null
              ? <p className="inspector-row-empty">{t('ConversationInspector.noStartingCommitWasRecordedForThisConversation')}</p>
              : <CommitList commits={folder.commits} label={t('ConversationInspector.commitsInThisConversation')} />}
            <ChangedFiles label={t('ConversationInspector.uncommittedChanges')} files={folder.files} empty={t('ConversationInspector.noUncommittedChanges')} onOpen={(file) => onOpen(folder.path, file)} />
          </section>
        )}
      </ProjectGroups>
      <p className="branch-status-note">{t('ConversationInspector.youShareTheProjectDirectoryUncommittedChangesMay')}</p>
    </div>
  )
}

// Beside the transcript, opened by the user or by a plan the agent proposes. A conversation in
// Antumi's own folder has no changes of the user's to show, only its plans. With wire set, the
// raw traffic with its agent too (settings → 调试).
export function ConversationInspector({ conversation, widthRatio, onWidthRatioChange, wire = false, owner }: {
  conversation: Conversation
  owner?: ReactNode
  widthRatio: number
  onWidthRatioChange: (ratio: number) => void
  wire?: boolean
}) {
  const delegationSupported = useAgentCallsSupported(conversation)
  const { calls } = useAgentCalls(delegationSupported ? conversation.id : null)
  const helperSupported = useHelperSupported(conversation)
  const helper = useHelper(helperSupported ? conversation.id : null)
  const rpc = useCore((state) => state.rpc)
  const wanted = useWindow((state) => state.conversationInspectorTab)
  const selectedPlan = useWindow((state) => state.conversationPlan)
  const plans = usePlans(conversation.id)
  const todosShown = useTodosShown()
  const todos = useConversationTodos(todosShown ? conversation.id : null)
  const codingRulesEnabled = useCodingRulesEnabled()
  const ruleSnapshots = useConversationRuleSnapshots(codingRulesEnabled ? conversation.id : null)
  const rulesSummary = summarizeConversationRules(ruleSnapshots, Boolean(conversation.codingRulesDisabled))
  const sourceUpdates = useSourceUpdateSummary(conversation.source ? { kind: 'conversation', id: conversation.id } : null)
  const writeback = useSourceWriteback(conversation.source && !conversation.taskId ? { kind: 'conversation', id: conversation.id } : null)
  const tabs = withHelperTab([...(calls?.length ? ['delegation' as const] : []),...(conversation.projectPaths.length > 0 ? GIT_TABS : []), ...(sourceUpdates || writeback ? ['source' as const] : []), ...(plans.length > 0 ? ['plan' as const] : []), ...(todosShown ? ['todos' as const] : []), ...(codingRulesEnabled && rulesSummary.visible ? ['rules' as const] : []), ...(wire ? ['wire' as const] : [])], helperSupported, helper)
  const tab = tabs.includes(wanted) ? wanted : (tabs[0] ?? 'changes')
  const [refreshCount, setRefreshCount] = useState(0)
  const [gitMaximized, setGitMaximized] = useState(false)
  useEffect(() => { setGitMaximized(false) }, [wanted, conversation.id])

  const selected = useWindow((state) => state.inspectorFile?.kind === 'conversation' && state.inspectorFile.id === conversation.id ? state.inspectorFile : null)
  const changedFilesView = usePreferences((state) => state.changedFilesView)
  const changes = useFolderChanges(conversation.id, conversation.updatedAt, refreshCount)
  const heads = useProjectHeads({ kind: 'conversation', id: conversation.id }, conversation.updatedAt, refreshCount)
  const fileCount = changes?.reduce((sum, folder) => sum + folder.files.length, 0) ?? 0
  const viewingDiff = selected !== null
  const orderedFiles = useMemo(() => {
    if (!viewingDiff || !changes) return []
    const visibleFolders = changes.filter((folder) => folder.head !== null || folder.files.length > 0)
    return flattenInspectorChanges(visibleFolders.map((folder) => ({ project: folder.path, files: folder.files })), changedFilesView)
  }, [changes, changedFilesView, viewingDiff])
  const diffNavigation = useMemo(() => {
    if (!selected) return null
    return createDiffFileNavigation(
      orderedFiles,
      changedFileIndex(orderedFiles, selected, selected.project),
      (entry) => showInspectorFile('conversation', conversation.id, entry.project, entry.file)
    )
  }, [orderedFiles, selected, conversation.id])
  return (
    <InspectorPanel
      label={t('ConversationInspector.conversationInspector')}
      owner={owner}
      maximized={tab === 'branch' && gitMaximized}
      ratio={widthRatio}
      onRatioChange={onWidthRatioChange}
      tabs={tabs}
      tab={tab}
      onTab={setConversationInspectorTab}
      helperAwaiting={helper?.chat?.turn === 'awaiting'}
      fileCount={fileCount}
      todoCount={openTodoCount(todos)}
      ruleCount={rulesSummary.appliedCount}
      sourceCount={sourceUpdates?.pending}
      sourceUnread={sourceUpdates?.unread}
      onRefresh={() => {
        setRefreshCount((count) => count + 1)
        if (codingRulesEnabled) refreshConversationRuleSnapshots(conversation.id)
      }}
      onClose={() => setConversationInspectorOpen(false)}
    >
      <DiffCommentConversation.Provider value={conversation.id}>
        {tab === 'helper' ? (
          <HelperPanel key={conversation.id} parent={conversation} />
        ) : tab === 'delegation' && conversation ? (
          <AgentCalls key={conversation.id} conversation={conversation} />
        ) : tab === 'source' ? (
          <>
            <SourceWritebackPanel key={`writeback-${conversation.id}`} target={{ kind: 'conversation', id: conversation.id }} />
            <SourceUpdatesPanel key={conversation.id} target={{ kind: 'conversation', id: conversation.id }} inspector />
          </>
        ) : tab === 'todos' ? (
          <TodoPanel conversationId={conversation.id} />
        ) : tab === 'rules' ? (
          <RulesInspector conversation={conversation} />
        ) : tab === 'wire' ? (
          <WireLogView conversationId={conversation.id} />
        ) : tab === 'plan' ? (
          <ChatPlanView conversationId={conversation.id} plans={plans} selected={selectedPlan} onSelect={showConversationPlan} />
        ) : tab === 'branch' ? (
          <Suspense fallback={null}>
            <GitInspector target={{ kind: 'conversation', id: conversation.id }} heads={heads} updatedAt={conversation.updatedAt} refresh={refreshCount} maximized={gitMaximized} onMaximize={() => setGitMaximized((value) => !value)} />
          </Suspense>
        ) : selected && rpc ? (
          <FileDiffView
            file={pathShortener([selected.project])(selected.file)}
            loadKey={`${conversation.id}\0${selected.project}\0${selected.file}\0${selected.revision}\0${refreshCount}`}
            commentKey={`conversation:${conversation.id}\0${selected.project}\0${selected.file}`}
            load={() => rpc.call('conversations.diff', { id: conversation.id, project: selected.project, file: selected.file })}
            onBack={clearInspectorFile}
            edit={selected.edit}
            navigation={diffNavigation}
            withoutGit={heads.some((head) => head.path === selected.project && head.branch === null)}
          />
        ) : (
          <ChangeList changes={changes} onOpen={(project, file) => showInspectorFile('conversation', conversation.id, project, file)} />
        )}
      </DiffCommentConversation.Provider>
    </InspectorPanel>
  )
}
