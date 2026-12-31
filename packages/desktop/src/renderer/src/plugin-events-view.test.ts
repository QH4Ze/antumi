import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from './i18n'
import { beforeToolText, memoryText, pluginRunsLines, pluginRunsWhen, promptContextText, scheduleText } from './plugin-events-view'

afterEach(() => setLocale('zh-CN'))

describe('when a plugin runs', () => {
  it('says its events and schedules in words, events first', () => {
    expect(pluginRunsWhen({ events: ['task.statusChanged'], schedules: [{ id: 'sync', every: 30 }] })).toBe('任务状态变化时、每 30 分钟')
    setLocale('en')
    expect(pluginRunsWhen({ events: ['task.created', 'turn.ended'], schedules: [] })).toBe('when a task is created, when a turn ends')
  })

  it('says nothing for a plugin that never runs by itself', () => {
    expect(pluginRunsWhen({})).toBeNull()
  })

  it('reads an interval in the largest whole unit, and a cron as it is', () => {
    expect(scheduleText({ id: 'a', every: 5 })).toBe('每 5 分钟')
    expect(scheduleText({ id: 'a', every: 120 })).toBe('每 2 小时')
    expect(scheduleText({ id: 'a', every: 1440 })).toBe('每天')
    expect(scheduleText({ id: 'a', every: 2880 })).toBe('每 2 天')
    expect(scheduleText({ id: 'a', cron: '0 9 * * 1' })).toBe('按计划 0 9 * * 1')
    setLocale('en')
    expect(scheduleText({ id: 'a', every: 1 + 59 })).toBe('every hour')
    expect(scheduleText({ id: 'a', every: 45 })).toBe('every 45 minutes')
  })
})

describe('what a plugin adds to a message, in words', () => {
  const declaration = { label: 'Jira 工单', translations: { en: { label: 'Jira issue' } }, match: { keywords: ['PROJ-'], pattern: '\\bTK-\\d+' } }

  it('says what the message contains or matches', () => {
    expect(promptContextText(declaration)).toBe('发送包含「PROJ-」或匹配「\\bTK-\\d+」的消息时，会补充上下文（Jira 工单）')
    expect(promptContextText({ label: 'A', match: { pattern: 'x+' } })).toBe('发送匹配「x+」的消息时，会补充上下文（A）')
    expect(promptContextText({ label: 'A', match: { keywords: ['aa', 'bb', 'cc', 'dd', 'ee'] } })).toBe('发送包含「aa」「bb」「cc」「dd」等的消息时，会补充上下文（A）')
    setLocale('en')
    expect(promptContextText(declaration)).toBe('When you send a message containing “PROJ-” or matching “\\bTK-\\d+”, it adds context (Jira issue)')
  })

  it('is listed with the events and the @ sources, each only where core understands it', () => {
    const guard = { label: '推送', match: { kinds: ['command' as const], keywords: ['git push'] } }
    const plugin = { events: ['turn.ended' as const], promptContext: declaration, beforeTool: guard, mentions: [{ id: 'issues', label: '工单' }, { id: 'docs', label: '文档' }] }
    expect(pluginRunsLines(plugin)).toEqual(['一轮对话结束时', promptContextText(declaration), beforeToolText(guard), '可在输入框用 @ 引用：工单、文档'])
    expect(pluginRunsLines(plugin, { events: false, promptContext: false, memory: false, beforeTool: false, background: false, mentions: true, quotas: false, checkins: false })).toEqual(['可在输入框用 @ 引用：工单、文档'])
    expect(pluginRunsLines(plugin, { events: true, promptContext: false, memory: false, beforeTool: false, background: false, mentions: false, quotas: false, checkins: false })).toEqual(['一轮对话结束时'])
  })

  it('says what the memory store is asked and handed', () => {
    const memory = { label: '记忆', translations: { en: { label: 'Mem0' } } }
    expect(pluginRunsLines({ memory })).toEqual(['你每次发送消息前会先问它，附上相关的记忆（记忆）'])
    expect(memoryText({ ...memory, remember: true })).toBe('你每次发送消息前会先问它，附上相关的记忆，发送后把这条消息交给它保存（记忆）')
    setLocale('en')
    expect(memoryText(memory)).toBe('Asked before each message you send, and attaches what it remembers (Mem0)')
  })

  it('says a check-in is made when the user asks, never on its own', () => {
    const plugin = { quotas: [{ id: 'plan', title: '网关套餐' }, { id: 'wallet', title: '余额' }], checkins: [{ id: 'daily', target: { quota: 'plan' } }] }
    expect(pluginRunsLines(plugin)).toEqual(['一般每 15 分钟读取一次额度，最快 5 分钟一次（网关套餐、余额）', '启用签到后，在你点「签到」时提交（网关套餐）'])
  })

  it('says it reads quotas and how often, in one line', () => {
    const plugin = { quotas: [{ id: 'plan', title: '网关套餐' }, { id: 'wallet', title: '余额' }] }
    expect(pluginRunsLines(plugin)).toEqual(['一般每 15 分钟读取一次额度，最快 5 分钟一次（网关套餐、余额）'])
    expect(pluginRunsLines(plugin, { events: true, promptContext: true, memory: true, beforeTool: true, background: true, mentions: true, quotas: false, checkins: false })).toEqual([])
  })
})

describe('what a plugin is asked about before an agent acts, in words', () => {
  it('says the kinds of action, and what they must contain or match', () => {
    const all = { label: '审计', translations: { en: { label: 'Audit' } }, match: { kinds: ['command' as const, 'edit' as const] } }
    const pushes = { label: '推送', translations: { en: { label: 'Pushes' } }, match: { kinds: ['command' as const], keywords: ['git push'], pattern: '--force' } }
    expect(beforeToolText(all)).toBe('智能体运行命令或改动文件前会先问它，它可以拦下（审计）')
    expect(beforeToolText(pushes)).toBe('智能体运行命令、内容包含「git push」或匹配「--force」时会先问它，它可以拦下（推送）')
    expect(beforeToolText({ ...pushes, members: true })).toBe('智能体运行命令、内容包含「git push」或匹配「--force」时会先问它，它可以拦下（推送）；团队成员和委派成员的操作也会先问它')
    setLocale('en')
    expect(beforeToolText(all)).toBe('Asked before an agent runs a command or changes files, and can stop it (Audit)')
    expect(beforeToolText(pushes)).toBe('Asked before an agent runs a command containing “git push” or matching “--force”, and can stop it (Pushes)')
    expect(beforeToolText({ ...pushes, members: true })).toBe('Asked before an agent runs a command containing “git push” or matching “--force”, and can stop it (Pushes); also asked for team members and delegated members')
  })
})
