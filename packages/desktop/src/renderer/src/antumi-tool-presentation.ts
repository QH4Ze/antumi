import { AGENT_CALL_TOOLS, ASK_USER_TOOL, CONVERSATION_LINK_TOOL, PROPOSE_TOOL, MANAGEMENT_TOOLS, PULL_REQUEST_TOOLS, SQUAD_CALL_TOOLS, SQUAD_TOOL_NAMES, TASK_CALL_TOOLS, WAKE_CANCEL_TOOL, WAKE_TOOL, WORK_LIST_TOOL, antumiToolName, deviceToolKind, deviceToolName, savedAgentName, type AgentProfile, type ChatItem, type DeviceToolKind } from '@antumi/protocol'
import { t, type MessageKey } from './i18n'

type ToolName = typeof MANAGEMENT_TOOLS[keyof typeof MANAGEMENT_TOOLS]
  | typeof AGENT_CALL_TOOLS[keyof typeof AGENT_CALL_TOOLS] | typeof SQUAD_TOOL_NAMES[keyof typeof SQUAD_TOOL_NAMES]
  | typeof SQUAD_CALL_TOOLS[keyof typeof SQUAD_CALL_TOOLS] | typeof PULL_REQUEST_TOOLS[keyof typeof PULL_REQUEST_TOOLS] | typeof TASK_CALL_TOOLS[keyof typeof TASK_CALL_TOOLS] | typeof WORK_LIST_TOOL | typeof ASK_USER_TOOL | typeof PROPOSE_TOOL | typeof WAKE_TOOL | typeof WAKE_CANCEL_TOOL | typeof CONVERSATION_LINK_TOOL
  | `device_${DeviceToolKind}`
type Definition = { label: MessageKey; icon: 'agent' | 'list' | 'edit' | 'search' | 'image'; subject: 'device' | 'name' | 'title' | 'id' | 'query' | 'url' | 'text' | 'delegation' | 'member' | 'schedule' | 'summary' | 'note' | null }

