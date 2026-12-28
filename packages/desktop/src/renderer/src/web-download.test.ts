import { afterEach, expect, it, vi } from 'vitest'
import { MAX_FILE_CHUNK_BYTES } from '@antumi/protocol'
import { downloadWebFile } from './file-actions'
import { downloadBlob } from './download-markdown'
import { connected, fakeCore } from './test-two-hosts'
import { removeHost } from './hosts'
import { useWindow } from './window-store'

vi.mock('./download-markdown', () => ({ downloadBlob: vi.fn() }))

const scope = { conversationId: null, roots: ['C:/work'] }
const file = { path: 'C:/Downloads/测试 & setup.cmd', kind: 'file', relative: null, root: null }

afterEach(() => {
  removeHost('local')
  useWindow.setState({ error: null })
  vi.clearAllMocks()
})

it.each([0, 1, MAX_FILE_CHUNK_BYTES, MAX_FILE_CHUNK_BYTES + 1])('preserves all %i bytes and only the basename', async (size) => {
  const content = Buffer.alloc(size, Buffer.from([0, 255, 13, 10]))
  let next = 0
  const source = fakeCore({
    'files.resolve': () => file,
    'files.readBytes': () => {
      const bytes = content.subarray(next, next + MAX_FILE_CHUNK_BYTES)
      next += bytes.length
      return { kind: 'bytes', size, mtimeMs: 1, base64: bytes.toString('base64') }
    }
  })
  connected('local', { rpc: source.rpc })
  await downloadWebFile('local', scope, file.path)
  expect(source.params('files.readBytes')).toEqual(Array.from({ length: Math.max(1, Math.ceil(size / MAX_FILE_CHUNK_BYTES)) }, (_, i) =>
    ({ roots: scope.roots, path: file.path, offset: i * MAX_FILE_CHUNK_BYTES, length: MAX_FILE_CHUNK_BYTES, download: true })))
  expect(downloadBlob).toHaveBeenCalledExactlyOnceWith('测试 & setup.cmd', expect.any(Blob))
  const blob = vi.mocked(downloadBlob).mock.calls[0]![1]
  expect(Buffer.from(await blob.arrayBuffer()).equals(content)).toBe(true)
})

it.each(['directory', 'missing', 'too-large', 'unreadable', 'changing'])('does not save a partial download for %s', async (reason) => {
  let version = 0
  const source = fakeCore({
    'files.resolve': () => reason === 'missing' ? null : reason === 'directory' ? { ...file, kind: reason } : file,
    'files.readBytes': () => reason === 'changing'
      ? { kind: 'bytes', size: 2, base64: 'AA==', mtimeMs: ++version }
      : { kind: 'unavailable', reason }
  })
  connected('local', { rpc: source.rpc })
  await downloadWebFile('local', scope, file.path)
  expect(downloadBlob).not.toHaveBeenCalled()
  expect(useWindow.getState().error).toBeTruthy()
})
