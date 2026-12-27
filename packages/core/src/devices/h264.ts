// H.264 as an encoder writes it (Annex B: start codes, parameter sets in the stream) into what a
// WebCodecs decoder takes: an avcC description, and units whose parts carry their length
// (ISO/IEC 14496-15).

const START_CODE = Buffer.from([0, 0, 1])
const IDR = 5
const SPS = 7
const PPS = 8
const DELIMITER = 9

const typeOf = (unit: Uint8Array) => (unit[0] ?? 0) & 0x1f

export function splitUnits(stream: Uint8Array): Uint8Array[] {
  const data = Buffer.from(stream.buffer, stream.byteOffset, stream.byteLength)
  const units: Uint8Array[] = []
  let at = data.indexOf(START_CODE)
  while (at >= 0) {
    const start = at + START_CODE.length
    at = data.indexOf(START_CODE, start)
    let end = at < 0 ? data.length : at
    // The zero of a four-byte start code, or padding: a unit never ends in one.
    while (end > start && data[end - 1] === 0) end -= 1
    if (end > start) units.push(data.subarray(start, end))
  }
  return units
}

export function codecOf(sps: Uint8Array): string {
  return `avc1.${Buffer.from(sps.subarray(1, 4)).toString('hex')}`
}

export function decoderConfiguration(sps: Uint8Array, pps: Uint8Array): Uint8Array {
  const length = (unit: Uint8Array) => [unit.length >> 8, unit.length & 0xff]
  return Buffer.concat([Buffer.from([1, ...sps.subarray(1, 4), 0xff, 0xe1, ...length(sps)]), sps, Buffer.from([1, ...length(pps)]), pps])
}

export type AvcUnit = {
  // When it differs from the last one.
  description: { data: Uint8Array; codec: string } | null
  // Null for a packet of parameter sets alone.
  data: Uint8Array | null
  key: boolean
}

export class AvcConverter {
  private sps: Uint8Array | null = null
  private pps: Uint8Array | null = null
  private last: Buffer | null = null

  push(packet: Uint8Array): AvcUnit {
    const parts: Uint8Array[] = []
    let key = false
    for (const unit of splitUnits(packet)) {
      const type = typeOf(unit)
      if (type === SPS) this.sps = unit.slice()
      else if (type === PPS) this.pps = unit.slice()
      else if (type !== DELIMITER) {
        key ||= type === IDR
        const length = Buffer.alloc(4)
        length.writeUInt32BE(unit.length)
        parts.push(length, unit)
      }
    }
    let description: AvcUnit['description'] = null
    if (this.sps && this.pps) {
      const data = Buffer.from(decoderConfiguration(this.sps, this.pps))
      if (!this.last?.equals(data)) {
        this.last = data
        description = { data, codec: codecOf(this.sps) }
      }
    }
    return { description, data: parts.length ? Buffer.concat(parts) : null, key }
  }
}
