import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pastePermission, Pasting } from './ios-pasting'

describe('pasting into an app', () => {
  let dir = ''
  let file = ''
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'antumi-paste-'))
    file = path.join(dir, 'TCC.db')
    const database = new DatabaseSync(file)
    database.exec(`CREATE TABLE access (service TEXT, client TEXT, auth_value INTEGER);
      INSERT INTO access VALUES ('kTCCServicePasteboard', 'app.yes', 2), ('kTCCServicePasteboard', 'app.no', 0), ('kTCCServicePasteboard', 'app.asked', 3), ('kTCCServiceCamera', 'app.new', 2)`)
    database.close()
  })
  afterEach(() => rmSync(dir, { recursive: true }))

  function setup() {
    const log: string[] = []
    const pasting = new Pasting('U', { run: async (args) => { log.push(args.slice(2).join(' ')); return '' } }, file, async (ms) => { if (ms > 1_000) log.push('wait') })
    return { log, pasting, paste: (app: string | null) => pasting.into(app, async () => { log.push('paste') }) }
  }

  it('reads what the app has', () => {
    expect(['app.yes', 'app.no', 'app.asked', 'app.new'].map((app) => pastePermission(file, app))).toEqual(['allowed', 'denied', 'ask', 'ask'])
    expect(pastePermission(path.join(dir, 'none.db'), 'app.yes')).toBe('ask')
  })

  it('allows it for the moment, gives the keyboard back, then what the app had', async () => {
    const { log, paste, pasting } = setup()
    await paste('app.new')
    await paste('app.new')
    await vi.waitFor(() => expect(log).toHaveLength(6), 3_000)
    expect(log).toEqual(['grant pasteboard app.new', 'paste', 'app.new', 'paste', 'app.new', 'reset pasteboard app.new'])
    log.length = 0
    await paste('app.no')
    await pasting.close()
    expect(log).toEqual(['grant pasteboard app.no', 'paste', 'app.no', 'revoke pasteboard app.no'])
  })

  it('leaves an allowed app allowed, and opens nothing that is no app', async () => {
    const { log, paste, pasting } = setup()
    await paste('app.yes')
    await paste(null)
    await paste('com.apple.Spotlight')
    await pasting.close()
    expect(log).toEqual(['paste', 'app.yes', 'paste', 'grant pasteboard com.apple.Spotlight', 'paste', 'wait', 'reset pasteboard com.apple.Spotlight'])
  })
})
