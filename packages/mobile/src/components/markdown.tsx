import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Linking, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { SvgXml } from 'react-native-svg'
import * as Clipboard from 'expo-clipboard'
import { Check, Copy, Square, SquareCheck } from 'lucide-react-native'
import { marked, type Token, type Tokens } from 'marked'
import { replyImagePath } from '@antumi/protocol'
import { t } from '../i18n'
import { safeMarkdownLink } from '../markdown-link'
import { mathSvg } from '../markdown-math'
import { markdownHtmlBreak, markdownTokens, type MathToken } from '../markdown-syntax'
import { mono, radius, space, type, useTheme, type Theme } from '../theme'

// An agent's reply as the phone shows it: marked's tokens drawn as native text. Covers what
// replies use (paragraphs, headings, lists, quotes, code, tables, emphasis, links); anything else
// falls back to its raw text.

const BODY = 16
const LINE = 25

function MathFormula({ token, color, block = false }: { token: MathToken; color: string; block?: boolean }) {
  const { width, fontScale } = useWindowDimensions()
  const svg = useMemo(() => mathSvg(token.text, token.display), [token.text, token.display])
  const fallback = <Text style={block ? [styles.body, { color }] : undefined}>{token.raw}</Text>
  if (!svg) return fallback
  const size = BODY * fontScale / 2 // MathJax reports the dimensions in ex (half an em).
  const scale = block ? size : Math.min(size, (width - 2 * space.md) / svg.width)
  const formula = <SvgXml xml={svg.xml} width={svg.width * scale} height={svg.height * scale} color={color} accessibilityRole="image" accessibilityLabel={token.text} fallback={fallback} />
  return block
    ? <ScrollView horizontal contentContainerStyle={styles.mathBlock}>{formula}</ScrollView>
    : formula
}

function inline(tokens: readonly Token[] | undefined, theme: Theme, keyPrefix: string): ReactNode[] {
  return (tokens ?? []).map((token, index) => {
    const key = `${keyPrefix}.${index}`
    switch (token.type) {
      case 'strong':
        return <Text key={key} style={styles.strong}>{inline((token as Tokens.Strong).tokens, theme, key)}</Text>
      case 'em':
        return <Text key={key} style={styles.em}>{inline((token as Tokens.Em).tokens, theme, key)}</Text>
      case 'del':
        return <Text key={key} style={styles.del}>{inline((token as Tokens.Del).tokens, theme, key)}</Text>
      case 'codespan':
        // The space each side never breaks: iOS paints one left at a line's end across the rest of it.
        return <Text key={key} style={[styles.codespan, { backgroundColor: theme.codeBg, color: theme.text }]}>{`\u202f${decode((token as Tokens.Codespan).text)}\u202f`}</Text>
      case 'link': {
        const link = token as Tokens.Link
        const href = safeMarkdownLink(link.href)
        if (!href) return <Text key={key}>{inline(link.tokens, theme, key)}</Text>
        return <Text key={key} style={{ color: theme.accent }} onPress={() => void Linking.openURL(href).catch(() => {})}>{inline(link.tokens, theme, key)}</Text>
      }
      case 'br':
        return '\n'
      case 'html':
        return markdownHtmlBreak(token.raw) ? '\n' : token.raw
      case 'math':
        return <MathFormula key={key} token={token as MathToken} color={theme.text} />
      case 'text': {
        const text = token as Tokens.Text
        return text.tokens ? <Text key={key}>{inline(text.tokens, theme, key)}</Text> : decode(text.text)
      }
      case 'escape':
        return (token as Tokens.Escape).text
      case 'image': {
        const image = token as Tokens.Image
        return image.text ? '[' + image.text + ']' : ''
      }
      // A task item's marker already draws it.
      case 'checkbox':
        return null
      default:
        return 'raw' in token ? token.raw : ''
    }
  })
}

// marked leaves HTML entities in text; the common ones read better decoded.
function decode(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39);/g, (match, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': '\'' })[name] ?? match)
}

type CodeCopy = { status: 'pending' | 'copied'; text: string } | { status: 'failed' }

