import type { AgentDescriptor } from './agent-descriptor'

// Agents the user connects themselves (docs/ADAPTERS.md), one kind for all of them: which one a
// conversation runs is its backend. The descriptor is the same whichever that is, and takes nothing
// from a manifest: several run side by side, on several computers, and what one claims must never
// widen what another may do.
export const connector: AgentDescriptor = {
  label: '自定义智能体',
  clientRead: 'agent-connector',
  cli: '~/.antumi/adapters',
  setup: 'first-use',
  dynamicBackends: true,
  modes: {
    ask: { label: '默认', description: '按它自己的设置运行，它请求批准时会问你' }
  },
  mappedModes: {
    acceptEdits: { label: '接受编辑', description: '由它自己的对应模式决定' },
    plan: { label: '规划', description: '由它自己的对应模式决定' },
    auto: { label: '自动', description: '由它自己的对应模式决定' },
    readOnly: { label: '只读', description: '由它自己的对应模式决定' }
  },
  startModes: ['ask'],
  defaultStartMode: 'ask',
  discussionMode: 'ask',
  readOnlyMode: 'ask',
  capabilities: { keepsOwnMemory: true, readOnly: false, squadPlanning: false, unattended: false, bypass: false, autoMode: false, pathMentions: false, optionsWhileBusy: false, skills: false, userMcp: true, modelProviders: [], accounts: false },
  environment: {
    role: '运行你自己接入的智能体：说 ACP 的直接用启动命令，其他的带一个桥程序。',
    install: '在「设置 → 外部智能体」点「添加接入…」',
    signIn: '按它自己的说明登录'
  },
  usageWhere: '按它自己的说明查看',
  translations: { en: {
    label: 'Custom agent',
    modes: {
      ask: { label: 'Default', description: 'Runs on its own settings, and asks you when it wants approval' }
    },
    mappedModes: {
      acceptEdits: { label: 'Accept edits', description: 'As its own mode for this decides' },
      plan: { label: 'Plan', description: 'As its own mode for this decides' },
      auto: { label: 'Auto', description: 'As its own mode for this decides' },
      readOnly: { label: 'Read-only', description: 'As its own mode for this decides' }
    },
    environment: {
      role: 'Runs agents you connect yourself: one that speaks ACP by its command, any other through a bridge.',
      install: 'Choose Add connector… in Settings → External agents',
      signIn: 'Sign in as the agent itself says'
    },
    usageWhere: 'Check as the agent itself says'
  } }
}
