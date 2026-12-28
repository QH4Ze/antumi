import { z } from 'zod'
import { DeviceAction, DeviceButton, DeviceId, DeviceRef, DEVICE_PLATFORMS, DEVICE_READ_TOOL_KINDS, DEVICE_TOOL_KINDS, deviceToolName, RpcError, type DeviceActionResult, type DevicesStatus, type DeviceToolKind, type RpcConnection } from '@antumi/protocol'
import type { ToolOutcome } from './mcp-browser-tools'

// The device_* tools over core's RPC, for one conversation (docs/DEVICES.md). Every tool costs
// context each turn, so descriptions and schemas stay small.

// Agents give a tool call about a minute; an emulator may take several to start.
const OPEN_WAIT_MS = 45_000

const Id = z.object({ id: DeviceId.optional() })
const point = z.number().nonnegative().optional()
const APP_ACTIONS = ['install', 'launch', 'terminate', 'openUrl'] as const

const ARGUMENTS = {
  list: z.object({}),
  open: Id,
  close: Id,
  snapshot: Id,
  screenshot: Id,
  tap: Id.extend({ ref: DeviceRef.optional(), x: point, y: point, long: z.boolean().optional() })
    .refine((args) => args.ref !== undefined || (args.x !== undefined && args.y !== undefined), { message: '给 ref，或者 x 和 y' }),
  type: Id.extend({ text: z.string().min(1).max(10_000), ref: DeviceRef.optional(), submit: z.boolean().optional() }),
  swipe: Id.extend({ direction: z.enum(['up', 'down', 'left', 'right']), ref: DeviceRef.optional() }),
  press: Id.extend({ button: DeviceButton }),
  app: Id.extend({ action: z.enum(APP_ACTIONS), value: z.string().min(1).max(32_768) }),
  logs: Id.extend({ app: z.string().max(300).optional(), lines: z.number().int().min(1).max(500).optional() })
} satisfies Record<DeviceToolKind, z.ZodType>

const id = { id: { type: 'string', description: '模拟器 id，默认上次用的' } }
const ref = { ref: { type: 'string', description: '快照里的 ref' } }
const string = { type: 'string' }

const SPECS: Record<DeviceToolKind, { title: string; description: string; properties: Record<string, unknown>; required?: string[] }> = {
  list: { title: '列出模拟器', description: '列出这台电脑上的手机模拟器（只有模拟器，没有真机）、状态和谁在用。', properties: {} },
  open: { title: '打开模拟器', description: '打开一台模拟器并占用它，返回画面快照；没开着的会先启动，可能要一分钟以上。', properties: { id: { type: 'string', description: 'device_list 里的 id' } }, required: ['id'] },
  close: { title: '结束使用模拟器', description: '用完后释放模拟器给别的会话，不关机。', properties: id },
  snapshot: { title: '读取模拟器快照', description: '读取屏幕上的元素和 ref；旧快照的 ref 随之失效。比截图省，优先用它。', properties: id },
  screenshot: { title: '模拟器截图', description: '给模拟器屏幕截图，看布局、颜色等视觉问题时用。', properties: id },
  tap: { title: '点击屏幕', description: '点击元素（ref）或截图上的坐标（x、y 按截图像素）。', properties: { ...ref, x: { type: 'number' }, y: { type: 'number' }, long: { type: 'boolean', description: '长按' }, ...id } },
  type: { title: '输入文字', description: '输入文字；给 ref 时先点那个输入框。', properties: { text: string, ...ref, submit: { type: 'boolean', description: '输完按回车' }, ...id }, required: ['text'] },
  swipe: { title: '滑动', description: '滑动屏幕或 ref 指定的区域；up 让下面的内容露出来。', properties: { direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] }, ...ref, ...id }, required: ['direction'] },
  press: { title: '按设备按键', description: '按设备上的键。', properties: { button: { type: 'string', enum: [...DeviceButton.options] }, ...id }, required: ['button'] },
  app: { title: '管理应用', description: '在模拟器上安装、启动、结束应用，或打开链接。除了结束，都可能要用户先确认。', properties: { action: { type: 'string', enum: [...APP_ACTIONS] }, value: { type: 'string', description: 'install：安装包绝对路径；launch、terminate：应用包名；openUrl：链接' }, ...id }, required: ['action', 'value'] },
  logs: { title: '读取模拟器日志', description: '读取模拟器最近的日志。', properties: { app: { type: 'string', description: '只看这个应用（包名）' }, lines: { type: 'integer', minimum: 1, maximum: 500 }, ...id } }
}

const STATES = { shutdown: '未启动', booting: '启动中', booted: '已开机' } as const