function CodeBlock({ code, theme }: { code: Tokens.Code; theme: Theme }) {
  const [wrap, setWrap] = useState(true)
  const [copy, setCopy] = useState<CodeCopy | null>(null)
  // As the reply grows, keep manual copy instructions but never mark new text as copied.
  const status = copy && (copy.status === 'failed' || copy.text === code.text) ? copy.status : null
  useEffect(() => {
    if (copy?.status !== 'copied') return
    const timer = setTimeout(() => setCopy(null), 2000)
    return () => clearTimeout(timer)
  }, [copy])

  async function copyCode() {
    const request = { text: code.text, status: 'pending' } as const
    setCopy(request)
    const saved = await Clipboard.setStringAsync(request.text).catch(() => false)
    setCopy((current) => {
      if (current !== request) return current
      return saved === true ? { text: request.text, status: 'copied' } : { status: 'failed' }
    })
  }

  const WrapIcon = wrap ? SquareCheck : Square
  const CopyIcon = status === 'copied' ? Check : Copy
  const content = <Text selectable style={[styles.code, wrap && styles.wrappedCode, { color: theme.text }]}>{code.text}</Text>
  return (
    <View style={[styles.codeBlock, { backgroundColor: theme.codeBg }]}>
      <View style={styles.codeHeader}>
        {code.lang ? <Text numberOfLines={1} style={[styles.codeLang, { color: theme.textMuted }]}>{code.lang}</Text> : null}
        <View style={styles.codeActions}>
          <Pressable accessibilityRole="checkbox" accessibilityLabel={t('codeWrapLines')} accessibilityState={{ checked: wrap }}
            onPress={() => setWrap((value) => !value)}
            style={({ pressed }) => [styles.codeAction, pressed && { backgroundColor: theme.press }]}>
            <WrapIcon size={16} color={wrap ? theme.selected : theme.textMuted} />
            <Text style={[type.caption, styles.codeLabel, { color: theme.text }]}>{t('codeWrap')}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={t('codeCopyBlock')} accessibilityLiveRegion="polite"
            accessibilityValue={status === 'copied' ? { text: t('codeCopied') } : undefined}
            disabled={status === 'pending'} accessibilityState={{ busy: status === 'pending' }} onPress={copyCode}
            style={({ pressed }) => [styles.codeAction, pressed && { backgroundColor: theme.press }]}>
            <CopyIcon size={16} color={status === 'copied' ? theme.success : theme.textMuted} />
            <Text style={[type.caption, styles.codeLabel, { color: theme.text }]}>{t(status === 'copied' ? 'codeCopied' : 'codeCopy')}</Text>
          </Pressable>
        </View>
      </View>
      {status === 'failed' ? <Text accessibilityLiveRegion="polite" style={[type.caption, { color: theme.textMuted }]}>{t('codeCopyFailed')}</Text> : null}
      {wrap ? content : <ScrollView horizontal contentContainerStyle={styles.scrolledCode}>{content}</ScrollView>}
    </View>
  )
}

type RenderImage = (href: string) => ReactNode

// Keep pictures outside native Text. A list or quote draws its own children, so each
// picture stays beside its caption even in a nested list.
function block(token: Token, theme: Theme, key: string, renderImage?: RenderImage): ReactNode {
  const content = blockContent(token, theme, key, renderImage)
  if (!renderImage || token.type === 'list' || token.type === 'blockquote') return content
  const pictures = new Map<string, string>()
  marked.walkTokens([token], (child) => {
    if (child.type !== 'link' && child.type !== 'image') return
    const file = replyImagePath(child.href)
    if (file && !pictures.has(file)) pictures.set(file, child.href)
  })
  if (!pictures.size) return content
  return <View key={key} style={styles.pictures}>{content}{[...pictures.values()].map((href) => renderImage(href))}</View>
}

