import { extname } from 'node:path'

// Types a system runs, installs or mounts when they are opened, rather than shows. The first are asked
// about on every system, scripts whose default app is an editor on some of them included: which app
// that is here is not looked up.
const RUNS = new Set([
  // Shells and scripts.
  'sh', 'bash', 'zsh', 'csh', 'tcsh', 'ksh', 'fish', 'command', 'tool', 'terminal', 'py', 'pyw', 'pyc', 'pyz', 'rb', 'pl', 'php', 'lua', 'tcl', 'jar', 'jnlp',
  // macOS: apps, installers, disk images, automation, and links that open something else.
  'app', 'pkg', 'mpkg', 'dmg', 'iso', 'img', 'workflow', 'action', 'shortcut', 'scpt', 'scptd', 'applescript', 'prefpane', 'saver', 'mobileconfig', 'fileloc', 'inetloc', 'webloc',
  // Windows.
  'exe', 'com', 'scr', 'pif', 'msi', 'msix', 'appx', 'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'vbs', 'vbe', 'wsf', 'wsh', 'hta', 'lnk', 'url', 'reg', 'vhd', 'vhdx', 'dll', 'ocx',
  // Macro-enabled Office documents.
  'docm', 'xlsm', 'pptm', 'ppsm', 'dotm', 'xltm', 'potm', 'xlam', 'ppam',
  // Linux.
  'desktop', 'appimage', 'run', 'bin', 'deb', 'rpm', 'snap', 'flatpak', 'flatpakref'
])
// Source or documents elsewhere, run by Windows itself.
const RUNS_ON_WINDOWS = new Set(['js', 'jse', 'wsc', 'msc', 'msp', 'mst', 'cpl', 'scf', 'inf', 'chm', 'application', 'appref-ms', 'settingcontent-ms', 'library-ms', 'search-ms', 'diagcab'])

// Whether opening a file by this name may run it. One with no extension counts: a program has none.
export function mayRunWhenOpened(name: string, platform: NodeJS.Platform): boolean {
  // Windows drops dots and spaces a name ends with.
  const type = extname(name.replace(/[. ]+$/, '')).slice(1).toLowerCase()
  return !type || RUNS.has(type) || (platform === 'win32' && RUNS_ON_WINDOWS.has(type))
}
