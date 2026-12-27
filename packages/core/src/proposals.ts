import {
  agentDescriptor, checkRoutineProfile, proposableKinds, proposalQuestion, routineProfileRun, routineReads,
  type AgentKind, type AgentProfile, type AgentProfileFields, type AntumiToolGroup, type ChatQuestion, type EditedProposal, type Proposal, type ProposalKind,
  type Routine, type RoutineFields, type RoutineHandoff, type RoutineSchedule, type RoutineTarget, type Squad, type UnattendedMode
} from '@antumi/protocol'
import type { MadeLink } from './agent-profile-store'
import { Rejection } from './rejection'

export type ProposalDeps = {
  // The services the user's own saves go through.
  profiles: { list(): AgentProfile[]; saved(id: string): AgentProfile | null; checkNew(fields: AgentProfileFields): void; save(fields: AgentProfileFields, id?: undefined, groupId?: undefined, options?: { link?: MadeLink }): AgentProfile }
  routines: { checkNew(fields: RoutineFields): void; create(fields: RoutineFields, link?: MadeLink): Routine }
  squad(id: string): Squad | null
  providerName(id: string): string | null
  // The groups of tools the user has off, and the mode unattended runs go in, as set now.
  toolsOff(): readonly AntumiToolGroup[]
  unattendedMode(): UnattendedMode
}

export type Made = { kind: 'agent'; profile: AgentProfile } | { kind: 'routine'; routine: Routine }

const MAX_LISTED = 20
const BRIEF_CHARS = 120
const WEEKDAYS = '日一二三四五六'

function when(schedule: RoutineSchedule): string {
  switch (schedule.kind) {
    case 'hourly': return `每 ${schedule.every} 小时，在第 ${schedule.minute ?? 0} 分`
    case 'daily': return `每天 ${schedule.time}`
    case 'weekdays': return `工作日 ${schedule.time}`
    case 'weekly': return `每周${schedule.days.map((day) => WEEKDAYS[day]).join('、')} ${schedule.time}`
    case 'cron': return `Cron ${schedule.expression}`
    case 'manual': return '只在手动点运行时'
  }
}

// What the user may be asked to make at an agent's word (UserQuestions keeps and answers it): looked
// over as a save would, told in words, and made by the services the user's own saves go through.
export class Proposals {
  constructor(private readonly deps: ProposalDeps) {}

  kinds(): ProposalKind[] {
    return proposableKinds(true, this.deps.toolsOff())
  }

  // Why it could not be made now, thrown.
  check(proposal: Proposal): void {
    if (proposal.kind === 'agent') return this.deps.profiles.checkNew(proposal.fields)
    // The user could not see on a card what a picture tells the agent.
    if (proposal.fields.target.images?.length) throw new Rejection('proposal-images', '提议里不能带图片，用文字写清楚；要图片的话用户可以在「先改再建」里自己加')
    try {
      this.deps.routines.checkNew(proposal.fields)
    } catch (error) {
      // An agent without the management tools may have no list to find the id in.
      if (!(error instanceof Rejection && error.reason === 'profile-not-found')) throw error
      const known = this.deps.profiles.list().filter((each) => checkRoutineProfile(each, { into: 'new' }) === null)
      throw new Rejection(error.reason, `${error.message}。${known.length ? `能跑定时任务的智能体：${known.slice(0, MAX_LISTED).map((each) => `${each.name}（${each.id}）`).join('、')}` : '用户还没有能跑定时任务的智能体'}`)
    }
  }

  // link: written in the same transaction, which it calls off by throwing.
  make(what: Proposal | EditedProposal, link: MadeLink): Made {
    return what.kind === 'agent' ? { kind: 'agent', profile: this.deps.profiles.save(what.fields, undefined, undefined, { link }) } : { kind: 'routine', routine: this.deps.routines.create(what.fields, link) }
  }

  // The question a client that draws no proposals shows, all of what would be made in its context.
  card(proposal: Proposal): { question: ChatQuestion; context: string } {
    const { lines, head, text } = proposal.kind === 'agent' ? this.agent(proposal.fields) : this.routine(proposal.fields)
    const flat = text.replace(/\s+/g, ' ')
    const brief = [...lines.slice(0, 3), ...(flat ? [`${head}：${flat.slice(0, BRIEF_CHARS)}${flat.length > BRIEF_CHARS ? `…（共 ${text.length} 字）` : ''}`] : [])].join('；')
    return { question: proposalQuestion(proposal, brief), context: `${proposal.reason}\n\n${lines.join('\n')}\n${head}：\n${text || '（没有写）'}` }
  }

