// Kokoro says only what its word lists hold and skips the rest without a word: abbreviations, words
// run together, and any word a bracket or quote touches. Written out, it reads them.
export function kokoroText(text: string): string {
  return text
    .replace(/[“”"'‘’`*_#|<>[\]{}\\~^]+/g, ' ')
    .replace(/[()（）]+/g, ', ')
    .replace(/\s*[—–]+\s*|\s-+\s|^-+\s*/g, ', ')
    .replace(/(\p{Script=Han})\s*&\s*(?=\p{Script=Han})/gu, '$1和')
    .replace(/\s*&\s*/g, ' and ')
    .replace(/[A-Za-z][A-Za-z0-9]*(?:[./:-][A-Za-z0-9]+)*/g, (word) => word.split(/[./:-]/).flatMap(spokenWords).join(' '))
    .replace(/(?:,\s*)+(?=[，。！？；：、,.!?;:]|$)/g, '')
    .replace(/^[\s,]+/, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

// Qwen3-TTS reads everything but stumbles over a file's name: session.ts is said "session 点 T S".
export function qwenText(text: string): string {
  const dot = /\p{Script=Han}/u.test(text) ? ' 点 ' : ' dot '
  return text.replace(/([A-Za-z][\w-]+)\.([a-z]{1,4})(?![\w.])/g, (_all, name: string, kind: string) => `${name}${dot}${spokenWords(kind).join(' ')}`)
}

function spokenWords(word: string): string[] {
  return word
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(' ')
    .map((part) => {
      const letters = /^[A-Za-z]{2,}$/.test(part)
      if (letters && part === part.toUpperCase()) return part.length <= 4 ? [...part].join(' ') : part.toLowerCase()
      // No vowel, so no word: npm, ts, css.
      if (letters && !/[aeiouy]/i.test(part)) return [...part.toUpperCase()].join(' ')
      return part
    })
}
