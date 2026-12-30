// A page opened by http://IP on the local network is no secure context (docs/WEB.md), so the
// browser withholds crypto.randomUUID and the clipboard, which the interface uses throughout. Put
// back here, before anything else loads, as far as a page can; pictures and reading cannot be.

export function randomUuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const hex = [...bytes].map((byte, index) => (index === 6 ? (byte & 0x0f) | 0x40 : index === 8 ? (byte & 0x3f) | 0x80 : byte).toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function copyText(text: string): boolean {
  let copied = false
  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault()
    event.stopImmediatePropagation()
    event.clipboardData?.setData('text/plain', text)
    copied = event.clipboardData !== null
  }
  // Safari only copies where something is selected, and a modal dialog leaves the rest inert.
  const focused = document.activeElement
  const selection = getSelection()
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index)) : []
  const field = document.createElement('textarea')
  field.value = text || ' '
  field.readOnly = true
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
  ;(focused?.closest('dialog') ?? document.body).append(field)
  field.select()
  window.addEventListener('copy', onCopy, true)
  try {
    return document.execCommand('copy') && copied
  } finally {
    window.removeEventListener('copy', onCopy, true)
    field.remove()
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
    if (selection && ranges.length > 0) {
      selection.removeAllRanges()
      for (const range of ranges) selection.addRange(range)
    }
  }
}

const refused = () => Promise.reject(new DOMException('needs a secure page', 'NotAllowedError'))

if (typeof window !== 'undefined' && window.isSecureContext === false) {
  if (!('randomUUID' in crypto)) Object.defineProperty(crypto, 'randomUUID', { value: randomUuid })
  if (!('clipboard' in navigator)) {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: (text: string) => copyText(text) ? Promise.resolve() : refused(), write: refused, readText: refused, read: refused }
    })
  }
}
