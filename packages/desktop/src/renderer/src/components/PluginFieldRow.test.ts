import { isValidElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginSettingField } from '@antumi/protocol'
import { PluginFieldRow } from './PluginFieldRow'

const bridge = vi.hoisted(() => ({ canPickFolder: vi.fn(() => true), pickFolder: vi.fn<(host: string, start?: string, title?: string) => Promise<string | null>>() }))
vi.mock('../desktop-bridge', () => bridge)
vi.mock('../core-store', () => ({ useHostKey: () => 'server-1' }))

type Element = { type: unknown; props: { children?: ReactNode; onClick?: () => void } }
const elements = (node: ReactNode): Element[] => Array.isArray(node) ? node.flatMap(elements) : isValidElement<Element['props']>(node) ? [node, ...elements(node.props.children)] : []
const library: PluginSettingField = { key: 'library', type: 'text', label: 'Library', required: true, folder: true }
const row = (field: PluginSettingField, value: string, onChange = vi.fn()) => ({ onChange, button: elements(PluginFieldRow({ field, value, idPrefix: 'x', onChange })).find((each) => each.type === 'button') })

describe('a setting that is a folder', () => {
  beforeEach(() => { vi.clearAllMocks(); bridge.canPickFolder.mockReturnValue(true) })

  it('takes the folder picked on the plugin\'s own host, and keeps what it had when none is', async () => {
    const { button, onChange } = row(library, '/notes')
    bridge.pickFolder.mockResolvedValueOnce(null).mockResolvedValueOnce('/library')
    button?.props.onClick?.()
    await vi.waitFor(() => expect(bridge.pickFolder).toHaveBeenCalledWith('server-1', '/notes', 'Library'))
    expect(onChange).not.toHaveBeenCalled()
    button?.props.onClick?.()
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith('/library'))
  })

  it('offers no picker on another text, nor where there is none to open', () => {
    expect(row({ ...library, folder: undefined }, '').button).toBeUndefined()
    bridge.canPickFolder.mockReturnValue(false)
    expect(row(library, '').button).toBeUndefined()
  })
})
