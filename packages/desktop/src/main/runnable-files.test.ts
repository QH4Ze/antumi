import { expect, it } from 'vitest'
import { mayRunWhenOpened } from './runnable-files'

it.each(['run.command', 'RUN.COMMAND', 'a.tool', 'a.sh', 'setup.py', 'Some.app', 'a.pkg', 'a.dmg', 'a.workflow', 'a.scpt', 'a.applescript', 'a.jar', 'a.exe', 'a.msi', 'a.bat', 'a.cmd', 'a.ps1', 'a.vbs', 'a.desktop', 'a.AppImage', 'report.pdf.command', 'a.bat. ', 'a.docm', 'a.xlsm', 'a.ppsm', 'a.vhdx', 'program', '.profile', 'program.'])('takes %s for one that may run', (name) => {
  for (const platform of ['darwin', 'win32', 'linux'] as const) expect(mayRunWhenOpened(name, platform)).toBe(true)
})

it.each(['notes.md', 'report.pdf', 'photo.PNG', 'page.html', 'data.json', 'log.txt', 'main.ts', 'sheet.xlsx', 'command.txt', 'a.zip'])('takes %s for one that is shown', (name) => {
  for (const platform of ['darwin', 'win32', 'linux'] as const) expect(mayRunWhenOpened(name, platform)).toBe(false)
})

it('takes a .js for one that runs only on Windows, which runs it itself', () => {
  expect(mayRunWhenOpened('index.js', 'win32')).toBe(true)
  expect(mayRunWhenOpened('index.js', 'darwin')).toBe(false)
  expect(mayRunWhenOpened('index.js', 'linux')).toBe(false)
})
