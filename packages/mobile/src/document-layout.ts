import { isMarkdownDocument } from '@antumi/protocol'

// Past this, laying out Markdown all at once would hold up the screen.
const MARKDOWN_LIMIT = 40_000

// Whether a text file is laid out as Markdown; anything else is shown as it is written.
export const laidOutAsMarkdown = (name: string, text: string): boolean => isMarkdownDocument(name) && text.length <= MARKDOWN_LIMIT