function blockContent(token: Token, theme: Theme, key: string, renderImage?: RenderImage): ReactNode {
  switch (token.type) {
    case 'space':
      return null
    case 'math':
      return <MathFormula key={key} token={token as MathToken} color={theme.text} block />
    case 'heading': {
      const heading = token as Tokens.Heading
      const size = heading.depth <= 1 ? 22 : heading.depth === 2 ? 19 : 17
      return <Text key={key} style={[styles.heading, { color: theme.text, fontSize: size, lineHeight: size * 1.35 }]}>{inline(heading.tokens, theme, key)}</Text>
    }
    case 'paragraph':
      return <Text key={key} selectable style={[styles.body, { color: theme.text }]}>{inline((token as Tokens.Paragraph).tokens, theme, key)}</Text>
    case 'text': {
      const text = token as Tokens.Text
      return <Text key={key} selectable style={[styles.body, { color: theme.text }]}>{text.tokens ? inline(text.tokens, theme, key) : decode(text.text)}</Text>
    }
    case 'code':
      return <CodeBlock key={key} code={token as Tokens.Code} theme={theme} />
    case 'blockquote':
      return (
        <View key={key} style={[styles.quote, { borderLeftColor: theme.borderStrong }]}>
          {(token as Tokens.Blockquote).tokens.map((child, index) => block(child, { ...theme, text: theme.textMuted }, `${key}.${index}`, renderImage))}
        </View>
      )
    case 'list': {
      const list = token as Tokens.List
      const start = typeof list.start === 'number' ? list.start : 1
      return (
        <View key={key} style={styles.list}>
          {list.items.map((item, index) => (
            <View key={`${key}.${index}`} style={styles.listItem}>
              <Text style={[styles.body, styles.marker, { color: theme.text3 }]}>{item.task ? (item.checked ? '☑' : '☐') : list.ordered ? `${start + index}.` : '•'}</Text>
              <View style={styles.listBody}>{item.tokens.map((child, childIndex) => block(child, theme, `${key}.${index}.${childIndex}`, renderImage))}</View>
            </View>
          ))}
        </View>
      )
    }
    case 'checkbox':
      return null
    case 'hr':
      return <View key={key} style={[styles.hr, { backgroundColor: theme.border }]} />
    case 'table': {
      const table = token as Tokens.Table
      return (
        <ScrollView key={key} horizontal showsHorizontalScrollIndicator={false}>
          <View style={[styles.table, { borderColor: theme.border }]}>
            {[table.header, ...table.rows].map((row, rowIndex) => (
              <View key={rowIndex} style={[styles.tableRow, rowIndex === 0 && { backgroundColor: theme.codeBg }, rowIndex > 0 && { borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
                {row.map((cell, cellIndex) => (
                  <Text key={cellIndex} style={[styles.cell, { color: theme.text }, rowIndex === 0 && styles.strong]}>{inline(cell.tokens, theme, `${key}.${rowIndex}.${cellIndex}`)}</Text>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      )
    }
    default:
      return 'raw' in token && token.raw.trim() ? <Text key={key} style={[styles.body, { color: theme.text }]}>{token.raw}</Text> : null
  }
}

export function Markdown({ text, color, renderImage }: { text: string; color?: string; renderImage?: RenderImage }) {
  const theme = useTheme()
  const shown = color ? { ...theme, text: color } : theme
  const tokens = useMemo(() => {
    try {
      return markdownTokens(text)
    } catch {
      return null
    }
  }, [text])
  if (!tokens) return <Text selectable style={[styles.body, { color: shown.text }]}>{text}</Text>
  return <View style={styles.root}>{tokens.map((token, index) => block(token, shown, String(index), renderImage))}</View>
}

const styles = StyleSheet.create({
  root: { gap: space.md },
  pictures: { gap: space.sm },
  body: { fontSize: BODY, lineHeight: LINE },
  strong: { fontWeight: '700' },
  em: { fontStyle: 'italic' },
  del: { textDecorationLine: 'line-through' },
  codespan: { fontFamily: mono, fontSize: 14.5 },
  heading: { fontWeight: '700', marginTop: space.xs },
  codeBlock: { maxWidth: '100%', borderRadius: radius.md, paddingHorizontal: space.md, paddingBottom: space.md, gap: space.xs },
  codeHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end' },
  // A long name is cut short to keep the buttons beside it; large text still moves them below.
  codeLang: { ...type.badge, flexGrow: 1, flexShrink: 1, flexBasis: 48, paddingVertical: space.sm, textTransform: 'uppercase' },
  codeActions: { maxWidth: '100%', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.xs },
  codeAction: { minWidth: 44, minHeight: 44, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, paddingHorizontal: space.sm, borderRadius: radius.sm },
  codeLabel: { flexShrink: 1, fontWeight: '500' },
  wrappedCode: { width: '100%' },
  // Room for the scroll bar, which would lie over the last line.
  scrolledCode: { paddingBottom: space.sm },
  code: { fontFamily: mono, fontSize: 13, lineHeight: 20 },
  mathBlock: { minWidth: '100%', justifyContent: 'center' },
  quote: { borderLeftWidth: 3, paddingLeft: space.md, gap: space.sm },
  list: { gap: space.xs },
  listItem: { flexDirection: 'row', gap: space.sm },
  marker: { minWidth: 18 },
  listBody: { flex: 1, gap: space.xs },
  hr: { height: StyleSheet.hairlineWidth, marginVertical: space.xs },
  table: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.sm, overflow: 'hidden' },
  tableRow: { flexDirection: 'row' },
  cell: { minWidth: 96, maxWidth: 220, paddingHorizontal: space.sm, paddingVertical: 6, fontSize: 14, lineHeight: 20 }
})
