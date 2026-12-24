import type {
  AgentKind, AgentProfile, CodeReviewDetail, CodeReviewDraftComment, CodeReviewListFilter,
  CodeReviewListResult, CodeReviewSide, CodeReviewSubmitEvent, CodeReviewSummary,
  Conversation, PullRequestRepo
} from '@antumi/protocol'
import { agentSupportsReadOnly, codeReviewKey, parseCodeReviewUrl } from '@antumi/protocol'
import type { CodeReviewStore } from './code-review-store'
import { type GitHubClient, GitHubError, pullRequestProblem } from './github-client'
import type { ProjectRegistry } from './project-registry'
import { pullRequestRemote } from './pull-request-remote'
import { Rejection } from './rejection'

const DIFF_BUDGET_BYTES = 60_000
const REPO_CACHE_MS = 2 * 60_000

export type CodeReviewConversations = {
  get(id: string): Conversation
  create(
    agent: AgentKind,
    projectPaths: readonly string[],
    allowBypass?: boolean,
    start?: {
      model?: string
      effort?: string
      modelProvider?: string
      profile?: AgentProfile
      readOnly?: boolean
      readOnlyByInstruction?: boolean
      unlisted?: boolean
      title?: string
      account?: string
      codeReviewKey?: string
    }
  ): Promise<Conversation>
  send(id: string, text: string, imageIds?: readonly string[], queue?: boolean, steer?: boolean): Promise<void>
  delete(id: string): Promise<void>
}

export type CodeReviewProfiles = {
  saved(id: string): AgentProfile | null
}

type Dependencies = {
  defaultAgent: () => AgentKind
  profiles?: CodeReviewProfiles | null
  resolveRemote?: (dir: string) => Promise<PullRequestRepo | null>
  now?: () => number
}

export function buildCodeReviewPrompt(detail: CodeReviewDetail, userPrompt: string, localRepoPath: string | null): string {
  const headerLines = [
    `你正在私下审查 Pull Request：#${detail.number} ${detail.title}`,
    `仓库：${detail.repo.owner}/${detail.repo.name}（${detail.headRef} -> ${detail.baseRef}，HEAD ${detail.headSha.slice(0, 10)}）`,
    `作者：@${detail.author.login} | 状态：${detail.state}${detail.draft ? ' (draft)' : ''} | 变更：+${detail.additions} -${detail.deletions}（${detail.changedFiles} 个文件）`
  ]
  if (localRepoPath) {
    headerLines.push(`本地只读参考目录：${localRepoPath}（注意：本地目录当前可能不在该 PR 分支或存在未提交修改，审查结论请严格以附带的 PR Diff 为准，本地目录仅用于查阅周围上下文代码）`)
  }
  if (detail.body.trim()) {
    headerLines.push('', '### PR 描述', detail.body.trim().slice(0, 6000))
  }
  headerLines.push('', '### 变更文件清单')
  for (const file of detail.files) {
    headerLines.push(`- ${file.filename} (${file.status}, +${file.additions} -${file.deletions})`)
  }
  if (detail.filesTruncated) headerLines.push('- （文件数量超过上限，部分文件未列出）')

  let usedBytes = 0
  const patchSections: string[] = []
  let omittedPatches = 0
  for (const file of detail.files) {
    if (!file.patch) continue
    const block = `--- ${file.previousFilename ?? file.filename}\n+++ ${file.filename}\n${file.patch}`
    const size = Buffer.byteLength(block, 'utf8')
    if (usedBytes + size > DIFF_BUDGET_BYTES) {
      omittedPatches++
      continue
    }
    patchSections.push(block)
    usedBytes += size
  }
  if (patchSections.length > 0) {
    headerLines.push('', '### PR Diff', '```diff', patchSections.join('\n\n'), '```')
  }
  if (omittedPatches > 0) {
    headerLines.push(`（另有 ${omittedPatches} 个文件的 Diff 因体积预算未展开，请优先聚焦上述核心差异）`)
  }

  headerLines.push(
    '',
    '### 输出要求',
    '1. 先用清晰简洁的中文总结本次 PR 的风险与建议（缺陷、回归、边界条件、并发/安全问题等）。',
    '2. 如果发现可定位到具体代码行的问题，请在回复末尾额外附带一个 JSON 围栏块，格式严格如下（side 为 "RIGHT" 表示新代码行号，"LEFT" 表示旧代码行号；line 为对应文件的真实行号）：',
    '```review-findings',
    '[{"path":"相对文件路径","line":42,"side":"RIGHT","severity":"high","title":"简短问题标题","comment":"可直接发到 PR 的审查建议"}]',
    '```',
    '',
    '### 用户审查指令',
    userPrompt.trim() || '私下审查此内容：查找缺陷和回归问题。'
  )
  return headerLines.join('\n')
}

