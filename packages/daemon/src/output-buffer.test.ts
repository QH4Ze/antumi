import { describe, expect, it } from 'vitest'
import { OutputBuffer } from './output-buffer'

describe('OutputBuffer', () => {
  it('serves incremental fromOffset and maxChars tail slices without joining dropped history', () => {
    const buffer = new OutputBuffer(20)
    expect(buffer.append('aaaaa')).toBe(0)
    expect(buffer.append('bbbbb')).toBe(5)
    expect(buffer.append('ccccc')).toBe(10)
    expect(buffer.append('ddddd')).toBe(15)

    expect(buffer.snapshot({ fromOffset: 20 })).toEqual({ buffer: '', bufferStart: 20, endOffset: 20 })
    expect(buffer.snapshot({ fromOffset: 17 })).toEqual({ buffer: 'ddd', bufferStart: 17, endOffset: 20 })
    expect(buffer.snapshot({ fromOffset: 12 })).toEqual({ buffer: 'cccddddd', bufferStart: 12, endOffset: 20 })
    expect(buffer.snapshot({ maxChars: 7 })).toEqual({ buffer: 'ccddddd', bufferStart: 13, endOffset: 20 })
    expect(buffer.snapshot({ fromOffset: 5, maxChars: 8 })).toEqual({ buffer: 'cccddddd', bufferStart: 12, endOffset: 20 })
    expect(buffer.snapshot()).toEqual({ buffer: 'aaaaabbbbbcccccddddd', bufferStart: 0, endOffset: 20 })
  })

  it('evicts oldest chunks accurately across many appends and compacts the queue', () => {
    const buffer = new OutputBuffer(16)
    for (let i = 0; i < 200; i++) {
      buffer.append(`${String(i).padStart(3, '0')}\n`)
    }
    expect(buffer.endOffset).toBe(800)
    expect(buffer.snapshot()).toEqual({
      buffer: '196\n197\n198\n199\n',
      bufferStart: 784,
      endOffset: 800
    })
    expect(buffer.snapshot({ fromOffset: 100, maxChars: 8 })).toEqual({
      buffer: '198\n199\n',
      bufferStart: 792,
      endOffset: 800
    })
  })

  it('keeps the text and offsets exact while a large chunk is evicted bit by bit', () => {
    const limit = 20_000
    // The cut may fall inside an emoji, whose other half is nothing to compare.
    const whole = (text: string) => text.replace(/^[\uDC00-\uDFFF\uFFFD]/, '')
    const buffer = new OutputBuffer(limit)
    let written = '输出é😀x'.repeat(limit)
    buffer.append(written)
    for (let i = 0; i < 3000; i++) {
      const line = `第 ${i} 行\n`
      written += line
      buffer.append(line)
      if (i % 100 === 0) {
        const { buffer: text, bufferStart, endOffset } = buffer.snapshot({ maxChars: limit - 1 })
        expect([bufferStart, endOffset]).toEqual([written.length - limit + 1, written.length])
        expect(whole(text)).toBe(whole(written.slice(bufferStart)))
      }
    }
    expect(whole(buffer.snapshot().buffer)).toBe(whole(written.slice(-limit)))
  })
})