const definitions = {
  [deviceToolName('list')]: { label: 'antumiTools.deviceList', icon: 'list', subject: null },
  [deviceToolName('open')]: { label: 'antumiTools.deviceOpen', icon: 'edit', subject: 'device' },
  [deviceToolName('close')]: { label: 'antumiTools.deviceClose', icon: 'edit', subject: 'device' },
  [deviceToolName('snapshot')]: { label: 'antumiTools.deviceSnapshot', icon: 'search', subject: 'device' },
  [deviceToolName('screenshot')]: { label: 'antumiTools.deviceScreenshot', icon: 'image', subject: 'device' },
  [deviceToolName('tap')]: { label: 'antumiTools.deviceTap', icon: 'edit', subject: 'device' },
  [deviceToolName('type')]: { label: 'antumiTools.deviceType', icon: 'edit', subject: 'device' },
  [deviceToolName('swipe')]: { label: 'antumiTools.deviceSwipe', icon: 'edit', subject: 'device' },
  [deviceToolName('press')]: { label: 'antumiTools.devicePress', icon: 'edit', subject: 'device' },
  [deviceToolName('app')]: { label: 'antumiTools.deviceApp', icon: 'edit', subject: 'device' },
  [deviceToolName('logs')]: { label: 'antumiTools.deviceLogs', icon: 'list', subject: 'device' },
  [MANAGEMENT_TOOLS.profileList]: { label: 'antumiTools.profileList', icon: 'agent', subject: null },
  [MANAGEMENT_TOOLS.profileCreate]: { label: 'antumiTools.profileCreate', icon: 'agent', subject: 'name' },
  [MANAGEMENT_TOOLS.profileUpdate]: { label: 'antumiTools.profileUpdate', icon: 'agent', subject: 'name' },
  [MANAGEMENT_TOOLS.squadList]: { label: 'antumiTools.squadList', icon: 'agent', subject: null },
  [MANAGEMENT_TOOLS.squadCreate]: { label: 'antumiTools.squadCreate', icon: 'agent', subject: 'name' },
  [MANAGEMENT_TOOLS.squadUpdate]: { label: 'antumiTools.squadUpdate', icon: 'agent', subject: 'name' },
  [MANAGEMENT_TOOLS.scheduleList]: { label: 'antumiTools.scheduleList', icon: 'list', subject: null },
  [MANAGEMENT_TOOLS.scheduleCreate]: { label: 'antumiTools.scheduleCreate', icon: 'list', subject: 'schedule' },
  [MANAGEMENT_TOOLS.scheduleUpdate]: { label: 'antumiTools.scheduleUpdate', icon: 'edit', subject: 'schedule' },
  [MANAGEMENT_TOOLS.routineList]: { label: 'antumiTools.routineList', icon: 'list', subject: null },
  [MANAGEMENT_TOOLS.routineCreate]: { label: 'antumiTools.routineCreate', icon: 'list', subject: 'title' },
  [MANAGEMENT_TOOLS.routineUpdate]: { label: 'antumiTools.routineUpdate', icon: 'edit', subject: 'title' },
  [MANAGEMENT_TOOLS.skillList]: { label: 'antumiTools.skillList', icon: 'list', subject: null },
  [MANAGEMENT_TOOLS.skillSearch]: { label: 'antumiTools.skillSearch', icon: 'search', subject: 'query' },
  [MANAGEMENT_TOOLS.skillInstall]: { label: 'antumiTools.skillInstall', icon: 'edit', subject: 'url' },
  [MANAGEMENT_TOOLS.skillSetActivation]: { label: 'antumiTools.skillSetActivation', icon: 'edit', subject: 'id' },
  [MANAGEMENT_TOOLS.commandList]: { label: 'antumiTools.commandList', icon: 'list', subject: null },
  [MANAGEMENT_TOOLS.commandCreate]: { label: 'antumiTools.commandCreate', icon: 'edit', subject: 'name' },
  [MANAGEMENT_TOOLS.commandUpdate]: { label: 'antumiTools.commandUpdate', icon: 'edit', subject: 'name' },
  [AGENT_CALL_TOOLS.list]: { label: 'antumiTools.agentList', icon: 'agent', subject: null },
  [AGENT_CALL_TOOLS.dispatch]: { label: 'antumiTools.agentDispatch', icon: 'agent', subject: 'delegation' },
  [AGENT_CALL_TOOLS.status]: { label: 'antumiTools.agentStatus', icon: 'agent', subject: null },
  [AGENT_CALL_TOOLS.cancel]: { label: 'antumiTools.agentCancel', icon: 'agent', subject: 'delegation' },
  [AGENT_CALL_TOOLS.resume]: { label: 'antumiTools.agentResume', icon: 'agent', subject: 'delegation' },
  [AGENT_CALL_TOOLS.steer]: { label: 'antumiTools.agentSteer', icon: 'agent', subject: 'text' },
  [AGENT_CALL_TOOLS.reply]: { label: 'antumiTools.agentReply', icon: 'agent', subject: 'delegation' },
  [AGENT_CALL_TOOLS.askCaller]: { label: 'antumiTools.agentAskCaller', icon: 'agent', subject: 'text' },
  [ASK_USER_TOOL]: { label: 'antumiTools.askUser', icon: 'agent', subject: null },
  [PROPOSE_TOOL]: { label: 'antumiTools.propose', icon: 'agent', subject: null },
  [WAKE_TOOL]: { label: 'antumiTools.wakeMe', icon: 'agent', subject: 'note' },
  [WAKE_CANCEL_TOOL]: { label: 'antumiTools.wakeCancel', icon: 'agent', subject: null },
  [CONVERSATION_LINK_TOOL]: { label: 'antumiTools.conversationLink', icon: 'search', subject: null },
  [TASK_CALL_TOOLS.dispatch]: { label: 'antumiTools.taskDispatch', icon: 'edit', subject: 'title' },
  [TASK_CALL_TOOLS.status]: { label: 'antumiTools.taskStatus', icon: 'list', subject: null },
  [TASK_CALL_TOOLS.message]: { label: 'antumiTools.taskMessage', icon: 'edit', subject: 'text' },
  [TASK_CALL_TOOLS.cancel]: { label: 'antumiTools.taskCancel', icon: 'edit', subject: 'delegation' },
  [SQUAD_CALL_TOOLS.list]: { label: 'antumiTools.teamList', icon: 'agent', subject: null },
  [SQUAD_CALL_TOOLS.dispatch]: { label: 'antumiTools.teamDispatch', icon: 'agent', subject: 'delegation' },
  [SQUAD_CALL_TOOLS.status]: { label: 'antumiTools.teamStatus', icon: 'agent', subject: null },
  [SQUAD_CALL_TOOLS.message]: { label: 'antumiTools.teamMessage', icon: 'agent', subject: 'text' },
  [SQUAD_CALL_TOOLS.cancel]: { label: 'antumiTools.teamCancel', icon: 'agent', subject: 'delegation' },
  [WORK_LIST_TOOL]: { label: 'antumiTools.workList', icon: 'list', subject: null },
  [SQUAD_TOOL_NAMES.roster]: { label: 'antumiTools.squadRoster', icon: 'agent', subject: null },
  [SQUAD_TOOL_NAMES.dispatch]: { label: 'antumiTools.squadDispatch', icon: 'agent', subject: 'member' },
  [SQUAD_TOOL_NAMES.addMember]: { label: 'antumiTools.squadAddMember', icon: 'agent', subject: 'name' },
  [SQUAD_TOOL_NAMES.steer]: { label: 'antumiTools.squadSteer', icon: 'agent', subject: 'text' },
  [SQUAD_TOOL_NAMES.finish]: { label: 'antumiTools.squadFinish', icon: 'agent', subject: 'summary' },
  [PULL_REQUEST_TOOLS.status]: { label: 'antumiTools.pullRequestStatus', icon: 'list', subject: null },
  [PULL_REQUEST_TOOLS.create]: { label: 'antumiTools.pullRequestCreate', icon: 'edit', subject: 'title' },
  [PULL_REQUEST_TOOLS.watch]: { label: 'antumiTools.pullRequestWatch', icon: 'list', subject: null }
} as const satisfies Record<ToolName, Definition>

