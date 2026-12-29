// Past this, laying out Markdown all at once would hold up the screen.
const MARKDOWN_LIMIT = 40000

// Whether a text file is laid out as Markdown, as the Android app's document-layout.ts; anything
// else is shown as it is written.
export function isMarkdownDocument(name: string): boolean {
  return /\.(?:md|markdown)$/i.test(name)
}

export function laidOutAsMarkdown(name: string, text: string): boolean {
  return isMarkdownDocument(name) && text.length <= MARKDOWN_LIMIT
}

// A byte order mark would keep the first heading from reading as one.
export function withoutBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}
