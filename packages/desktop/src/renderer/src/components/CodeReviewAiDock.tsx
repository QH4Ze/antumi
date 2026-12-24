import { useEffect, useMemo, useRef, useState } from 'react'
import {
  agentSupportsReadOnly,
  parseCodeReviewFindings,
  stripCodeReviewFindingsBlocks,
  type AgentKind,
  type ChatItem,
  type CodeReviewDetail,
  type CodeReviewDraftComment,
  type CodeReviewFinding,
  type TaskImage
} from '@antumi/protocol'
import { uploadImageFiles } from '../attachment-images'
import { useWatchedChat } from '../chat-watch'
import { useCore, useHostKey, usePerform } from '../core-store'
import { t } from '../i18n'
import { fitChatImage } from '../image-fit'
import { useInstalledAgents } from '../installed-agents'
import { AgentPicker } from './AgentPicker'
import { ChatMarkdown } from './ChatMarkdown'
import { ChatApprovalCard, ChatQuestionCard } from './ChatRequestCards'
import { projectName } from './ProjectPicker'
import { ArrowRightIcon, ChevronDownIcon, CloseIcon, PlusIcon, RefreshIcon, StopIcon } from './icons'

type Props = {
  detail: CodeReviewDetail
  drafts: readonly CodeReviewDraftComment[]
  onConversationChange: (conversationId: string, headSha: string) => void
  onAddFindingDraft: (finding: CodeReviewFinding) => Promise<void>
  onJumpToDiff: (path: string, line?: number) => void
}

