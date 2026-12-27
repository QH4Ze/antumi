import { PLUGIN_ANSWER_LIMIT, type AgentKind } from '@antumi/protocol'
import { adapterOf } from './agents'
import { PluginHostError, type PluginHostHandlers } from './plugin-host'
import type { PluginRateLimits } from './plugin-rate-limits'
import type { QuickAskOptions, QuickProvider, QuickRequests, QuickTracking } from './quick-request'
import { clip } from './plugin-refusal'
import { EMPTY_BASELINE } from './small-model-store'
import { Rejection } from './rejection'

export const PLUGIN_ASK_TIMEOUT_MS = 60_000
// Caps the answer on a model provider unless the plugin says; an agent's own command answers at its
// length, cut after.
const PLUGIN_ASK_TOKENS = 2048
// Clients read small-model kinds as a closed list: a plugin's asks are counted under one of no
// conversation's, labelled with the plugin on the job (SmallModelJob.plugin).
export const PLUGIN_ASK_KIND = 'translation' satisfies QuickTracking['kind']

// The same small-model path as titles and translations: the agent's own account and the model the
// user picked for its small jobs.
export type PluginModelDeps = {
  quick: Pick<QuickRequests, 'ask'>
  smallJobModel(agent: AgentKind): string | undefined
  // The small model of a provider the user has, for an agent it serves.
  quickProvider(id: string, agent: AgentKind): QuickProvider | undefined
  // The agent a plugin that names none asks: the one the user last started.
  defaultAgent(): AgentKind | null
  // The agents the user turned off, which spend nothing for a plugin.
  disabledAgents(): readonly AgentKind[]
  limits: Pick<PluginRateLimits, 'take'>
}

export function pluginModelMethods(deps: PluginModelDeps): PluginHostHandlers {
  return {
    'model.ask': async ({ prompt, agent, modelProvider, maxTokens = PLUGIN_ASK_TOKENS }, { manifest, signal }) => {
      const asking = agent ?? deps.defaultAgent()
      if (!asking) throw new Rejection('quick-unsupported', '还没有可用的智能体')
      if (deps.disabledAgents().includes(asking)) throw new Rejection('agent-disabled', '这个智能体已被停用')
      const provider = modelProvider ? deps.quickProvider(modelProvider, asking) : undefined
      const adapter = adapterOf(asking)
      // Said by a code of its own, and before it counts: the plugin may go on to the next agent.
      if (modelProvider ? !provider : !adapter.quick && !adapter.driverQuick) throw new PluginHostError('agent-unsupported', '这个智能体不支持一次性提问')
      deps.limits.take(manifest.id, 'model')
      const tracking: QuickTracking = { kind: PLUGIN_ASK_KIND, conversationId: null, baseline: () => EMPTY_BASELINE, plugin: manifest.id }
      // The plugin's call ending (done, cancelled, timed out) ends the ask: nothing spends on for no one.
      const options: QuickAskOptions = { maxTokens, timeoutMs: PLUGIN_ASK_TIMEOUT_MS, signal, ...(provider || adapter.quick ? {} : { allowDriver: true }) }
      const answer = await deps.quick.ask(asking, prompt, deps.smallJobModel(asking), tracking, provider, options)
      const { text, truncated } = clip(answer.text, PLUGIN_ANSWER_LIMIT)
      return { text, truncated, model: answer.model }
    }
  }
}
