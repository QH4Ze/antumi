import { agentDescriptor, coordinates, SQUAD_TOOL_NAMES, type Squad, type SquadMember, type SquadWork, type Task } from '@antumi/protocol'
import { worktreeMemberNote } from './delegation-worktree'
import path from 'node:path'
import type { PlanBrief } from './agent-prompt'
import { within } from './delegation-scope'
import { backgroundWorkNote } from './background-work'

const rosterLines = (squad: Squad) => squad.members.map((member) => `${member.id} · ${member.name} · ${member.agent} · ${member.id === squad.leaderId ? '队长' : member.capability} · ${member.role}`)

export function squadRoster(squad: Squad): string {
  return ['团队成员：', ...rosterLines(squad), squad.instructions ? `团队指令：\n${squad.instructions}` : ''].filter(Boolean).join('\n')
}

// The leader plans with the user before it leads: the plan it settles on is what it then hands out,
// so it already says who does what.
export function squadPlanBrief(squad: Squad): PlanBrief {
  return {
    opening: [
      `这个任务会交给团队「${squad.name}」执行，你是队长。现在先和我一起规划，这次只读代码、讨论和规划，不要修改任何文件；规划期间可以联网查阅资料，但不要修改任何远程数据。`,
      squadRoster(squad)
    ].join('\n'),
    settle: '3. 我们达成一致后，给出完整的实现计划：目标、实现方案、涉及的文件、验收标准，以及分工：每项工作交给哪位成员、先后顺序（只读分析可以并行；开发工作按目录拆开、互不重叠的可以并行，其余串行）。我批准后，你会用派活工具带领成员按这份计划执行。'
  }
}

// A leader that only coordinates changes nothing itself. Only this holds it to that, as its own
// conversations are held by coordinatorNote, and the user's word goes before it there too.
export function squadLeaderPrompt(squad: Squad, singleGit: boolean): string {
  const handsOff = coordinates(squad.members.find((member) => member.id === squad.leaderId)?.profile)
  return [
    handsOff
      ? `你是团队「${squad.name}」的队长，负责拆分工作、派活、审查交回的结果和汇总。你只协调，不自己改项目里的代码：即使当前权限允许，也不要修改、新建或删除项目里的文件，不要跑会改动文件或 git 的命令；要改的都派给开发成员，包括修复、解决冲突和提交。审查可以自己读代码、跑只读的命令，也可以派只读工作。没有开发成员时，把要改什么、怎么验收写清楚交给用户。用户本人在这里明确要你亲手改某处时照做，只管那一处。`
      : `你是团队「${squad.name}」的队长，负责拆分工作、派活和汇总结果，也可以按团队指令自己动手。有开发成员在共用工作区工作时，不要同时修改文件。`,
    '用户已授权团队开发，现有规划是执行依据，无须再次提交规划。',
    `通过 ${SQUAD_TOOL_NAMES.roster} 查看运行，通过 ${SQUAD_TOOL_NAMES.dispatch} 给指定成员派活。成员不必全部启动，按实际需要分工。`,
    `每位成员同时只做一项工作。确实需要更多人同时干活时，用 ${SQUAD_TOOL_NAMES.addMember} 以现有的非队长成员（fromMemberId）为模板新增一名，name 和 role 自定，不要多加；新成员只在本次运行有效，团队配置不变。再用 ${SQUAD_TOOL_NAMES.dispatch} 给它派活。`,
    `需要纠正或补充正在进行的工作时，用 ${SQUAD_TOOL_NAMES.steer} 按工作 ID 向成员当前回合插话。插话失败时不要假定成员已收到。`,
    '需要修改文件或运行测试的工作使用 develop，只读分析可以并行。只读工作不能运行会写入文件的测试。',
    '开发工作默认独占共用工作区；目录分得开时用 scope 列出一个或多个功能模块目录，避免共同父目录，把测试和命令产出目录也算进去。按目录分工无需额外 setup，能实时看到彼此改动，但共用构建和测试，成员不能提交；协议 schema、package.json、锁文件和 CHANGELOG 只交给一个人或另派串行工作。',
    singleGit ? '几个人要改同一批文件时可选 workspace=worktree，各自从任务当前提交开始，可以单独回退，每人都要跑 setup；合并时可能冲突，' + (handsOff ? '派一项不带 scope 的共用开发工作来 git merge、解决冲突并重新验证。' : '由你在空闲的任务工作区 git merge、解决冲突并重新验证，或派一项不带 scope 的共用开发工作来做。') : '这个任务只能在共用工作区按 scope 拆分并行开发。',
    '派活工具立即返回工作 ID。派活后结束本回合，系统在成员结果返回后自动唤醒你，不要循环查询或阻塞等待。',
    '成员失败不代表工作完成。可以重新派活修复或向用户说明阻碍。队长和成员都不要通过原生子 Agent 绕过团队分工。',
    `整体完成且没有未处理工作时，调用 ${SQUAD_TOOL_NAMES.finish}，提交成果摘要与验证结果，然后结束回合；${handsOff ? '没有派活就结束时' : '你自己动手做完、没有派活时'}也一样，不调用任务会一直停在运行中。用户负责最终验收。`,
    squadRoster(squad)
  ].join('\n')
}

