import { z } from 'zod'
import { turnedOff } from './mcp-setting-gate'
import { MAX_PATROL_TODOS, openTodoCount, todoGroupMarker, todoItemMarker, todoToolName, TodoAsk, TodoLink, TodoOwner, TodoText, TodoTitle, type RpcConnection, type TodoGroup, type TodoItem, type TodoRefusal, type TodoToolKind } from '@antumi/protocol'

const argumentsFor = {
  list: z.object({}),
  add: z.object({
    title: TodoTitle,
    note: z.string().trim().max(120).optional(),
    group: z.string().trim().min(1).optional(),
    items: z.array(z.union([TodoText, z.object({ text: TodoText, owner: TodoOwner.optional(), ask: TodoAsk.optional(), link: TodoLink.optional() })])).min(1).max(30)
  }),
  check: z.object({ group: z.string().trim().min(1), item: z.string().trim().min(1).optional(), done: z.boolean().optional() })
}

const descriptions: Record<TodoToolKind, string> = {
  list: '列出这条会话的待办，每组和每项都带 id；定时任务的会话还列出它之前的运行记下、还没做完的，不要重复记。只读。',
  add:
    '把要用户之后处理的事记成待办。一组一个标题（如「真机验证」），每项一句话说清做什么；同标题、还没做完的组会合并，已有的项不重复记。' +
    '智能体能接手的（改代码、补测试、查资料），每项都带上 ask；有对应网页（PR、issue、讨论串）的带上 link，同一件事也靠它认出来。回复里照常说明这些事。',
  check:
    '把待办里的一项标成已完成（done: false 改回）；不给 item 就是整组。你做完了某一项，或用户说办完了，就调用它，只在回复里说不算勾掉；' +
    `定时任务的运行也可以勾掉之前记下、现在已经不成立的。id 来自 ${todoToolName('list')} 或 ${todoToolName('add')} 的结果。`
}

const schemas: Record<TodoToolKind, object> = {
  list: { type: 'object', properties: {}, additionalProperties: false },
  add: {
    type: 'object',
    properties: {
      title: { type: 'string', description: '这一组的标题，几个字' },
      note: { type: 'string', description: '什么时候或为什么，几个字，如「上线前」「可选」' },
      group: { type: 'string', description: '要加到的已有组的 id' },
      items: {
        type: 'array',
        description: '每项一句话，或 { text, owner, ask, link }',
        items: {
          anyOf: [
            { type: 'string' },
            { type: 'object', properties: { text: { type: 'string' }, owner: { type: 'string', enum: ['user', 'agent'], description: '谁来做：user（默认），或 Agent 能代做的填 agent' }, ask: { type: 'string', description: '用户把这件事交给智能体时会说的那句话，用用户的口吻，不看这条会话也明白，500 字以内' }, link: { type: 'string' } }, required: ['text'], additionalProperties: false }
          ]
        }
      }
    },
    required: ['title', 'items'],
    additionalProperties: false
  },
  check: {
    type: 'object',
    properties: {
      group: { type: 'string', description: '组 id' },
      item: { type: 'string', description: '这一项的 id；不给就是整组' },
      done: { type: 'boolean', description: 'true 标成已完成（默认），false 改回未完成' }
    },
    required: ['group'],
    additionalProperties: false
  }
}

const OWNER: Record<TodoGroup['items'][number]['owner'], string> = { user: '要用户做', agent: 'Agent 可做' }

const itemText = (item: TodoItem): string =>
  `${item.text} · ${OWNER[item.owner]}${item.link ? ` · ${item.link}` : ''}${item.handedAt && !item.done ? ' · 用户已交给智能体' : ''}${todoItemMarker(item.id)}`

const REFUSED: Record<TodoRefusal, string> = {
  open: '已经记着，没变就不用再记。',
  handled: '用户最近已经处理过，不要再记，换个说法也不要。',
  removed: '用户不要这条，不要再记，换个说法也不要。',
  limit: `巡视每次最多记 ${MAX_PATROL_TODOS} 项，这一项没有记。`
}

// The list as the model reads it: every group and item, with the ids it needs to act on them.
export function todosText(groups: readonly TodoGroup[]): string {
  if (groups.length === 0) return '这条会话还没有待办。'
  const head = `共 ${groups.length} 组，${openTodoCount(groups)} 项未完成：`
  const blocks = groups.map((group) => [
    `## ${group.title}${group.note ? ` · ${group.note}` : ''}${todoGroupMarker(group.id)}`,
    ...group.items.map((item) => `- [${item.done ? 'x' : ' '}] ${itemText(item)}`)
  ].join('\n'))
  return [head, ...blocks].join('\n\n')
}

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError: boolean }
const result = (text: string, isError = false): ToolResult => ({ content: [{ type: 'text', text }], isError })

