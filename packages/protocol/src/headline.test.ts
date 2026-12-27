import { describe, expect, it } from 'vitest'
import { headline } from './headline'

describe('headline', () => {
  it('reads the first line that says anything, without its Markdown marks', () => {
    expect(headline('\n## 第 1 步：实现 `overview.ts` 和 **测试**\n细节')).toBe('第 1 步：实现 overview.ts 和 测试')
    expect(headline('# 任务：添加智能体\n\n说明')).toBe('任务：添加智能体')
    expect(headline('> 引用的话')).toBe('引用的话')
    expect(headline('```ts\nconst a = 1\n```')).toBe('const a = 1')
    expect(headline(' \n```\n')).toBe('')
  })

  it('leaves alone what only looks like a mark', () => {
    for (const line of ['读 dashboard-*.ts 和 snake_case 的名字', '#123 打不开', '改 __init__.py', '查 **/*.ts 和 **/*.tsx', 'C# 项目编译失败']) {
      expect(headline(line)).toBe(line)
    }
  })
})