export function CodeReviewAiDock({
  detail,
  drafts,
  onConversationChange,
  onAddFindingDraft,
  onJumpToDiff
}: Props) {
  const host = useHostKey()
  const perform = usePerform()
  const installed = useInstalledAgents()
  const modelProviders = useCore((s) => s.modelProviders)
  const [agent, setAgent] = useState<AgentKind | null>(() => installed[0] ?? 'codex')
  const [modelProvider, setModelProvider] = useState<string>('')
  const [localRepoPath, setLocalRepoPath] = useState<string | null>(() => detail.localRepoPaths[0] ?? null)
  const [prompt, setPrompt] = useState('')
  const [images, setImages] = useState<TaskImage[]>([])
  const [sending, setSending] = useState(false)
  const [panelOpen, setPanelOpen] = useState(Boolean(detail.conversationId))
  const [addedKeys, setAddedKeys] = useState<Set<string>>(() => new Set())
  const fileInputRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setLocalRepoPath(detail.localRepoPaths[0] ?? null)
    setPanelOpen(Boolean(detail.conversationId))
    setAddedKeys(new Set())
  }, [detail.key, detail.localRepoPaths, detail.conversationId])

  useEffect(() => {
    if (!agent && installed[0]) setAgent(installed[0])
  }, [agent, installed])

  const items = useWatchedChat(detail.conversationId)

  const running = useMemo(() => {
    const last = items.at(-1)
    if (!last) return false
    if (last.kind === 'assistant' || last.kind === 'reasoning') return last.streaming
    if (last.kind === 'tool') return last.status === 'running'
    if (last.kind === 'user') return true
    if (last.kind === 'approval' || last.kind === 'question') return last.resolution === null
    return false
  }, [items])

  const staleCommit = Boolean(detail.conversationId && detail.conversationHeadSha && detail.conversationHeadSha !== detail.headSha)
  const effectiveAgent = agent ?? installed[0] ?? 'codex'
  const readOnlyByInstruction = !agentSupportsReadOnly(effectiveAgent)

  const compatibleProviders = useMemo(
    () => modelProviders.filter((provider) => !provider.agents || provider.agents.includes(effectiveAgent)),
    [modelProviders, effectiveAgent]
  )

  const pendingApprovals = useMemo(
    () => items.filter((item): item is Extract<ChatItem, { kind: 'approval' }> => item.kind === 'approval' && item.resolution === null),
    [items]
  )
  const pendingQuestions = useMemo(
    () => items.filter((item): item is Extract<ChatItem, { kind: 'question' }> => item.kind === 'question' && item.resolution === null),
    [items]
  )
  const toolMap = useMemo(() => {
    const map = new Map<string, Extract<(typeof items)[number], { kind: 'tool' }>>()
    for (const item of items) {
      if (item.kind === 'tool') map.set(item.id, item)
    }
    return map
  }, [items])

  useEffect(() => {
    if (!panelOpen || !scrollRef.current) return
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [items.length, panelOpen])

  const findingKey = (finding: CodeReviewFinding) => `${finding.path}:${finding.side}:${finding.line}:${finding.title}`
  const isDraftPresent = (finding: CodeReviewFinding) =>
    addedKeys.has(findingKey(finding))
    || drafts.some((draft) => draft.path === finding.path && draft.line === finding.line && draft.side === finding.side && draft.body.includes(finding.comment.slice(0, 40)))

  const send = async (overridePrompt?: string, reset = false) => {
    const text = (overridePrompt ?? prompt).trim()
    if (!text && images.length === 0) return
    if (sending) return
    setSending(true)
    setPanelOpen(true)
    try {
      const result = await perform((rpc) => rpc.call('codeReview.startChat', {
        repo: detail.repo,
        number: detail.number,
        prompt: text,
        agent: effectiveAgent,
        ...(modelProvider ? { modelProvider } : {}),
        localRepoPath,
        ...(images.length > 0 ? { images: images.map((img) => img.id) } : {}),
        ...(reset ? { reset: true } : {})
      }))
      if (result) {
        onConversationChange(result.conversationId, result.headSha)
        if (!overridePrompt) setPrompt('')
        setImages([])
      }
    } finally {
      setSending(false)
    }
  }

  const stop = async () => {
    if (!detail.conversationId) return
    await perform((rpc) => rpc.call('conversations.interrupt', { id: detail.conversationId! }))
  }

  const attachFiles = async (fileList: FileList | null) => {
    if (!fileList) return
    const picked = Array.from(fileList).filter((file) => file.type.startsWith('image/'))
    if (picked.length === 0) return
    const uploaded = await uploadImageFiles(host, await Promise.all(picked.map(fitChatImage)))
    setImages((prev) => [...prev, ...uploaded])
  }

  const acceptDefault = () => {
    setPrompt(t('CodeReview.aiDefaultPrompt'))
  }

  return (
    <div className="cr-ai-dock">
      {detail.conversationId && !panelOpen && (
        <div className="cr-ai-collapsed-bar">
          <button type="button" className="cr-ai-toggle-pill" onClick={() => setPanelOpen(true)}>
            <span>{t('CodeReview.aiExpand')}</span>
            {running && <span className="cr-ai-pulse" aria-hidden="true" />}
          </button>
        </div>
      )}

      {detail.conversationId && panelOpen && (
        <section className="cr-ai-panel" aria-label={t('CodeReview.aiPanelTitle')}>
          <header className="cr-ai-panel-head">
            <span className="cr-ai-panel-title">
              {t('CodeReview.aiPanelTitle')}
              {running && <span className="cr-ai-status-text"> · {t('CodeReview.aiWorking')}</span>}
            </span>
            <div className="cr-ai-panel-actions">
              <button
                type="button"
                className="link-button"
                disabled={sending}
                onClick={() => void send(t('CodeReview.aiDefaultPrompt'), true)}
              >
                <RefreshIcon />
                <span>{t('CodeReview.aiReset')}</span>
              </button>
              <button
                type="button"
                className="tool-button"
                title={t('CodeReview.aiCollapse')}
                aria-label={t('CodeReview.aiCollapse')}
                onClick={() => setPanelOpen(false)}
              >
                <ChevronDownIcon />
              </button>
            </div>
          </header>

          {staleCommit && (
            <div className="cr-ai-stale-bar">
              <span>{t('CodeReview.aiStaleNotice')}</span>
              <button
                type="button"
                className="button"
                disabled={sending}
                onClick={() => void send(t('CodeReview.aiDefaultPrompt'), true)}
              >
                {t('CodeReview.aiReviewLatest')}
              </button>
            </div>
          )}

          <div ref={scrollRef} className="cr-ai-stream">
            {items.map((item) => {
              if (item.kind === 'user') {
                const display = extractUserDirective(item.text)
                if (!display) return null
                return (
                  <div key={item.id} className="cr-ai-msg cr-ai-msg-user">
                    <div className="cr-ai-user-bubble">{display}</div>
                  </div>
                )
              }
              if (item.kind === 'tool') {
                return (
                  <div key={item.id} className="cr-ai-tool-line" data-status={item.status}>
                    <span className="cr-ai-tool-name">{item.display?.name ?? item.name}</span>
                    <span className="cr-ai-tool-title mono">{item.description ?? item.title}</span>
                  </div>
                )
              }
              if (item.kind === 'assistant') {
                const findings = parseCodeReviewFindings(item.text)
                const clean = stripCodeReviewFindingsBlocks(item.text)
                return (
                  <div key={item.id} className="cr-ai-msg cr-ai-msg-assistant">
                    {clean && <ChatMarkdown text={clean} />}
                    {findings.length > 0 && (
                      <div className="cr-findings">
                        <div className="cr-findings-head">{t('CodeReview.aiFindingsHeading', { count: findings.length })}</div>
                        {findings.map((finding, idx) => {
                          const key = findingKey(finding)
                          const added = isDraftPresent(finding)
                          return (
                            <article key={`${item.id}:${idx}`} className="cr-finding-card" data-severity={finding.severity}>
                              <div className="cr-finding-top">
                                <span className="cr-finding-severity" data-severity={finding.severity}>{finding.severity}</span>
                                <strong className="cr-finding-title">{finding.title}</strong>
                                {staleCommit && <span className="cr-draft-pill">{t('CodeReview.aiOldCommitBadge')}</span>}
                              </div>
                              <button
                                type="button"
                                className="link-button cr-finding-loc mono"
                                onClick={() => onJumpToDiff(finding.path, finding.line)}
                              >
                                {finding.path}:{finding.line}
                              </button>
                              <p className="cr-finding-body">{finding.comment}</p>
                              <div className="cr-finding-actions">
                                <button
                                  type="button"
                                  className="button"
                                  onClick={() => onJumpToDiff(finding.path, finding.line)}
                                >
                                  {t('CodeReview.aiJumpDiff')}
                                </button>
                                <button
                                  type="button"
                                  className="button primary"
                                  disabled={added}
                                  onClick={() => {
                                    void onAddFindingDraft(finding).then(() => {
                                      setAddedKeys((prev) => new Set(prev).add(key))
                                    })
                                  }}
                                >
                                  {t(added ? 'CodeReview.aiDraftAdded' : 'CodeReview.aiToDraft')}
                                </button>
                              </div>
                            </article>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              }
              if (item.kind === 'turn' && item.error) {
                return <div key={item.id} className="cr-ai-error" role="alert">{item.error}</div>
              }
              return null
            })}

            {pendingApprovals.map((item) => (
              <div key={item.id} className="cr-ai-request">
                <ChatApprovalCard
                  conversationId={detail.conversationId!}
                  item={item}
                  tool={item.toolItemId ? toolMap.get(item.toolItemId) : undefined}
                  autoFocus={false}
                />
              </div>
            ))}
            {pendingQuestions.map((item) => (
              <div key={item.id} className="cr-ai-request">
                <ChatQuestionCard
                  conversationId={detail.conversationId!}
                  item={item}
                  autoFocus={false}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="cr-ai-composer">
        {images.length > 0 && (
          <div className="cr-ai-images">
            {images.map((img) => (
              <span key={img.id} className="cr-ai-image-chip">
                <span>{img.name}</span>
                <button type="button" className="tool-button" onClick={() => setImages((prev) => prev.filter((item) => item.id !== img.id))}>
                  <CloseIcon />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="cr-ai-input-wrap">
          <textarea
            className="cr-ai-textarea"
            rows={2}
            value={prompt}
            placeholder={t('CodeReview.aiPlaceholder')}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Tab' && prompt === '') {
                event.preventDefault()
                acceptDefault()
              } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void send(prompt.trim() || t('CodeReview.aiDefaultPrompt'))
              }
            }}
          />
          {prompt === '' && (
            <button type="button" className="cr-ai-tab-hint" onClick={acceptDefault}>
              {t('CodeReview.aiTabHint')}
            </button>
          )}
        </div>
        <div className="cr-ai-toolbar">
          <div className="cr-ai-toolbar-left">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(event) => {
                void attachFiles(event.target.files)
                event.target.value = ''
              }}
            />
            <button
              type="button"
              className="tool-button"
              title={t('CodeReview.addImage')}
              aria-label={t('CodeReview.addImage')}
              onClick={() => fileInputRef.current?.click()}
            >
              <PlusIcon />
            </button>

            <select
              className="cr-ai-context-select"
              aria-label={t('CodeReview.aiModeDiffOnly')}
              value={localRepoPath ?? ''}
              disabled={Boolean(detail.conversationId)}
              onChange={(event) => setLocalRepoPath(event.target.value || null)}
            >
              <option value="">{t('CodeReview.aiModeDiffOnly')}</option>
              {detail.localRepoPaths.map((dir) => (
                <option key={dir} value={dir}>{t('CodeReview.aiModeLocal', { name: projectName(host, dir) })}</option>
              ))}
            </select>

            {localRepoPath && readOnlyByInstruction && (
              <span className="cr-ai-ro-badge">{t('CodeReview.aiReadOnlyByInstruction')}</span>
            )}
          </div>

          <div className="cr-ai-toolbar-right">
            <AgentPicker agent={agent} locked={Boolean(detail.conversationId)} onChange={setAgent} />
            {compatibleProviders.length > 0 && !detail.conversationId && (
              <select
                className="cr-ai-context-select"
                value={modelProvider}
                onChange={(event) => setModelProvider(event.target.value)}
              >
                <option value="">Default</option>
                {compatibleProviders.map((provider) => (
                  <option key={provider.id} value={provider.id}>{provider.name}</option>
                ))}
              </select>
            )}
            {running ? (
              <button
                type="button"
                className="cr-ai-send-btn"
                data-stop
                title={t('CodeReview.aiStop')}
                aria-label={t('CodeReview.aiStop')}
                onClick={() => void stop()}
              >
                <StopIcon />
              </button>
            ) : (
              <button
                type="button"
                className="cr-ai-send-btn"
                disabled={sending}
                title={t('CodeReview.aiSend')}
                aria-label={t('CodeReview.aiSend')}
                onClick={() => void send(prompt.trim() || t('CodeReview.aiDefaultPrompt'))}
              >
                <ArrowRightIcon />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function extractUserDirective(raw: string): string {
  const marker = '\n### 用户审查指令\n'
  const idx = raw.lastIndexOf(marker)
  if (idx >= 0) return raw.slice(idx + marker.length).trim()
  return raw.trim()
}
