import type { TranslateLanguage } from './translation'

const PLACEHOLDER_PREFIX = '⟪T'
const PLACEHOLDER_SUFFIX = '⟫'

function countScripts(text: string): { han: number; kana: number; hangul: number; latin: number } {
  const prose = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/⟪T\d+⟫/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[A-Za-z]:\\[\w.\\/-]+/g, ' ')
    .replace(/(?:~|\.{1,2})?\/[\w./-]+/g, ' ')
  return {
    han: prose.match(/\p{Script=Han}/gu)?.length ?? 0,
    kana: prose.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0,
    hangul: prose.match(/\p{Script=Hangul}/gu)?.length ?? 0,
    latin: prose.match(/[A-Za-z]{2,}/g)?.length ?? 0
  }
}

export function needsThinkingTranslation(text: string, to: TranslateLanguage, minUnits = 4): boolean {
  const { han, kana, hangul, latin } = countScripts(text)
  const total = han + kana + hangul + latin
  if (total < minUnits) return false
  switch (to) {
    case 'zh-CN':
    case 'zh-TW':
      return (han - kana) / total < 0.5 || kana / total > 0.1
    case 'ja':
      return kana / total < 0.05
    case 'ko':
      return hangul / total < 0.3
    case 'en':
      return latin / total < 0.6
  }
}

const PROTECT_PATTERNS: readonly RegExp[] = [
  /`[^`\n]+`/g,
  /https?:\/\/[^\s)>,;]+/g,
  /\b(?:exit(?:\s+code)?|status)\s*[:=]?\s*-?\d+\b/gi,
  /[A-Za-z]:\\(?:[^\\/:*?"<>|\s]+\\)*[^\\/:*?"<>|\s]+(?::\d+(?:-\d+)?)?/g,
  /(?<![\w./-])(?:~|\.{1,2})?\/(?:[\w.@-]+\/)*[\w.@-]+(?:#L\d+(?:-L?\d+)?|:\d+(?:-\d+)?)?/g,
  /\b(?:[\w.-]+\/)+[\w.-]+(?:#L\d+(?:-L?\d+)?|:\d+(?:-\d+)?)?\b/g,
  /\b[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|css|scss|html|yml|yaml|toml|py|rs|go|java|kt|c|cpp|h|hpp|sh|bash|zsh|ps1|sql|txt|lock|xml|svg|png|jpg|jpeg|webp|vue|svelte|env)\b(?:#L\d+(?:-L?\d+)?|:\d+(?:-\d+)?)?/gi,
  /\blines?\s+\d+(?:\s*[-–]\s*\d+)?\b/gi,
  /\bL\d+(?:-L?\d+)?\b/g,
  /(?:^|(?<=\s))--?[a-zA-Z][a-zA-Z0-9_-]*(?:=[^\s]+)?/g,
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?\b/g,
  /\b\d{2}:\d{2}:\d{2}\b/g
]

export type ProtectedText = {
  masked: string
  tokens: string[]
  translatable: boolean
}

export function protectToolSummary(text: string): ProtectedText {
  const tokens: string[] = []
  let masked = text
  for (const pattern of PROTECT_PATTERNS) {
    masked = masked.replace(pattern, (match) => {
      if (match.includes(PLACEHOLDER_PREFIX)) return match
      const id = tokens.length
      tokens.push(match)
      return `${PLACEHOLDER_PREFIX}${id}${PLACEHOLDER_SUFFIX}`
    })
  }
  const residual = masked.replace(/⟪T\d+⟫/g, ' ').trim()
  const words = residual.match(/[A-Za-z]{2,}/g) ?? []
  return { masked, tokens, translatable: words.length >= 2 }
}

export function restoreProtected(translated: string, tokens: readonly string[], original: string): string {
  if (tokens.length === 0) return translated.trim() || original
  for (let i = 0; i < tokens.length; i++) {
    if (!translated.includes(`${PLACEHOLDER_PREFIX}${i}${PLACEHOLDER_SUFFIX}`)) return original
  }
  let output = translated
  for (let i = 0; i < tokens.length; i++) {
    output = output.split(`${PLACEHOLDER_PREFIX}${i}${PLACEHOLDER_SUFFIX}`).join(tokens[i] ?? '')
  }
  if (/⟪T\d+⟫/.test(output)) return original
  return output.trim() || original
}

const PURE_TIMESTAMP_RE = /^[\s[\]()·:-]*(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?)?|\d{1,2}:\d{2}(?::\d{2})?)[\s[\]()·:-]*$/
const PURE_PATH_RE = /^(?:[A-Za-z]:\\|~?\/|\.{1,2}\/)[^\s]+$/
const PURE_FILE_RE = /^[\w.-]+\.[a-zA-Z0-9]{1,8}$/

export function shouldSkipSessionTitle(title: string, to: TranslateLanguage): boolean {
  const trimmed = title.trim()
  if (!trimmed) return true
  if (PURE_TIMESTAMP_RE.test(trimmed) || PURE_PATH_RE.test(trimmed) || PURE_FILE_RE.test(trimmed)) return true
  const protectedTitle = protectToolSummary(trimmed)
  const residual = protectedTitle.masked.replace(/⟪T\d+⟫/g, ' ').trim()
  if (!residual) return true
  return !needsThinkingTranslation(residual, to, 2)
}

export type BilingualParagraph = { source: string; translated: string }

export function alignBilingualParagraphs(source: string, translated: string): BilingualParagraph[] {
  const src = source.split(/\r?\n\s*\r?\n/).map((part) => part.trim()).filter(Boolean)
  const dst = translated.split(/\r?\n\s*\r?\n/).map((part) => part.trim()).filter(Boolean)
  if (src.length === 0 || dst.length === 0) {
    return [{ source: source.trim(), translated: translated.trim() }]
  }
  if (src.length === dst.length) {
    return src.map((part, index) => ({ source: part, translated: dst[index] ?? '' }))
  }
  return [{ source: source.trim(), translated: translated.trim() }]
}
