import path from 'node:path'
import { realpath } from 'node:fs/promises'
import { setImmediate } from 'node:timers/promises'
import type { ChatItem, SquadWork, Task } from '@antumi/protocol'
import type { ConversationService } from './conversation-service'
import { realOrPlanned, within } from './delegation-scope'
import { execFileAsync } from './hidden-exec'
import { gitTopLevel } from './workspace'

const MAX_FILES = 200
// Keep the file list within the leader's bounded result message, even for long filenames.
const MAX_PATH_CHARS = 12_000
// Enough to show a member strayed, without crowding its own result out of that message.
const MAX_OUTSIDE = 20

// Porcelain v1 with -z keeps the exact filename. Splitting renames into a deletion and an
// addition lets Git apply the scope to either side of a move.
async function statusPaths(root: string, dirs: string[]): Promise<string[]> {
  const args = ['--no-optional-locks', '--literal-pathspecs', '-C', root, 'status', '--porcelain=v1', '--no-renames', '-z', '--untracked-files=all', '--', ...dirs]
  let output: string
  try {
    output = (await execFileAsync('git', args, { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 })).stdout
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && 'stdout' in error && typeof error.stdout === 'string')) throw error
    output = error.stdout.slice(0, error.stdout.lastIndexOf('\0') + 1)
  }
  return output.split('\0', MAX_FILES + 1).filter(Boolean).map((entry) => entry.slice(3))
}

function editPaths(item: ChatItem): string[] {
  if (item.kind !== 'tool' || item.status === 'failed' || item.status === 'denied') return []
  if (item.diffs.length) return item.diffs.map((diff) => diff.path)
  return ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(item.name) && item.title ? [item.title] : []
}

async function* conversationEdits(chats: Pick<ConversationService, 'chatPage'>, id: string) {
  let before: string | undefined
  let item: string | undefined
  do {
    const page = chats.chatPage(id, before, 200, item)
    for (const entry of page.items) yield* editPaths(entry)
    before = page.resume?.stage ?? page.before ?? undefined
    item = page.resume?.item
    if (before) await setImmediate()
  } while (before)
}

export async function squadChangedFiles(work: Pick<SquadWork, 'scope' | 'worktree' | 'conversationId'>, task: { repos: readonly Pick<Task['repos'][number], 'path' | 'worktreePath' | 'reference'>[] }, chats: Pick<ConversationService, 'chatPage'>) {
  const changedFiles: string[] = []
  const lines: string[] = []
  let chars = 0
  let truncated = false
  const repos = task.repos.filter((repo) => !repo.reference)
  const primary = repos[0]?.worktreePath ?? repos[0]?.path
  const roots = work.worktree ? [work.worktree.dir] : repos.map((repo) => repo.worktreePath ?? repo.path)
  for (const dir of roots) {
    const allowed = work.scope?.filter((scope) => within(dir, scope)) ?? [dir]
    if (!allowed.length) continue
    const files = new Set<string>()
    const add = (file: string) => {
      if (files.has(file)) return true
      if (changedFiles.length >= MAX_FILES || chars + file.length > MAX_PATH_CHARS) {
        truncated = true
        return false
      }
      files.add(file)
      changedFiles.push(file)
      chars += file.length
      return true
    }
    const root = await gitTopLevel(dir)
    let label = work.scope ? '负责目录里未提交的改动' : '工作区里未提交的改动'
    try {
      if (root) {
        // Git names its top level by real path; the scope may sit under a link to it (macOS /tmp).
        const real = await realpath(dir)
        const specs = allowed.map((scope) => path.relative(root, path.join(real, path.relative(dir, scope))) || '.')
        for (const file of await statusPaths(root, specs)) if (!add(file)) break
      } else if (work.worktree) {
        lines.push(`读不到独立工作区的 Git 状态：${dir}`)
        continue
      } else {
        label = '非 Git 项目中成员编辑工具涉及的文件'
        if (work.conversationId && primary) {
          for await (const entry of conversationEdits(chats, work.conversationId)) {
            const absolute = path.resolve(primary, entry)
            if (allowed.some((scope) => within(scope, absolute)) && !add(path.relative(dir, absolute))) break
          }
        }
      }
      const heading = roots.length > 1 ? `${label}（${dir}）` : label
      lines.push(`${heading}：${files.size ? '\n' + [...files].map((file) => '- ' + JSON.stringify(file)).join('\n') : root ? '无' : '聊天记录没有可识别的文件路径'}`)
    } catch {
      lines.push(`无法读取${root ? 'Git 状态' : '成员编辑记录'}：${dir}`)
    }
    if (truncated) break
  }
  if (truncated) lines.push(`文件列表已截断，列出前 ${changedFiles.length} 项。`)
  return { changedFiles, changedFilesTruncated: truncated, note: lines.join('\n') }
}

// The files a scoped developer's chat shows it editing outside its directories. Only its edit tools
// say whose a change in a shared checkout is; files its commands wrote are not known. One in no
// project of the task (a scratch file, the agent's own notes) is nobody's to clash over.
export async function squadOutOfScope(work: Pick<SquadWork, 'capability' | 'scope' | 'conversationId'>, task: { repos: readonly Pick<Task['repos'][number], 'path' | 'worktreePath' | 'reference'>[] }, chats: Pick<ConversationService, 'chatPage'>): Promise<{ files: string[]; truncated: boolean }> {
  const files = new Set<string>()
  const repo = task.repos.find((each) => !each.reference)
  if (work.capability !== 'develop' || !work.scope?.length || !work.conversationId || !repo) return { files: [], truncated: false }
  const primary = repo.worktreePath ?? repo.path
  try {
    // An agent may name a file by its real path where the project sits under a link (macOS /tmp).
    const base = await realOrPlanned(primary)
    const scopes = await Promise.all(work.scope.map((dir) => realOrPlanned(dir)))
    const projects = await Promise.all(task.repos.flatMap((each) => each.worktreePath ? [each.worktreePath, each.path] : [each.path]).map((dir) => realOrPlanned(dir)))
    const seen = new Set<string>()
    for await (const entry of conversationEdits(chats, work.conversationId)) {
      const named = path.resolve(primary, entry)
      if (seen.has(named)) continue
      seen.add(named)
      const file = await realOrPlanned(named)
      if (scopes.some((dir) => within(dir, file)) || !projects.some((dir) => within(dir, file))) continue
      const shown = within(base, file) ? path.relative(base, file) : file
      if (files.size >= MAX_OUTSIDE && !files.has(shown)) return { files: [...files], truncated: true }
      files.add(shown)
    }
  } catch (error) {
    // Only a note on the result: a chat or path that cannot be read must not keep the work from ending.
    console.error('[antumi-core] checking a squad member\'s edits against its scope failed', error)
  }
  return { files: [...files], truncated: false }
}
