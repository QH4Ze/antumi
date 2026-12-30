import { t } from './i18n'
import { useEffect, useState } from 'react'
import { MAX_CHAT_IMAGES_BYTES, type ChatImage, ATTACHMENT_CHUNK_BYTES, IMAGE_MIME_TYPES, MAX_ATTACHMENT_BYTES, MAX_IMAGE_NAME_LENGTH, type RpcConnection, type TaskImage } from '@antumi/protocol'
import { base64ToBytes, bytesToBase64 } from './base64'
import { perform, useCore, useHostKey } from './core-store'
import { useWindow } from './window-store'
import { ImageCache } from './image-cache'
import { hostsReady } from './host-ready'
import { coreOf, perHost } from './hosts'
import type { HostKey } from '../../shared/backend-location'

// Images come from core in chunks and are shown through object URLs; nothing loads from the web.
async function loadImage(host: HostKey, id: string): Promise<string | null> {
  const { rpc } = coreOf(host).getState()
  if (!rpc) {
    return null
  }
  const info = await rpc.call('attachments.stat', { id })
  const parts: Uint8Array<ArrayBuffer>[] = []
  for (let offset = 0; offset < info.size; offset += ATTACHMENT_CHUNK_BYTES) {
    const length = Math.min(ATTACHMENT_CHUNK_BYTES, info.size - offset)
    parts.push(base64ToBytes((await rpc.call('attachments.read', { id, offset, length })).data))
  }
  return URL.createObjectURL(new Blob(parts, { type: info.mime }))
}

const cacheOf = perHost((host) => new ImageCache((id) => loadImage(host, id), (url) => URL.revokeObjectURL(url)), (cache) => cache.clear())

export function useImageUrl(id: string): string | null {
  const cache = cacheOf(useHostKey())
  // One asked for before the host was connected is asked for again then.
  const reached = useCore((s) => s.rpc !== null)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    // No id: the image comes from elsewhere (a file a reply names), not from core.
    if (!id) {
      setUrl(null)
      return
    }
    const handle = cache.acquire(id)
    let live = true
    void handle.url.then((loaded) => {
      if (live) {
        setUrl((shown) => loaded ?? (reached ? null : shown))
      }
    })
    return () => {
      live = false
      handle.release()
    }
  }, [cache, id, reached])
  return url
}

async function clipboardPng(url: string): Promise<Blob> {
  const source = await (await fetch(url)).blob()
  if (source.type === 'image/png') return source
  const bitmap = await createImageBitmap(source)
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('cannot create an image canvas')
    context.drawImage(bitmap, 0, 0)
    return await canvas.convertToBlob({ type: 'image/png' })
  } finally {
    bitmap.close()
  }
}

// Never in a page opened over plain http (web/insecure-page.ts).
export const canCopyImages = (): boolean => globalThis.isSecureContext !== false

// System clipboards reliably accept PNG. Start the write during the click's user activation and
// let ClipboardItem wait for loading and conversion of JPEG, GIF or WebP images.
export function copyImageToClipboard(url: string): Promise<void> {
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': clipboardPng(url) })])
}

// Only image files count; text or HTML on the clipboard alongside them is left alone.
export function imageFilesOf(data: DataTransfer | null): File[] {
  return [...(data?.files ?? [])].filter((file) => IMAGE_MIME_TYPES.some((type) => type === file.type))
}

// A pasted screenshot is called "image.png"; the image's number says more than that.
function nameOf(file: File): string {
  const base = file.name.replace(/\.[^.]+$/, '')
  return base === 'image' ? '' : base.slice(0, MAX_IMAGE_NAME_LENGTH)
}

// The sizes of the images this window uploaded, which a message's own record of them leaves out.
const uploadedBytes = new Map<string, number>()

// The images a message can hold once these are added, in order, and what kept the rest out. One from
// a draft of an earlier window counts as nothing here; core weighs every image as it is sent.
export function roomForImages(current: readonly ChatImage[], added: readonly ChatImage[], limit: number, bytesOf = (id: string) => uploadedBytes.get(id) ?? 0): { images: ChatImage[]; full: 'count' | 'size' | null } {
  const images = [...current]
  const known = new Set(current.map((image) => image.id))
  let bytes = current.reduce((sum, image) => sum + bytesOf(image.id), 0)
  let full: 'count' | 'size' | null = null
  for (const { id, width, height } of added) {
    if (known.has(id)) continue
    if (images.length >= limit) return { images, full: 'count' }
    if (bytes + bytesOf(id) > MAX_CHAT_IMAGES_BYTES) {
      full = 'size'
      continue
    }
    known.add(id)
    bytes += bytesOf(id)
    images.push({ id, width, height })
  }
  return { images, full }
}

export async function uploadImageFiles(host: HostKey, files: readonly File[], onError?: (message: string) => void): Promise<TaskImage[]> {
  const uploaded: TaskImage[] = []
  for (const file of files) {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      useWindow.setState({ error: t('attachmentImages.exceeds10mbAndWasNotAdded', { value1: file.name }) })
      continue
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    const info = await perform(host, async (rpc) => {
      const uploadId = await uploadAttachment(rpc, bytes)
      return rpc.call('attachments.commit', { uploadId })
    }, onError)
    if (info) {
      uploadedBytes.set(info.id, info.size)
      uploaded.push({ id: info.id, name: nameOf(file), width: info.width, height: info.height })
    }
  }
  return uploaded
}

// Images one host keeps, put on another, which numbers them itself. Null where any did not get there,
// tried once more as a connection made again in between leaves the first attempt short.
export async function moveImages(from: HostKey, to: HostKey, images: readonly TaskImage[]): Promise<TaskImage[] | null> {
  if (images.length === 0) return []
  await hostsReady(from, to)
  const moved = await putImages(from, to, images)
  if (moved) return moved
  await hostsReady(from, to)
  return putImages(from, to, images)
}

async function putImages(from: HostKey, to: HostKey, images: readonly TaskImage[]): Promise<TaskImage[] | null> {
  const cache = cacheOf(from)
  const files: File[] = []
  for (const { id } of images) {
    const held = cache.acquire(id)
    try {
      const url = await held.url
      if (!url) return null
      const blob = await (await fetch(url)).blob()
      files.push(new File([blob], 'image', { type: blob.type }))
    } finally {
      held.release()
    }
  }
  const moved = await uploadImageFiles(to, files, () => {})
  return moved.length === images.length ? moved.map((image, index) => ({ ...image, name: images[index]?.name ?? '' })) : null
}

export async function uploadAttachment(rpc: Pick<RpcConnection, 'call'>, bytes: Uint8Array): Promise<string> {
  const { uploadId } = await rpc.call('attachments.begin', { size: bytes.byteLength })
  for (let offset = 0; offset < bytes.byteLength; offset += ATTACHMENT_CHUNK_BYTES) {
    await rpc.call('attachments.append', { uploadId, offset, data: bytesToBase64(bytes.subarray(offset, offset + ATTACHMENT_CHUNK_BYTES)) })
  }
  return uploadId
}
