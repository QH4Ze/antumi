// What Antumi says to an agent that plans in its reply rather than in a plan mode of its own (Pi,
// omp): the model is told it plans, ahead of each message in plan mode, and an extension of
// Antumi's refuses what would change anything. The plan it then offers is kept, or carried out.
export const PLAN_NOTE = '（Antumi 规划模式：只读代码、搜索文件，不要修改任何东西；在回复里给出完整的计划，用户确认后才会执行。）'

// What answers a plan, in Chinese or not: it goes as the user's words, and an agent takes up the
// language of the last of those.
export type PlanReply = Readonly<Record<'zh' | 'en', string>>

export const PLAN_SAVED: PlanReply = {
  zh: '计划已保存到任务里，等它依赖的任务完成后再执行。现在不要实现，也不要再修改计划，回复一句确认即可。',
  en: 'The plan is saved to the task, to be carried out once the tasks it depends on are done. Do not implement it or revise it now; just confirm in one short line.'
}
export const PLAN_RUN: PlanReply = {
  zh: '按这个计划开始执行。',
  en: 'Start carrying out this plan. Keep writing in the language of the plan.'
}

// Whether a message carries a waiting plan out. No other does, whatever mode it goes in: a stage is
// rebuilt from its log by the same words, so wording once sent stays known here.
export function isPlanRun(text: string): boolean {
  return text === PLAN_RUN.zh || text === PLAN_RUN.en
}

const CODE_FENCE_RE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g
const INLINE_CODE_RE = /`[^`\n]*`/g
const URL_RE = /https?:\/\/\S+/g
const QUOTED_SNIPPET_RE = /「[^」\n]{1,30}」|『[^』\n]{1,30}』|“[^”\n]{1,30}”|"[^"\n]{1,30}"|'[^'\n]{1,30}'/g
const KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu
const HAN_RE = /\p{Script=Han}/gu
const LATIN_WORD_RE = /[A-Za-z]+/g

const EXPLICIT_ZH_RE = /\b(?:reply|respond|answer|write|explain|output|comment|summarize|report)\b[^.\n]{0,40}\bin\s+(?:simplified\s+|traditional\s+)?(?:chinese|mandarin)\b|\buse\s+(?:simplified\s+|traditional\s+)?chinese\b|(?:请|全部|统一)?用(?:简体|繁体)?中文(?:回复|回答|输出|说明|写|沟通)?/i
const EXPLICIT_NON_ZH_RE = /\b(?:reply|respond|answer|write|explain|output|comment|summarize|report)\b[^.\n]{0,40}\bin\s+(?:english|japanese|korean|french|german|spanish|portuguese|russian)\b|\buse\s+(?:english|japanese|korean)\b|(?:请|全部|统一)?用(?:英文|英语|日文|日语|韩文|韩语)(?:回复|回答|输出|说明|写|沟通)?/i

function stripNonProse(text: string): string {
  const withoutCode = text.replace(CODE_FENCE_RE, ' ').replace(INLINE_CODE_RE, ' ').replace(URL_RE, ' ')
  const withoutQuotes = withoutCode.replace(QUOTED_SNIPPET_RE, ' ')
  // Fall back when the entire input was a short quoted phrase.
  return withoutQuotes.replace(/\s+/g, '').length > 0 ? withoutQuotes : withoutCode
}

export function explicitReplyLanguage(...texts: readonly (string | null | undefined)[]): 'zh' | 'non-zh' | null {
  for (const text of texts) {
    if (!text) continue
    const clean = text.replace(CODE_FENCE_RE, ' ').replace(INLINE_CODE_RE, ' ')
    const zh = EXPLICIT_ZH_RE.exec(clean)
    const nonZh = EXPLICIT_NON_ZH_RE.exec(clean)
    if (zh && (!nonZh || zh.index >= nonZh.index)) return 'zh'
    if (nonZh) return 'non-zh'
  }
  return null
}

function classifyProse(text: string): 'zh' | 'non-zh' | 'unknown' {
  const prose = stripNonProse(text)
  const kana = prose.match(KANA_RE)?.length ?? 0
  const han = prose.match(HAN_RE)?.length ?? 0
  const latinWords = prose.match(LATIN_WORD_RE)?.length ?? 0
  if (kana > 0 && kana / (kana + han) >= 0.15) return 'non-zh'
  if (han === 0) return latinWords > 0 ? 'non-zh' : 'unknown'
  // A couple of stray Han characters inside a long English sentence do not make it Chinese.
  if (han <= 2 && latinWords >= 8) return 'non-zh'
  return 'zh'
}

export function planLanguage(...texts: readonly (string | null | undefined)[]): keyof PlanReply {
  const explicit = explicitReplyLanguage(...texts)
  if (explicit === 'zh') return 'zh'
  if (explicit === 'non-zh') return 'en'
  const combined = texts.filter((text): text is string => Boolean(text)).join('\n')
  return combined && classifyProse(combined) === 'zh' ? 'zh' : 'en'
}

// What sends a plan back for more work, with the user's word on it if they gave one.
export function planContinue(message: string | undefined, plan: string | null): string {
  const explicit = explicitReplyLanguage(message, plan)
  const language: keyof PlanReply = explicit === 'zh'
    ? 'zh'
    : explicit === 'non-zh'
      ? 'en'
      : message && classifyProse(message) !== 'unknown'
        ? (classifyProse(message) === 'zh' ? 'zh' : 'en')
        : planLanguage(plan)
  if (language === 'zh') return message ? `继续规划：${message}` : '继续规划：请完善这个计划后再给我。'
  return message ? `Keep planning: ${message}` : 'Keep planning: improve this plan, then give it to me again.'
}
