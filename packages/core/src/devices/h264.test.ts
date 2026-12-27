import { describe, expect, it } from 'vitest'
import { AvcConverter, splitUnits } from './h264'

const sps = [0x67, 0x42, 0xc0, 0x2a, 0x99]
const pps = [0x68, 0xce, 0x3c]
const start = [0, 0, 0, 1]

describe('H.264 for WebCodecs', () => {
  it('finds the units between start codes of both lengths', () => {
    expect(splitUnits(Uint8Array.from([...start, ...sps, 0, 0, 1, ...pps, 0, 0, 0, 1, 0x65, 0, 3, 7])).map((unit) => [...unit])).toEqual([sps, pps, [0x65, 0, 3, 7]])
    expect(splitUnits(Uint8Array.from([1, 2, 3]))).toEqual([])
  })

  it('describes the picture once, and again when it changes', () => {
    const converter = new AvcConverter()
    const configuration = converter.push(Uint8Array.from([...start, ...sps, ...start, ...pps]))
    expect(configuration.description?.codec).toBe('avc1.42c02a')
    expect([...configuration.description?.data ?? []]).toEqual([1, 0x42, 0xc0, 0x2a, 0xff, 0xe1, 0, 5, ...sps, 1, 0, 3, ...pps])
    expect(configuration.data).toBeNull()
    expect(converter.push(Uint8Array.from([...start, ...sps, ...start, ...pps])).description).toBeNull()
    expect(converter.push(Uint8Array.from([...start, 0x67, 0x64, 0, 0x28, ...start, ...pps])).description?.codec).toBe('avc1.640028')
  })

  it('gives each unit its length, and tells a key frame', () => {
    const converter = new AvcConverter()
    const key = converter.push(Uint8Array.from([...start, 0x09, 0xf0, ...start, 0x65, 1, 2, ...start, 0x65, 3]))
    expect(key).toMatchObject({ key: true, description: null })
    expect([...key.data ?? []]).toEqual([0, 0, 0, 3, 0x65, 1, 2, 0, 0, 0, 2, 0x65, 3])
    expect(converter.push(Uint8Array.from([...start, 0x41, 9])).key).toBe(false)
  })
})
