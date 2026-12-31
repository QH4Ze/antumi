// A Windows path (C:\x, \\server\share), which core on Windows hands over; either separator goes.
export const isWindowsPath = (path: string) => /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('\\\\')

// An absolute path as a URL's path, each part escaped so a # or a space stays part of the name.
// A Windows one goes as /C:/x, the drive left as it is.
export function urlPath(path: string): string {
  const forward = isWindowsPath(path) ? path.replaceAll('\\', '/') : path
  const rooted = /^[a-zA-Z]:\//.test(forward) ? `/${forward}` : forward
  return rooted.split('/').map((part, index) => (index === 1 && /^[a-zA-Z]:$/.test(part) ? part : encodeURIComponent(part))).join('/')
}

// Send the original Markdown destination for an exact match. Decode local paths once
// on each side and never turn a network URL into a file.
export function replyImagePath(href: string): string | null {
  if (href.length > 32_768 || !/\.(?:png|jpe?g|gif|webp)$/i.test(href)) return null
  let file: string
  try {
    file = decodeURIComponent(href.replace(/^file:\/\/(?=\/)/i, ''))
  } catch {
    return null
  }
  if (/^[\\/]{2}|[\x00-\x1f\x7f?#]/.test(file)) return null
  file = file.replace(/^\/(?=[a-z]:\/)/i, '')
  return file.replace(/^[a-z]:[\\/]/i, '').includes(':') ? null : file
}

// Matches UNC / network share prefixes, including Windows mixed separators like /\host or \/host.
// A WSL distro's share is this machine's own, and where a project opened on Windows may live.
export function isNetworkSharePath(path: string): boolean {
  return /^[\\/]{2}/.test(path) && !/^[\\/]{2}(?:wsl\$|wsl\.localhost)(?:[\\/]|$)/i.test(path)
}

function collapsesToNetworkShare(path: string): boolean {
  if (isNetworkSharePath(path)) return true
  const escaped = path.replaceAll('\\', '/').replaceAll('#', '%23').replaceAll('?', '%3F')
  try {
    return isNetworkSharePath(new URL(escaped, 'http://file').pathname)
  } catch {
    return true
  }
}

// Decodes an antumi-preview://file/... URL the same way Electron main consumes it, rejecting any
// path that becomes a UNC / network share after URL dot-segment normalization or percent-decoding.
export function decodePreviewRequestPath(urlString: string, win32 = false): string | null {
  let url: URL
  try {
    url = new URL(urlString)
  } catch {
    return null
  }
  if (url.host !== 'file') return null
  let named: string
  try {
    named = decodeURIComponent(url.pathname)
  } catch {
    return null
  }
  if (collapsesToNetworkShare(named)) return null
  const spelled = win32 && /^\/[a-zA-Z]:\//.test(named) ? named.slice(1) : named
  if (collapsesToNetworkShare(spelled)) return null
  return spelled
}
