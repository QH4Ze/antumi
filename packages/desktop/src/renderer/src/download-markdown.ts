export function downloadMarkdown(filename: string, markdown: string): void {
  downloadBlob(filename, new Blob([markdown], { type: 'text/markdown;charset=utf-8' }))
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  // Safari reads the blob only after the click, once the user allows the download.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
