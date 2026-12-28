import { z } from 'zod'

export const MAX_FILE_PREVIEW_BYTES = 2 * 1024 * 1024

export const ResolvedFile = z.object({
  path: z.string(),
  root: z.string().nullable(),
  relative: z.string().nullable(),
  kind: z.enum(['file', 'directory'])
})
export type ResolvedFile = z.infer<typeof ResolvedFile>

export const FileRead = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string(), mtimeMs: z.number().optional() }),
  z.object({ kind: z.literal('unavailable'), reason: z.enum(['not-found', 'is-directory', 'binary', 'too-large', 'unreadable']) })
])
export type FileRead = z.infer<typeof FileRead>

// The largest file shown read-only or handed to a plugin's viewer, and the most of it one files.readBytes answers.
export const MAX_FILE_VIEW_BYTES = 25 * 1024 * 1024
export const MAX_FILE_CHUNK_BYTES = 2 * 1024 * 1024
// size and mtimeMs are the file's as the bytes were read: a reader joining chunks starts over when
// they change. Fewer bytes than asked for: the file ends there.
export const FileBytes = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('bytes'), base64: z.string().max(Math.ceil(MAX_FILE_CHUNK_BYTES / 3) * 4), size: z.number().int().nonnegative(), mtimeMs: z.number() }),
  // size: of a file refused for it.
  z.object({ kind: z.literal('unavailable'), reason: z.enum(['not-found', 'is-directory', 'not-a-file', 'too-large', 'unreadable']), size: z.number().int().nonnegative().optional() })
])
export type FileBytes = z.infer<typeof FileBytes>

export const MAX_DIRECTORY_ENTRIES = 5000

// `kind` is what a link points at; `other` is a broken link, a socket or the like.
export const DirectoryEntry = z.object({
  name: z.string(),
  path: z.string(),
  kind: z.enum(['file', 'directory', 'other']),
  symlink: z.boolean()
})
export type DirectoryEntry = z.infer<typeof DirectoryEntry>

export const DirectoryListing = z.object({ entries: z.array(DirectoryEntry), truncated: z.boolean() })
export type DirectoryListing = z.infer<typeof DirectoryListing>

// A conflict means the file changed on disk since the editor read it; `mtimeMs` is null when it is gone.
export const FileWrite = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('saved'), mtimeMs: z.number() }),
  z.object({ kind: z.literal('conflict'), mtimeMs: z.number().nullable() })
])
export type FileWrite = z.infer<typeof FileWrite>