const tools = new Map(Object.entries(definitions))

// Exact ownership keeps a third-party tool with the same name on its normal MCP path.
export function antumiToolPresentation(name: string) {
  return tools.get(antumiToolName(name) ?? '') ?? null
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parsed(text: string | null): unknown {
  try { return JSON.parse(text ?? 'null') } catch { return null }
}

function text(value: unknown, field: string): string {
  const result = record(value) ? value[field] : null
  return typeof result === 'string' ? result.trim().split(/\r?\n/)[0] ?? '' : ''
}

function field(value: unknown, key: string): unknown {
  return record(value) ? value[key] : null
}

// Drivers usually unwrap MCP content; tolerate the envelope when replaying older transcripts.
function resultOf(output: string | null): unknown {
  const result = parsed(output)
  if (!record(result) || !Array.isArray(result.content)) return result
  if (result.isError === true) return null
  const blocks = result.content.filter(record)
  return parsed(blocks.filter((block) => block.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n'))
}

// What a device call acts on; the emulator itself where the call says nothing else.
function deviceSubject(kind: DeviceToolKind | null, input: unknown): string {
  const ref = text(input, 'ref')
  const joined = (...parts: string[]) => parts.filter(Boolean).join(' · ')
  switch (kind) {
    case 'tap': {
      const [x, y] = [field(input, 'x'), field(input, 'y')]
      return ref || (typeof x === 'number' && typeof y === 'number' ? `${x}, ${y}` : '')
    }
    case 'type': return joined(ref, text(input, 'text'))
    case 'swipe': return joined(ref, text(input, 'direction'))
    case 'press': return text(input, 'button')
    case 'app': return joined(text(input, 'action'), text(input, 'value'))
    case 'logs': return text(input, 'app')
    default: return text(input, 'id').replace(/^[a-z]+:/, '')
  }
}

export type SavedAgents = Iterable<Pick<AgentProfile, 'id' | 'name'>>
const NO_AGENTS: SavedAgents = []

// agents: the saved ones, so a delegation names its agent as the user does rather than by its id.
export function antumiToolTitle(tool: Pick<Extract<ChatItem, { kind: 'tool' }>, 'name' | 'title' | 'input' | 'output' | 'status'>, agents: SavedAgents = NO_AGENTS): string | null {
  const definition = antumiToolPresentation(tool.name)
  if (!definition) return null
  const input = parsed(tool.input)
  const result = tool.status === 'done' ? resultOf(tool.output) : null
  if (definition.subject === null) return Array.isArray(result) ? t('antumiTools.resultCount', { count: result.length }) : ''
  if (definition.subject === 'device') return deviceSubject(deviceToolKind(tool.name), input)
  let subject = ''
  switch (definition.subject) {
    case 'delegation': {
      const profileId = text(input, 'profileId')
      const saved = savedAgentName(profileId, agents)
      subject = text(input, 'ref') || (saved === profileId ? '' : saved) || text(field(result, 'profile'), 'name') || text(field(result, 'squad'), 'name') || profileId || text(input, 'callId')
      break
    }
    case 'member':
      subject = text(input, 'memberId')
      break
    case 'schedule': {
      const target = field(input, 'target') ?? field(result, 'target')
      subject = text(input, 'text') || text(target, 'text') || text(target, 'taskId') || text(target, 'conversationId')
      break
    }
    default:
      subject = text(input, definition.subject) || text(result, definition.subject)
  }
  if (!subject) subject = text(input, 'id') || text(result, 'id')
  if (subject && (antumiToolName(tool.name) === MANAGEMENT_TOOLS.commandCreate || antumiToolName(tool.name) === MANAGEMENT_TOOLS.commandUpdate)
    && (text(input, 'name') || text(result, 'name'))) return `/${subject.replace(/^\//, '')}`
  // A cut-off argument still has the driver's original title; raw parameters stay in the disclosure.
  return subject || tool.title
}