// What the routine's other runs left undone, with the ids to tick those that no longer hold.
export function earlierRunsText(groups: readonly TodoGroup[]): string {
  return [`这条定时任务之前的运行记下、还没做完的待办（不要重复记；已经不成立的用 ${todoToolName('check')} 勾掉）：`, ...groups.map((group) => [
    `## ${group.title}${group.note ? ` · ${group.note}` : ''}${todoGroupMarker(group.id)}`,
    ...group.items.map((item) => `- ${itemText(item)}`)
  ].join('\n'))].join('\n\n')
}

// The to-do tools, acting on this one conversation's list in core.
export function todoToolsOverCore(withCore: <T>(action: (rpc: RpcConnection) => Promise<T>) => Promise<T>, conversationId: string) {
  const run = async (kind: TodoToolKind, raw: Record<string, unknown>): Promise<ToolResult> => {
    const args = argumentsFor[kind].safeParse(raw)
    if (!args.success) return result(`参数不对：${args.error.issues.map((issue) => `${issue.path.join('.') || '参数'} ${issue.message}`).join('；')}`, true)
    try {
      const off = await withCore((rpc) => turnedOff(rpc, 'userTodos'))
      if (off) return result(off, true)
      if (kind === 'list') {
        const { own, earlier } = await withCore(async (rpc) => ({
          own: await rpc.call('todos.list', { id: conversationId }),
          earlier: rpc.features.includes('routine-todos') ? await rpc.call('todos.routineOpen', { id: conversationId }) : []
        }))
        return result([todosText(own), ...(earlier.length > 0 ? [earlierRunsText(earlier.flatMap((entry) => entry.groups))] : [])].join('\n\n'))
      }
      if (kind === 'add') {
        const { title, note, group, items } = argumentsFor.add.parse(raw)
        const params = {
          id: conversationId,
          title,
          ...(note !== undefined ? { note } : {}),
          ...(group !== undefined ? { groupId: group } : {}),
          items: items.map((item) => (typeof item === 'string' ? { text: item, owner: 'user' as const } : { ...item, owner: item.owner ?? 'user' as const }))
        }
        const { groups, refused } = await withCore(async (rpc) => rpc.features.includes('todo-asks')
          ? rpc.call('todos.agentAdd', params) : { groups: await rpc.call('todos.add', params), refused: [] })
        const left = refused.map(({ text, reason }) => `- 「${text}」：${REFUSED[reason]}`).join('\n')
        if (refused.length === items.length) return result(`这次没有记下新的待办：\n${left}\n\n${todosText(groups)}`)
        if (refused.length > 0) return result(`已记成待办，用户在检查器的「待办」里能看到。这几项没有记：\n${left}\n\n${todosText(groups)}`)
        return result(`已记成待办，用户在检查器的「待办」里能看到。\n\n${todosText(groups)}`)
      }
      const { group, item, done } = argumentsFor.check.parse(raw)
      const params = { id: conversationId, groupId: group, ...(item !== undefined ? { itemId: item } : {}), done: done ?? true }
      const checked = await withCore(async (rpc) => rpc.features.includes('todo-asks')
        ? rpc.call('todos.agentCheck', params) : { conversationId, groups: await rpc.call('todos.check', params) })
      if (checked.conversationId === conversationId) return result(todosText(checked.groups))
      return result(`已勾掉之前的运行记下的这${item === undefined ? '一组' : '一项'}。`)
    } catch (error) {
      return result(`没能完成：${error instanceof Error ? error.message : String(error)}`, true)
    }
  }
  return (['list', 'add', 'check'] as const).map((kind) => ({
    spec: {
      name: todoToolName(kind),
      title: kind === 'list' ? '查看待办' : kind === 'add' ? '记下待办' : '勾掉待办',
      description: descriptions[kind],
      inputSchema: schemas[kind],
      annotations: { readOnlyHint: kind === 'list', destructiveHint: false, idempotentHint: kind !== 'add', openWorldHint: false }
    },
    run: (raw: Record<string, unknown>) => run(kind, raw)
  }))
}