export class CodeReviewService {
  private readonly now: () => number
  private readonly resolveRemote: (dir: string) => Promise<PullRequestRepo | null>
  private readonly detailCache = new Map<string, CodeReviewDetail>()
  private readonly repoCache = new Map<string, { repo: PullRequestRepo | null; at: number }>()

  constructor(
    private readonly store: CodeReviewStore,
    private readonly github: GitHubClient,
    private readonly projects: Pick<ProjectRegistry, 'recent'>,
    private readonly conversations: CodeReviewConversations,
    private readonly dependencies: Dependencies
  ) {
    this.now = dependencies.now ?? Date.now
    this.resolveRemote = dependencies.resolveRemote ?? ((dir) => pullRequestRemote(dir, null))
  }

  async list(options: { accountLogin?: string | null; filter?: CodeReviewListFilter; refresh?: boolean } = {}): Promise<CodeReviewListResult> {
    const pins = this.store.listPins()
    const pinMap = new Map(pins.map((pin) => [pin.key, pin]))
    const fetchedAt = this.now()
    try {
      const search = await this.github.searchPullRequests({ accountLogin: options.accountLogin, filter: options.filter })
      const byKey = new Map<string, CodeReviewSummary>()
      for (const item of search.items) {
        const pin = pinMap.get(item.key)
        const groups = pin && !item.groups.includes('pinned') ? ['pinned' as const, ...item.groups] : [...item.groups]
        const merged: CodeReviewSummary = { ...item, pinned: Boolean(pin), pinnedAt: pin?.pinnedAt ?? null, groups }
        byKey.set(item.key, merged)
        if (pin) this.store.updatePinSummary(item.key, merged)
      }
      for (const pin of pins) {
        if (!byKey.has(pin.key)) {
          byKey.set(pin.key, { ...pin.summary, pinned: true, pinnedAt: pin.pinnedAt, groups: ['pinned'] })
        }
      }
      return { account: search.account, accounts: search.accounts, items: [...byKey.values()], problem: null, fetchedAt }
    } catch (error) {
      return {
        account: null,
        accounts: [],
        items: pins.map((pin) => ({ ...pin.summary, pinned: true, pinnedAt: pin.pinnedAt, groups: ['pinned'] })),
        problem: pullRequestProblem(error),
        fetchedAt
      }
    }
  }

  async openUrl(url: string): Promise<CodeReviewDetail> {
    const parsed = parseCodeReviewUrl(url)
    if (!parsed) throw new Rejection('invalid-params', '无法识别 Pull Request 链接，请粘贴 GitHub PR 链接（如 https://github.com/owner/repo/pull/123）。')
    return this.get(parsed.repo, parsed.number, true)
  }

  async get(repo: PullRequestRepo, number: number, refresh = false): Promise<CodeReviewDetail> {
    if (repo.host !== 'github') throw new Rejection('invalid-params', '当前代码审查仅支持 GitHub Pull Request。')
    const key = codeReviewKey(repo, number)
    const cached = !refresh ? this.detailCache.get(key) : undefined
    if (cached && this.now() - cached.fetchedAt < 30_000) {
      return this.attachLocalState(cached)
    }
    const detail = await this.wrapHost(() => this.github.pullDetail(repo, number))
    const [checks, reviews, comments, filesResult, localRepoPaths] = await Promise.all([
      this.github.checks(repo, { headSha: detail.headSha }).catch(() => []),
      this.github.pullReviewsDetailed(repo, number).catch(() => []),
      this.github.pullCommentsDetailed(repo, number).catch(() => []),
      this.wrapHost(() => this.github.pullFiles(repo, number)),
      this.matchLocalRepos(repo)
    ])
    const pin = this.store.getPin(key)
    const full: CodeReviewDetail = this.attachLocalState({
      key,
      repo,
      number: detail.number,
      url: detail.url,
      title: detail.title,
      body: detail.body,
      state: detail.state,
      draft: detail.draft,
      author: detail.author,
      headRef: detail.headRef,
      headSha: detail.headSha,
      baseRef: detail.baseRef,
      baseSha: detail.baseSha,
      additions: detail.additions,
      deletions: detail.deletions,
      changedFiles: detail.changedFiles,
      mergeable: detail.mergeable,
      labels: detail.labels,
      requestedReviewers: detail.requestedReviewers,
      requestedTeams: detail.requestedTeams,
      reviews,
      comments,
      checks,
      files: filesResult.files,
      filesTruncated: filesResult.truncated,
      actingAccount: detail.actingAccount,
      localRepoPaths,
      createdAt: detail.createdAt,
      updatedAt: detail.updatedAt,
      pinned: Boolean(pin),
      pinnedAt: pin?.pinnedAt ?? null,
      groups: pin ? ['pinned'] : [],
      conversationId: null,
      conversationHeadSha: null,
      fetchedAt: this.now()
    })
    this.detailCache.set(key, full)
    if (pin) this.store.updatePinSummary(key, summaryOf(full))
    return full
  }

