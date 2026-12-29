import { open, realpath } from 'node:fs/promises'
import path from 'node:path'
import { MAX_BROWSER_UPLOAD_BYTES } from '@antumi/protocol'
import { Rejection } from './rejection'

const MIME_TYPES: Record<string, string> = { '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json', '.html': 'text/html', '.xml': 'application/xml', '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.zip': 'application/zip', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }

function withinRoot(root: string, target: string): boolean {
  const from = process.platform === 'win32' ? root.toLowerCase() : root
  const to = process.platform === 'win32' ? target.toLowerCase() : target
  const relative = path.relative(from, to)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

async function resolveAllowedRoots(roots: readonly string[]): Promise<string[]> {
  const resolved: string[] = []
  for (const root of roots) {
    if (!root || !path.isAbsolute(root)) continue
    const real = await realpath(root).catch(() => null)
    if (real) resolved.push(real)
  }
  return resolved
}

export async function resolveBrowserUploadPaths(files: readonly string[], allowedRoots?: readonly string[]): Promise<string[]> {
  const roots = allowedRoots !== undefined ? await resolveAllowedRoots(allowedRoots) : null
  const resolved: string[] = []
  for (const file of files) {
    if (!path.isAbsolute(file) || file.includes('\0')) throw new Rejection('browser-upload-file', '上传文件必须使用绝对路径')
    const real = await realpath(file).catch(() => { throw new Rejection('browser-upload-file', `无法读取上传文件：${file}`) })
    if (roots !== null && !roots.some((root) => withinRoot(root, real))) {
      throw new Rejection('browser-upload-denied', `只能上传当前会话项目或产物目录内的文件：${file}`)
    }
    resolved.push(real)
  }
  return resolved
}

// Transfer bytes rather than paths: core and the desktop browser can be on different machines.
export async function browserUploadFiles(files: readonly string[], allowedRoots?: readonly string[]): Promise<Array<{ name: string; mimeType: string; data: string }>> {
  const resolved = await resolveBrowserUploadPaths(files, allowedRoots)
  const result: Array<{ name: string; mimeType: string; data: string }> = []
  let remaining = MAX_BROWSER_UPLOAD_BYTES
  for (const file of resolved) {
    const handle = await open(file, 'r').catch(() => { throw new Rejection('browser-upload-file', `无法读取上传文件：${file}`) })
    try {
      const info = await handle.stat()
      if (!info.isFile()) throw new Rejection('browser-upload-file', `只能上传普通文件：${file}`)
      if (info.size > remaining) throw new Rejection('browser-upload-too-large', '每次上传文件总大小不能超过 20 MiB')
      const chunks: Buffer[] = []
      let length = 0
      while (true) {
        const buffer = Buffer.alloc(Math.min(64 * 1024, remaining - length + 1))
        const { bytesRead } = await handle.read(buffer)
        if (!bytesRead) break
        length += bytesRead
        if (length > remaining) throw new Rejection('browser-upload-too-large', '每次上传文件总大小不能超过 20 MiB')
        chunks.push(buffer.subarray(0, bytesRead))
      }
      remaining -= length
      result.push({ name: path.basename(file), mimeType: MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', data: Buffer.concat(chunks).toString('base64') })
    } finally { await handle.close() }
  }
  return result
}
