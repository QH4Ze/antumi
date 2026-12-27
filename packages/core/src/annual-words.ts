import { parseQuotes, WORK_KINDS, withoutMessageNotes, type AnnualWords, type WorkKind } from '@antumi/protocol'

const TOP = 40
// Written on fewer days than this, a word is more likely one matter's than the year's, and more
// likely a name nobody would want on a picture.
const DAYS = 3
// Past this, a message is mostly something pasted.
const LONGEST = 2000

// What is no word of the user's: code, addresses, paths, references and markup.
const NOISE = [/```[\s\S]*?(?:```|$)/g, /`[^`\n]*`/g, /<[^>\n]{1,200}>/g, /\b[a-z][\w+.-]*:\/\/\S+/gi, /\S*[\\/]\S*/g, /\S+@\S+/g, /[@#$]\S+/g, /（附了 \d+ 张图片）/g, /[\w-]*\d[\w-]*/g, /\[[^\]\n]*\]/g]

const STOP = new Set(`一个 一下 一些 一样 一直 一起 一次 这个 那个 这些 那些 这样 那样 这里 那里 这边 什么 怎么 怎样 为什么 哪些 哪个 哪里 多少 是否 可以 可能 能够 能否 不能 不是 不要 不用 不会 没有 没法 还是 还有 还要 就是 就行 只是 只有 但是 而且 然后 因为 所以 如果 或者 以及 并且 不过 虽然 已经 现在 目前 之前 之后 以后 时候 今天 昨天 明天 刚才 我们 你们 他们 它们 自己 大家 需要 应该 必须 觉得 感觉 认为 知道 看看 看下 看到 帮我 帮忙 继续 开始 完成 进行 使用 处理 直接 其他 其它 另外 比如 例如 包括 关于 根据 通过 对于 来说 的话 一点 有点 比较 非常 真的 所有 全部 每个 几个 两个 三个 第一 第二 确认 好的 是的 谢谢 麻烦 请问 内容 东西 问题 情况 方式 部分 以上 以下 上面 下面 里面 出来 起来 下来 过来 进去 给我 告诉 我要 我想 你的 我的 它的 他的
the a an and or but if then else of to in on at by for with from into as is are was were be been being it its this that these those there here he she they them we us our you your i me my do does did done not no yes ok okay can could should would will shall may might must have has had so than too very just also only more most some any all each every other such what which who whom whose when where why how about after before again still now new use used using make made get got let please help want need like see look go one two way out up down off over under same own per via etc dont don't it's i'm exit quit`.split(/\s+/))

// What the segmenter cuts in two, leaving half a word on the card.
const WHOLE = ['智能体', '提示词', '工作区', '服务商', '子任务', '数据库', '知识库', '工作流', '客户端', '服务端', '大模型', '验证码', '小程序', '公众号']
const SPLIT = new RegExp(WHOLE.join('|'), 'g')

// The words of a message that are the user's: not what Antumi put before it, nor what they quoted.
function saidBy(written: string): string {
  const { quotes, body } = parseQuotes(withoutMessageNotes(written))
  return [...quotes.map(({ note }) => note), body].join('\n')
}

const KINDS: Record<WorkKind, RegExp> = {
  fix: /修复|修一下|修下|修掉|报错|出错|崩溃|异常|失败|不对|不生效|没反应|\bbugs?\b|\bfix(?:es|ed)?\b|\bbroken\b|\bcrash|\berrors?\b/i,
  test: /测试|单测|用例|实测|\btests?\b|\btesting\b|\bcoverage\b/i,
  review: /评审|审查|审阅|审核|代码检查|\breview/i,
  refactor: /重构|优化|简化|整理|拆分|清理|\brefactor|\bclean ?up\b|\bsimplif|\boptimi[sz]/i,
  ship: /提交|推送|合并|发版|发布|部署|上线|打包|\bcommit\b|\bpush\b|\bmerge\b|\brelease\b|\bdeploy/i,
  design: /设计|样式|界面|配色|布局|样稿|图标|\bdesign\b|\bstyles?\b|\blayout\b|\bui\b/i,
  write: /文档|文章|文案|翻译|总结|标题|写一篇|\bdocs?\b|\breadme\b|\btranslate\b|\bsummar/i,
  build: /新增|增加|添加|加上|加个|实现|支持|开发|做一个|做个|接入|\badd\b|\bimplement|\bbuild\b|\bcreate\b|\bsupport\b/i,
  ask: /为什么|怎么|是什么|是不是|能不能|能否|吗[？?]?\s*$|[？?]\s*$|\bwhy\b|\bhow\b|\bwhat\b|\bexplain\b/i
}
// The first that fits, the plainest signs first: 「修复测试」 asks for a fix, 「怎么加个按钮」 for a button.
const ORDER: readonly WorkKind[] = ['fix', 'review', 'test', 'refactor', 'ship', 'design', 'write', 'build', 'ask']

export function kindOfWork(text: string): WorkKind | null {
  return ORDER.find((kind) => KINDS[kind].test(text)) ?? null
}

export class YearWords {
  private readonly segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
  private readonly words = new Map<string, { shown: string; count: number; days: Set<string> }>()
  private readonly kinds = new Map<WorkKind, number>()
  private messages = 0

  add(day: string, written: string): void {
    const text = NOISE.reduce((rest, noise) => rest.replace(noise, ' '), saidBy(written)).trim()
    if (!text) return
    this.messages += 1
    if (text.length > LONGEST) return
    const kind = kindOfWork(text)
    if (kind) this.kinds.set(kind, (this.kinds.get(kind) ?? 0) + 1)
    // Once a message: a word is counted by how often it came up, not by how it was repeated.
    const seen = new Set<string>()
    const parts = [...(text.match(SPLIT) ?? []).map((segment) => ({ segment, isWordLike: true })), ...this.segmenter.segment(text.replace(SPLIT, ' '))]
    for (const { segment, isWordLike } of parts) {
      const key = segment.toLowerCase()
      if (!isWordLike || seen.has(key) || STOP.has(key) || /[的了]$/.test(key) || !/^(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]{2,8}|[\p{Script=Latin}\p{Script=Cyrillic}]{2,20})$/u.test(segment)) continue
      seen.add(key)
      const known = this.words.get(key) ?? { shown: segment, count: 0, days: new Set<string>() }
      known.count += 1
      known.days.add(day)
      this.words.set(key, known)
    }
  }

  result(): AnnualWords {
    return {
      messages: this.messages,
      top: [...this.words.values()].filter((word) => word.days.size >= DAYS).sort((a, b) => b.count - a.count).slice(0, TOP).map(({ shown, count }) => ({ word: shown, count })),
      kinds: WORK_KINDS.flatMap((kind) => { const count = this.kinds.get(kind); return count ? [{ kind, count }] : [] }).sort((a, b) => b.count - a.count)
    }
  }
}