  pin(key: string, pinned: boolean, summary?: CodeReviewSummary): void {
    if (!pinned) {
      this.store.removePin(key)
      const cached = this.detailCache.get(key)
      if (cached) this.detailCache.set(key, { ...cached, pinned: false, pinnedAt: null, groups: cached.groups.filter((g) => g !== 'pinned') })
      return
    }
    const target = summary ?? (this.detailCache.has(key) ? summaryOf(this.detailCache.get(key)!) : null)
    if (!target) throw new Rejection('invalid-params', '缺少置顶所需的 PR 摘要信息。')
    const saved = this.store.setPin(key, target)
    const cached = this.detailCache.get(key)
    if (cached) this.detailCache.set(key, { ...cached, pinned: true, pinnedAt: saved.pinnedAt, groups: cached.groups.includes('pinned') ? cached.groups : ['pinned', ...cached.groups] })
  }

  listDrafts(prKey: string): CodeReviewDraftComment[] {
    return this.store.listDrafts(prKey)
  }

  upsertDraft(fields: {
    id?: string
    prKey: string
    path: string
    side: CodeReviewSide
    line: number
    startLine?: number | null
    startSide?: CodeReviewSide | null
    body: string
    source?: 'user' | 'ai'
  }): CodeReviewDraftComment {
    return this.store.upsertDraft(fields)
  }

  deleteDraft(prKey: string, id: string): void {
    this.store.deleteDraft(prKey, id)
  }

  async submitReview(fields: {
    repo: PullRequestRepo
    number: number
    event: CodeReviewSubmitEvent
    body: string
    commitId: string
    draftIds: readonly string[]
  }): Promise<CodeReviewDetail> {
    if (fields.repo.host !== 'github') throw new Rejection('invalid-params', '当前代码审查仅支持 GitHub Pull Request。')
    const key = codeReviewKey(fields.repo, fields.number)
    const allDrafts = this.store.listDrafts(key)
    const idSet = new Set(fields.draftIds)
    const chosen = allDrafts.filter((draft) => idSet.has(draft.id))
    if (fields.event === 'COMMENT' && !fields.body.trim() && chosen.length === 0) {
      throw new Rejection('invalid-params', '提交评论评审时请填写评审内容或至少包含一条行内草稿。')
    }
    if (fields.event === 'REQUEST_CHANGES' && !fields.body.trim() && chosen.length === 0) {
      throw new Rejection('invalid-params', '请求更改时请填写评审说明或至少包含一条行内草稿。')
    }
    await this.wrapHost(() => this.github.createReview(fields.repo, fields.number, {
      commitId: fields.commitId,
      event: fields.event,
      body: fields.body,
      comments: chosen.map((draft) => ({
        path: draft.path,
        line: draft.line,
        side: draft.side,
        startLine: draft.startLine,
        startSide: draft.startSide,
        body: draft.body
      }))
    }))
    this.store.deleteDrafts(key, chosen.map((draft) => draft.id))
    return this.get(fields.repo, fields.number, true)
  }

  async replyComment(fields: {
    repo: PullRequestRepo
    number: number
    body: string
    inReplyToId?: string | null
  }): Promise<CodeReviewDetail> {
    if (fields.repo.host !== 'github') throw new Rejection('invalid-params', '当前代码审查仅支持 GitHub Pull Request。')
    if (fields.inReplyToId) {
      const match = /^(?:diff:)?(\d+)$/.exec(fields.inReplyToId)
      if (!match?.[1]) throw new Rejection('invalid-params', '无效的行内评论 ID。')
      await this.wrapHost(() => this.github.replyReviewComment(fields.repo, fields.number, Number(match[1]), fields.body))
    } else {
      await this.wrapHost(() => this.github.createIssueComment(fields.repo, fields.number, fields.body))
    }
    return this.get(fields.repo, fields.number, true)
  }

