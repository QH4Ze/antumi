import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { t } from '../i18n'
import { remarkMathSyntax, remarkPlugins } from '../markdown-syntax'

type Node = { type: string; value?: string; url?: string; ordered?: boolean | null; start?: number | null; children?: Node[] }

const MAX_INLINE_CODE = 60
const SHORT_PIECE = 40
const LONG_PIECE = 140
const LONGEST_SENTENCE = 240

// ~/a/b.ts, ./b, /usr/bin/x, src/a/b.ts:12 — never and/or, 3/4 or a date.
const PATH = /(?<![\w/.:@~])(?:(?:~|\.{1,2})?\/)?(?:[\w.@+-]+\/)+[\w.@+-]*[\w@+-](?::\d+(?:[:-]\d+)*)?/g

const parser = unified().use(remarkParse).use(remarkPlugins).use(remarkMathSyntax).freeze()

// What of a reply is worth hearing: its prose. Code, tables and formulas are named and left out,
// links are read by their words and paths by the file's name.
export function spokenText(markdown: string): string {
  const lines: string[] = []
  let line = ''
  const end = () => {
    const said = line.replace(/\p{Extended_Pictographic}[\uFE0F\u200D\p{Extended_Pictographic}]*/gu, '').replace(/\s+/g, ' ').trim()
    // Several blocks of code in a row are left out once.
    if (/[\p{L}\p{N}]/u.test(said) && said !== lines.at(-1)) lines.push(said)
    line = ''
  }
  const block = (text: string) => { end(); line = text; end() }
  const walk = (node: Node): void => {
    switch (node.type) {
      case 'text': line += withoutPaths(node.value ?? ''); return
      case 'inlineCode': line += (node.value ?? '').length > MAX_INLINE_CODE ? ` ${t('ReadAloud.codeOmitted')} ` : withoutPaths(node.value ?? ''); return
      case 'inlineMath': line += (node.value ?? '').length > 12 || /[\\^_]/.test(node.value ?? '') ? ` ${t('ReadAloud.formulaOmitted')} ` : node.value; return
      case 'break': end(); return
      case 'code': block(t('ReadAloud.codeOmitted')); return
      case 'math': block(t('ReadAloud.formulaOmitted')); return
      case 'table': block(t('ReadAloud.tableOmitted')); return
      case 'html': case 'image': case 'imageReference': case 'definition': case 'footnoteDefinition': case 'footnoteReference': case 'thematicBreak': return
      case 'link': {
        const words = node.children?.length === 1 ? node.children[0]?.value : undefined
        if (words !== undefined && /^(?:https?:\/\/|www\.)/.test(words)) { line += t('ReadAloud.link'); return }
        break
      }
      case 'list':
        node.children?.forEach((item, index) => {
          end()
          if (node.ordered) line = `${(node.start ?? 1) + index}, `
          walk(item)
        })
        return
    }
    for (const child of node.children ?? []) walk(child)
    if (node.type === 'paragraph' || node.type === 'heading') end()
  }
  walk(parser.runSync(parser.parse(markdown)))
  end()
  return lines.join('\n')
}

function withoutPaths(text: string): string {
  return text.replace(/https?:\/\/[^\s<>()，。；、）]+/g, t('ReadAloud.link')).replace(PATH, (path) => {
    const bare = path.replace(/:\d+(?:[:-]\d+)*$/, '')
    const name = bare.slice(bare.lastIndexOf('/') + 1)
    const isPath = /^(?:~|\.{1,2})?\//.test(path) || /\.[A-Za-z]\w*$/.test(name) || bare.split('/').length > 2
    return isPath && !/^[\d/]+$/.test(bare) ? name : path
  })
}

// The pieces it is said in: a short first one, so the voice starts soon, then each a little longer
// than the last. One is made while the one before it plays, and the local voice makes sound only about
// twice as fast as it is heard: a long piece after a short one would leave a silence. A piece ends
// where a sentence does, so the gap between two reads as a pause.
// `quick`: from a voice fast enough to keep up, the first piece ends at its first clause.
export function speechPieces(text: string, quick = false): string[] {
  const sentences = text.split('\n').flatMap((said) => {
    const parts = said.split(/(?<=[。！？!?；;][”’"')）」』]*)(?![。！？!?；;”’"')）」』])|(?<=[.][”’"')]*)\s+/).filter((part) => part.trim())
    const last = parts.pop()
    if (last === undefined) return []
    // A heading or a list's item ends without a stop; without one it runs into the next.
    const ended = /[）)」』”"'%\p{L}\p{N}]$/u.test(last.trim()) ? `${last.trim()}${/\p{Script=Han}/u.test(last) ? '。' : '.'}` : last
    return [...parts, ended]
  }).flatMap(splitLong)
  const opening = quick ? /^.{6,}?[，、：；](?=.{6})|^.{16,}?[,:;](?= .{12})/u.exec(sentences[0] ?? '')?.[0] : undefined
  if (opening) sentences.splice(0, 1, opening, (sentences[0] ?? '').slice(opening.length))
  const pieces: string[] = []
  for (const sentence of sentences) {
    const last = pieces.at(-1)
    const room = Math.min(LONG_PIECE, Math.max(SHORT_PIECE, (pieces.at(-2)?.length ?? 0) * 1.3))
    if (last !== undefined && last.length + sentence.length <= room && !(pieces.length === 1 && (opening !== undefined || last.length >= 12))) {
      pieces[pieces.length - 1] = `${last}${/[!-~]$/.test(last) ? ' ' : ''}${sentence.trim()}`
    } else {
      pieces.push(sentence.trim())
    }
  }
  return pieces
}

function splitLong(sentence: string): string[] {
  if (sentence.length <= LONGEST_SENTENCE) return [sentence]
  const cut = Math.max(...['，', '、', '：', ', ', ' '].map((mark) => sentence.lastIndexOf(mark, LONGEST_SENTENCE - 1)))
  const at = cut > LONGEST_SENTENCE / 3 ? cut + 1 : LONGEST_SENTENCE
  return [sentence.slice(0, at), ...splitLong(sentence.slice(at))]
}
