import { describe, expect, it } from 'vitest'
import { antumiAllowsTool } from './antumi-tool-answer'

describe('antumiAllowsTool', () => {
  it('answers for tools that act inside Antumi, and leaves those that reach past it to the agent\'s mode', () => {
    for (const tool of ['mcp__antumi__device_tap', 'antumi.device_open', 'mcp__antumi__browser_click']) expect(antumiAllowsTool(tool)).toBe(true)
    for (const tool of ['mcp__antumi__device_app', 'antumi.device_app', 'mcp__antumi__terminal_run', 'mcp__other__device_tap']) expect(antumiAllowsTool(tool)).toBe(false)
  })
})