  async startChat(fields: {
    repo: PullRequestRepo
    number: number
    prompt: string
    agent?: AgentKind
    profileId?: string | null
    modelProvider?: string | null
    model?: string | null
    effort?: string | null
    account?: string | null
    localRepoPath?: string | null
    images?: readonly string[]
    reset?: boolean
  }): Promise<{ conversationId: string; headSha: string }> {
    const detail = await this.get(fields.repo, fields.number, false)
    const key = detail.key
    const existing = this.store.getChat(key)
    if (existing && !fields.reset) {
      try {
        this.conversations.get(existing.conversationId)
        await this.conversations.send(existing.conversationId, fields.prompt, fields.images ?? [], false, false)
        return { conversationId: existing.conversationId, headSha: existing.headSha }
      } catch {
        this.store.deleteChatByConversation(existing.conversationId)
      }
    }
    if (existing && fields.reset) {
      await this.conversations.delete(existing.conversationId).catch(() => {})
      this.store.deleteChatByConversation(existing.conversationId)
    }

    const profile = fields.profileId ? this.dependencies.profiles?.saved(fields.profileId) ?? undefined : undefined
    const agent = profile?.agent ?? fields.agent ?? this.dependencies.defaultAgent()
    const readOnlySupported = agentSupportsReadOnly(agent)
    const localRepo = fields.localRepoPath && detail.localRepoPaths.includes(fields.localRepoPath) ? fields.localRepoPath : null
    const created = await this.conversations.create(agent, localRepo ? [localRepo] : [], false, {
      ...(fields.model ? { model: fields.model } : {}),
      ...(fields.effort ? { effort: fields.effort } : {}),
      ...(fields.modelProvider ? { modelProvider: fields.modelProvider } : {}),
      ...(fields.account ? { account: fields.account } : {}),
      ...(profile ? { profile } : {}),
      readOnly: true,
      readOnlyByInstruction: !readOnlySupported,
      unlisted: true,
      title: `Review #${detail.number}: ${detail.title}`.slice(0, 120),
      codeReviewKey: key
    })
    this.store.setChat(key, created.id, detail.headSha)
    const promptText = buildCodeReviewPrompt(detail, fields.prompt, localRepo)
    await this.conversations.send(created.id, promptText, fields.images ?? [], false, false)
    const cached = this.detailCache.get(key)
    if (cached) this.detailCache.set(key, { ...cached, conversationId: created.id, conversationHeadSha: detail.headSha })
    return { conversationId: created.id, headSha: detail.headSha }
  }

  conversationDeleted(conversationId: string): void {
    this.store.deleteChatByConversation(conversationId)
    for (const [key, detail] of this.detailCache.entries()) {
      if (detail.conversationId === conversationId) {
        this.detailCache.set(key, { ...detail, conversationId: null, conversationHeadSha: null })
      }
    }
  }

  private async wrapHost<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (error) {
      if (error instanceof GitHubError) throw new Rejection(error.code, error.message)
      throw error
    }
  }

  private attachLocalState(detail: CodeReviewDetail): CodeReviewDetail {
    const pin = this.store.getPin(detail.key)
    const chat = this.store.getChat(detail.key)
    let conversationId: string | null = null
    let conversationHeadSha: string | null = null
    if (chat) {
      try {
        this.conversations.get(chat.conversationId)
        conversationId = chat.conversationId
        conversationHeadSha = chat.headSha
      } catch {
        this.store.deleteChatByConversation(chat.conversationId)
      }
    }
    return {
      ...detail,
      pinned: Boolean(pin),
      pinnedAt: pin?.pinnedAt ?? null,
      conversationId,
      conversationHeadSha
    }
  }

  private async matchLocalRepos(target: PullRequestRepo): Promise<string[]> {
    const recent = this.projects.recent()
    const now = this.now()
    const matches: string[] = []
    await Promise.all(recent.map(async (dir) => {
      const cached = this.repoCache.get(dir)
      let remote: PullRequestRepo | null
      if (cached && now - cached.at < REPO_CACHE_MS) {
        remote = cached.repo
      } else {
        remote = await this.resolveRemote(dir).catch(() => null)
        this.repoCache.set(dir, { repo: remote, at: now })
      }
      if (remote && remote.host === target.host && remote.owner.toLowerCase() === target.owner.toLowerCase() && remote.name.toLowerCase() === target.name.toLowerCase()) {
        matches.push(dir)
      }
    }))
    return matches
  }
}

function summaryOf(detail: CodeReviewDetail): CodeReviewSummary {
  return {
    key: detail.key,
    repo: detail.repo,
    number: detail.number,
    url: detail.url,
    title: detail.title,
    state: detail.state,
    draft: detail.draft,
    author: detail.author,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
    pinned: detail.pinned,
    pinnedAt: detail.pinnedAt,
    groups: detail.groups
  }
}
