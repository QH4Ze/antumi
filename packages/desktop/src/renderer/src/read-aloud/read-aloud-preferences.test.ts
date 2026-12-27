import { describe, expect, it } from 'vitest'
import { READ_ALOUD_PRESET_INFO } from '../../../shared/read-aloud'
import { DEFAULT_READ_ALOUD_PREFERENCES, ReadAloudPreferences, voiceOf } from './read-aloud-preferences'
import { isReady, localModelOf } from './read-aloud-readiness'

const cloud = { ...DEFAULT_READ_ALOUD_PREFERENCES, engine: 'cloud' as const }

describe('ReadAloudPreferences', () => {
  it('is off by default, and keeps the rest when one value is unreadable', () => {
    expect(DEFAULT_READ_ALOUD_PREFERENCES).toMatchObject({ enabled: false, auto: false, engine: 'local' })
    expect(ReadAloudPreferences.parse({ enabled: true, speed: 9, qwenVoice: 'gone' })).toMatchObject({ enabled: true, speed: 1.25, qwenVoice: 'vivian' })
    expect(ReadAloudPreferences.parse(null)).toEqual(DEFAULT_READ_ALOUD_PREFERENCES)
  })

  it('starts on the first service’s own model and a voice it has', () => {
    const { model, voices } = READ_ALOUD_PRESET_INFO.siliconflow
    expect(DEFAULT_READ_ALOUD_PREFERENCES.model).toBe(model)
    expect(voices.map(({ id }) => id)).toContain(DEFAULT_READ_ALOUD_PREFERENCES.voice)
  })

  it('asks for the speaker or the service picked', () => {
    expect(voiceOf(DEFAULT_READ_ALOUD_PREFERENCES, 'qwen')).toEqual({ engine: 'qwen', speaker: 'vivian' })
    expect(voiceOf(DEFAULT_READ_ALOUD_PREFERENCES, 'kokoro')).toEqual({ engine: 'kokoro', speaker: 'female-1' })
    expect(voiceOf(cloud, 'qwen')).toMatchObject({ engine: 'cloud', preset: 'siliconflow', voice: 'claire' })
  })
})

const install = (model: 'qwen' | 'kokoro', supported: boolean, ready = false) => ({
  model, supported, ready, diskBytes: 0, downloading: false, bytesDownloaded: 0, bytesTotal: 1, extracting: false, sourceLabel: null, noGraphicsCard: false, error: null
})

describe('localModelOf', () => {
  const picked = (localModel: 'qwen' | 'kokoro' | null) => ({ ...DEFAULT_READ_ALOUD_PREFERENCES, localModel })
  it('is the one picked, or the better one, where this computer runs it', () => {
    expect(localModelOf(picked(null), { installs: { qwen: install('qwen', true) } })).toBe('qwen')
    expect(localModelOf(picked('kokoro'), { installs: { qwen: install('qwen', true) } })).toBe('kokoro')
    expect(localModelOf(picked('qwen'), { installs: { qwen: install('qwen', false) } })).toBe('kokoro')
  })

  it('makes reading ready by its own files alone', () => {
    const installs = { qwen: install('qwen', true), kokoro: install('kokoro', true, true) }
    expect(isReady(picked(null), { installs, secrets: {} })).toBe(false)
    expect(isReady(picked('kokoro'), { installs, secrets: {} })).toBe(true)
  })
})

describe('isReady', () => {
  const saved = { hasApiKey: true, encryptionAvailable: true }
  it('wants a key only where the service does', () => {
    expect(isReady(cloud, { installs: {}, secrets: {} })).toBe(false)
    expect(isReady(cloud, { installs: {}, secrets: { aliyun: saved } })).toBe(false)
    expect(isReady(cloud, { installs: {}, secrets: { siliconflow: saved } })).toBe(true)
    expect(isReady({ ...cloud, preset: 'custom' }, { installs: {}, secrets: {} })).toBe(true)
    expect(isReady({ ...cloud, preset: 'custom', model: ' ' }, { installs: {}, secrets: {} })).toBe(false)
  })
})
