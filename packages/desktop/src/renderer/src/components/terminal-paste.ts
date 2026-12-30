type PasteKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>

// On Windows Ctrl+V pastes. xterm would send it to the program as ^V and cancel the key, so it is kept
// from xterm and the paste it then makes reaches the terminal as any other. Elsewhere ^V keeps its
// meaning: macOS pastes with Cmd+V and Linux terminals with Ctrl+Shift+V.
export function isTerminalPasteKey(event: PasteKey, windows: boolean): boolean {
  return windows && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'v'
}
