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

// Code, links and short quotes (a button's label) are not what a text is written in.
const NOT_PROSE = [/```[\s\S]*?```|~~~[\s\S]*?~~~/g, /`[^`\n]*`/g, /https?:\/\/[\x21-\x7e]+/g, /「[^」\n]{1,30}」|『[^』\n]{1,30}』|“[^”\n]{1,30}”|"[^"\n]{1,30}"|(?<!\w)'[^'\n]{1,30}'(?!\w)/g]

// Texts are read together, as a Japanese title is often all Han. In doubt it is Chinese: a Chinese
// task taken for another is told not to be answered in Chinese.
export function planLanguage(...texts: readonly (string | null | undefined)[]): keyof PlanReply {
  const whole = texts.filter(Boolean).join('\n')
  const prose = NOT_PROSE.reduce((text, pattern) => text.replace(pattern, ' '), whole)
  const text = /\p{L}/u.test(prose) ? prose : whole
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0
  const kana = text.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0
  // Chinese may name a Japanese word; Japanese runs on kana.
  return han > 0 && kana * 8 < han ? 'zh' : 'en'
}

// What sends a plan back for more work, with the user's word on it if they gave one.
export function planContinue(message: string | undefined, plan: string | null): string {
  if (planLanguage(message) === 'zh' || planLanguage(plan) === 'zh') return message ? `继续规划：${message}` : '继续规划：请完善这个计划后再给我。'
  return message ? `Keep planning: ${message}` : 'Keep planning: improve this plan, then give it to me again.'
}
