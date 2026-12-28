import { mkdtemp } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

// A folder of its own for one recording or reading, removed by who asked for it. Where the computer's
// users share one temporary folder (Linux), a name known beforehand could be made by another of
// them first, who would then own what the user said and heard.
export function voiceTempDir(parent = os.tmpdir()): Promise<string> {
  return mkdtemp(path.join(parent, 'antumi-voice-'))
}
