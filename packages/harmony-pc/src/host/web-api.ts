import { extname } from 'node:path'
import { PREVIEW_MAX_BYTES, PREVIEW_TYPES } from '@antumi/protocol'
import type { BackendFiles } from '../../../desktop/src/main/linux-backend/backend-elsewhere'
import {
  HostKey,
  HostSwitch,
  NewServer,
  ServerEdit,
  type BackendAccess,
  type ConnectedHost,
  type HostChange,
  type HostPlaces
} from '../../../desktop/src/shared/backend-location'
import type { WebApi, WebApiRequest, WebApiResponse } from './static-server'

// The routes the renderer's desktop bridge reaches over IPC on the desktop; here the same origin
// the page came from carries them, so the settings pages work unchanged. What needs a desktop of
// its own (the ssh startup's progress) stays off.

function json(body: unknown, status = 200): WebApiResponse {
  return { status, body: JSON.stringify(body), type: 'application/json; charset=utf-8' }
}

function plain(status: number, text: string, headers: Record<string, string> = {}): WebApiResponse {
  return { status, body: text, type: 'text/plain; charset=utf-8', headers }
}

// The renderer posts a host or a server and nothing more; anything unparsable is not its ask.
async function readJson(request: WebApiRequest): Promise<unknown> {
  return JSON.parse((await request.body()).toString('utf8'))
}

// The part of the backend these routes reach; the host's answers it, tests stand theirs in.
export interface HostBackendApi {
  access(): Promise<BackendAccess>
  hosts(): Promise<ConnectedHost[]>
  places(): Promise<HostPlaces>
  setOn(host: HostKey, on: boolean): Promise<HostChange>
  addServer(server: NewServer): Promise<HostChange>
  editServer(edit: ServerEdit): Promise<HostChange>
  removeServer(host: HostKey): Promise<HostChange>
  files(): Promise<BackendFiles | null>
}

// One file of the backend's machine, read through whatever way reaches it; the shell wraps the
// answer with the preview's own headers, so only the type and the bytes travel. Opened by its own
// address instead, the file would run as this origin, the API's; the sandbox takes that away.
async function preview(backend: HostBackendApi, request: WebApiRequest): Promise<WebApiResponse> {
  const path = request.query.get('path')
  if (path === null || !path.startsWith('/')) return plain(404, 'Not found')
  const files = await backend.files()
  if (files === null) return plain(404, 'Not found')
  const found = await files.read(path, PREVIEW_MAX_BYTES)
  if (found.kind === 'file') {
    return {
      status: 200,
      body: found.bytes,
      type: PREVIEW_TYPES[extname(found.real).toLowerCase()] ?? 'application/octet-stream',
      headers: { 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox' }
    }
  }
  if (found.kind === 'too-large') return plain(413, 'Payload too large')
  if (found.kind === 'unreachable') return plain(502, 'Unreachable')
  return plain(404, 'Not found')
}

// publish rewrites the host file the shell reads, so a switch the page asked for is seen without a
// restart; a failure of it must not read as a failed switch (the backend did move).
export function createWebApi(backend: HostBackendApi, publish: () => Promise<unknown>): WebApi {
  // What a change came to, as main's IPC answers it; any of them may move the backend.
  const change = <T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, make: (asked: T) => Promise<HostChange>) => async (request: WebApiRequest): Promise<WebApiResponse> => {
    const parsed = schema.safeParse(await readJson(request).catch(() => null))
    if (!parsed.success) return json('failed', 400)
    try {
      const result = await make(parsed.data)
      await publish()
      return json(result)
    } catch (error) {
      console.error(`[antumi] changing the hosts failed: ${error instanceof Error ? error.message : String(error)}`)
      return json('failed')
    }
  }
  const changes = new Map([
    ['/antumi/host-on', change(HostSwitch, ({ host, on }) => backend.setOn(host, on))],
    ['/antumi/server-add', change(NewServer, (server) => backend.addServer(server))],
    ['/antumi/server-edit', change(ServerEdit, (edit) => backend.editServer(edit))],
    ['/antumi/server-remove', change(HostKey, (host) => backend.removeServer(host))]
  ])
  return async (request) => {
    if (request.path === '/antumi/hosts' && request.method === 'GET') return json(await backend.hosts())
    if (request.path === '/antumi/host-places' && request.method === 'GET') return json(await backend.places())
    const changing = changes.get(request.path)
    if (changing !== undefined && request.method === 'POST') return await changing(request)
    if (request.path === '/antumi/backend-access' && request.method === 'GET') return json(await backend.access())
    if (request.path === '/antumi/preview' && request.method === 'GET') return await preview(backend, request)
    return null
  }
}