function listText(status: DevicesStatus, conversationId: string): string {
  const devices = status.devices.map((device) => {
    const holder = device.conversationId === null ? '' : device.conversationId === conversationId ? '，本会话在用' : '，别的会话在用'
    return `- ${device.id} ${device.name}${device.osVersion ? ` (${device.osVersion})` : ''}：${STATES[device.state]}${holder}`
  })
  // Why a platform has none: what is missing is the user's to install or set up.
  const unready = DEVICE_PLATFORMS.flatMap((name) => status.platforms.filter((platform) => platform.platform === name && platform.state !== 'ready' && platform.state !== 'unsupported'))
    .map((platform) => `${platform.platform}：${platform.message ?? platform.state}`)
  return [...(devices.length ? devices : ['没有找到模拟器。']), ...unready].join('\n')
}

function failure(error: unknown): ToolOutcome {
  const message = error instanceof Error ? error.message : String(error)
  const reason = error instanceof RpcError ? error.reason : null
  switch (reason) {
    case 'devices-off':
    case 'device-in-use':
    case 'device-user-driving':
    case 'device-component-needed':
    case 'device-ref-not-found':
    case 'device-awaiting-user':
    case 'device-denied':
      return { text: message, isError: true }
    case 'device-not-found':
      return { text: `${message}。用 device_list 看有哪些。`, isError: true }
    default:
      return { text: `模拟器操作失败：${message}`, isError: true }
  }
}

function acted(result: DeviceActionResult): ToolOutcome {
  return { text: result.text, ...(result.image ? { image: result.image } : {}) }
}

export function deviceToolsOverCore(
  withCore: <T>(work: (rpc: RpcConnection) => Promise<T>) => Promise<T>,
  conversationId: string,
  { openWaitMs = OPEN_WAIT_MS }: { openWaitMs?: number } = {}
) {
  let current: string | null = null
  // Starts not yet reported to the agent, so calling again waits for the same one.
  const opening = new Map<string, Promise<ToolOutcome>>()

  const act = (device: string, action: DeviceAction): Promise<ToolOutcome> =>
    withCore((rpc) => rpc.call('devices.act', { conversationId, id: device, action })).then(acted, failure)

  async function open(device: string): Promise<ToolOutcome> {
    const started = opening.get(device) ?? act(device, { type: 'open' })
    opening.set(device, started)
    let timer: NodeJS.Timeout | undefined
    const outcome = await Promise.race([started, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), openWaitMs) })])
    clearTimeout(timer)
    if (!outcome) return { text: '模拟器还在启动，稍后再调用一次 device_open。' }
    opening.delete(device)
    return outcome
  }

  async function run(kind: DeviceToolKind, raw: Record<string, unknown>): Promise<ToolOutcome> {
    if (kind === 'list') {
      // Refresh waits for the look; status right after the device process starts has nothing yet.
      return withCore((rpc) => rpc.call('devices.refresh', {})).then((status) => ({ text: listText(status, conversationId) }), failure)
    }
    const { id: given, ...rest } = Id.loose().parse(raw)
    const device = given ?? current
    if (!device) return { text: '要给模拟器 id：用 device_list 看有哪些。', isError: true }
    current = device
    if (kind === 'open') return open(device)
    if (kind === 'app') {
      const { action, value } = ARGUMENTS.app.parse(raw)
      const field = { install: 'path', launch: 'app', terminate: 'app', openUrl: 'url' }[action]
      const parsed = DeviceAction.safeParse({ type: action, [field]: value })
      return parsed.success ? act(device, parsed.data) : { text: 'value 太长了。', isError: true }
    }
    const outcome = await act(device, DeviceAction.parse({ ...rest, type: kind }))
    if (kind === 'close' && !outcome.isError) current = null
    return outcome
  }

  return DEVICE_TOOL_KINDS.map((kind) => {
    const { title, description, properties, required } = SPECS[kind]
    const readOnlyHint = DEVICE_READ_TOOL_KINDS.some((each) => each === kind)
    return {
      spec: {
        name: deviceToolName(kind),
        title,
        description,
        inputSchema: { type: 'object' as const, properties, ...(required ? { required } : {}) },
        annotations: { readOnlyHint, destructiveHint: false, idempotentHint: readOnlyHint, openWorldHint: false }
      },
      run: async (raw: Record<string, unknown>) => {
        const args = ARGUMENTS[kind].safeParse(raw)
        const outcome: ToolOutcome = args.success
          ? await run(kind, args.data)
          : { text: `参数不对：${args.error.issues.map((issue) => `${issue.path.join('.') || '参数'} ${issue.message}`).join('；')}`, isError: true }
        return {
          content: [...(outcome.image ? [{ type: 'image' as const, ...outcome.image }] : []), { type: 'text' as const, text: outcome.text }],
          isError: outcome.isError ?? false
        }
      }
    }
  })
}
