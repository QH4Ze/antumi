// Review programs write their comments in HTML the hosts render: pictures, links, headings. The
// panel shows text, so what only dresses it goes. Code keeps every character, and so does anything
// in angle brackets that is no such tag, like Array<string>.
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/
const DRESSING = /<!--[\s\S]*?(?:-->|$)|<\/?(?:a|b|blockquote|br|code|details|div|em|h[1-6]|hr|i|img|kbd|li|ol|p|picture|pre|source|span|strong|sub|summary|sup|table|tbody|td|th|thead|tr|ul)(?:\s[^<>]*)?\/?>/gi

export function commentText(body: string): string {
  return body.split(CODE).map((part, index) => (index % 2 ? part : part.replace(DRESSING, '').replace(/&nbsp;/g, ' '))).join('')
    .replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
}