  private runner(agent: AgentKind, { modelProvider, model, effort }: { modelProvider?: string | null; model?: string | null; effort?: string | null }): string {
    return [agentDescriptor(agent).label, modelProvider && (this.deps.providerName(modelProvider) ?? modelProvider), model, effort].filter(Boolean).join(' · ')
  }
  private profileName = (id: string) => `「${this.deps.profiles.saved(id)?.name ?? id}」`
  private squadName = (id: string) => `「${this.deps.squad(id)?.name ?? id}」`

  private agent(fields: Extract<Proposal, { kind: 'agent' }>['fields']): { lines: string[]; head: string; text: string } {
    const { skills, mcpServers, callableProfiles, callableSquads } = fields
    return {
      lines: [
        `外部智能体：${this.runner(fields.agent, fields)}`,
        fields.capability === 'develop' ? '可以改文件、运行命令' : '只读：工作指令里要求它只看不改',
        ...(fields.description ? [`用途：${fields.description}`] : []),
        ...(skills ? [`技能：${skills.map((each) => `${each.repo}/${each.skill}`).join('、') || '都不用'}`] : []),
        ...(mcpServers ? [`MCP：${mcpServers.join('、') || '都不用'}`] : []),
        ...(callableProfiles.length + callableSquads.length ? [`可以找别人帮忙：${[...callableProfiles.map(this.profileName), ...callableSquads.map(this.squadName)].join('、')}`] : []),
        ...(fields.inheritCodingRules === false ? ['不沿用编码规则'] : [])
      ],
      head: '工作指令', text: fields.instructions
    }
  }

  private routine({ schedule, target, enabled, conversationMode, handoff }: Extract<Proposal, { kind: 'routine' }>['fields']): { lines: string[]; head: string; text: string } {
    const home = target.kind === 'profile' && target.into === 'home'
    return {
      lines: [
        `什么时候：${when(schedule)}${enabled === false ? '（建好先不启用）' : ''}`,
        `交给：${target.kind === 'profile' ? `智能体${this.profileName(target.profileId)}` : target.agent === 'auto' ? '到时有额度的外部智能体' : this.runner(target.agent, target)}`,
        `没人看着时：${this.unattended(target)}`,
        `项目：${target.projectPaths.join('、') || (home ? '它的常驻会话所在的项目' : '不选项目')}`,
        `会话：${home ? '发到它的常驻会话' : conversationMode === 'reuse' ? '一直用同一条会话' : '每次新会话'}${target.kind === 'profile' && target.noteHome && !home ? '，结果抄送到它的常驻会话' : ''}`,
        ...(handoff ? [this.handoff(handoff)] : [])
      ],
      head: '每次运行的指令', text: target.text
    }
  }

  // As a run goes now (ScheduleService.fireRoutine, fireProfileRoutine).
  private unattended(target: RoutineTarget): string {
    const allowed = '全部放行，什么都不问'
    if (target.kind === 'new') return this.deps.unattendedMode() === 'bypass' ? allowed : '自动改文件，别的要确认的一律不做'
    const profile = this.deps.profiles.saved(target.profileId)
    if (!profile) return allowed
    return `${routineProfileRun(profile, target).kind === 'waits' ? '遇到要确认的会停下等你' : allowed}${routineReads(profile, target) ? '；说明里要求它只看不改' : ''}`
  }

  private handoff(handoff: RoutineHandoff): string {
    const to = handoff.kind === 'agent' ? agentDescriptor(handoff.agent).label : handoff.kind === 'profile' ? `智能体${this.profileName(handoff.profileId)}` : `团队${this.squadName(handoff.squadId)}`
    const starts = handoff.kind !== 'squad' && handoff.autoStart !== false
    return `跑完移交：结果作为任务交给${to}，${starts ? '自动开始' : '等你启动'}${handoff.instruction ? `；附言：${handoff.instruction}` : ''}`
  }
}