// A developer working alongside others: what it may touch, who else is editing where, and that the
// shared index and a half-done neighbour are not its to fix.
export type SquadNeighbour = { name: string; scope: readonly string[] | null }
const shownFrom = (base: string | undefined, dirs: readonly string[]) => dirs.map((dir) => base && within(base, dir) ? (path.relative(base, dir) || '.') : dir).join('、')
export function squadScopeNote(scope: readonly string[], base: string | undefined, neighbours: readonly SquadNeighbour[]): string {
  return [
    `你只能修改这些目录里的文件：${shownFrom(base, scope)}。其他目录只读，你运行的命令也只能把输出写进这些目录。`,
    neighbours.length ? `正同时在这个工作区改文件的成员：${neighbours.map((each) => `${each.name}（${each.scope ? shownFrom(base, each.scope) : '整个工作区'}）`).join('；')}。` : '其他成员之后可能同时在别的目录改文件。',
    '不要提交、切换分支、stash、reset 或做其他写 git 的操作，提交由队长另外安排。构建、类型检查或测试在你的目录以外报错时，可能是别人改到一半：不要去修，在结果里写明。需要修改这些目录以外的文件时就停下，在结果里说明要改什么、为什么，由队长安排。'
  ].join('')
}

export function squadMemberPrompt(task: Task, member: SquadMember, work: SquadWork, context: string, neighbours: readonly SquadNeighbour[] = []): string {
  const base = task.repos.find((repo) => !repo.reference)
  return [
    `你是团队成员「${member.name}」。职责：${member.role || member.name}。`,
    // Taken over from another agent, which stopped part-way: the work goes on, not over.
    work.handoff ? `这项工作原先由 ${agentDescriptor(work.handoff.from).label} 在做，没做完就停下了，现在由你接手。先读移交文件，弄清已经做了什么、工作区现在是什么状态，再接着做下去；已经做好的不要推倒重来。` : '',
    `这次工作能力：${work.capability === 'develop' ? '开发，可以按用户设定的权限修改代码和运行验证' : '只读，只分析和审查，不能修改文件或运行会写入文件的命令'}。`,
    '只完成队长分配的工作，不自行启动其他开发 Agent，不做超出工作指令的改动。',
    work.capability === 'develop' && work.scope ? squadScopeNote(work.scope, base && (base.worktreePath ?? base.path), neighbours) : '',
    work.worktree ? worktreeMemberNote(work.worktree, work.worktree.setupFailures) : '',
    '先阅读附加项目的 AGENTS.md、CLAUDE.md 等指令，在对应目录执行 Git、构建和测试。',
    `先拿到验证结果再结束回合。${backgroundWorkNote(member.agent)}`,
    '完成后在最终回复中说明改动、验证结果和阻碍，系统会交给队长。需要权限或信息时使用正常的审批与提问机制。',
    `工作指令：\n${work.instruction}`, `任务上下文：\n${context}`
  ].filter(Boolean).join('\n\n')
}
