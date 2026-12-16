import { deflateRawSync, inflateRawSync } from 'zlib'

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})

function crc32(data) {
  let value = 0xffffffff
  for (const byte of data) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8)
  return (value ^ 0xffffffff) >>> 0
}

export function unpackPluginArchive(buffer) {
  const files = new Map()
  let offset = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (offset < 0 || offset + 22 > buffer.length) throw new Error('Invalid plugin archive')
  const count = buffer.readUInt16LE(offset + 10)
  let cursor = buffer.readUInt32LE(offset + 16)
  for (let item = 0; item < count; item++) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Invalid plugin archive directory')
    const method = buffer.readUInt16LE(cursor + 10)
    const checksum = buffer.readUInt32LE(cursor + 16)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const size = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')
    cursor += 46 + nameLength + extraLength + commentLength
    if (name.endsWith('/')) continue
    if (name.startsWith('/') || name.includes('\\') || name.split('/').some((part) =>
      !part || part === '.' || part === '..' || /[<>:"|?*\u0000-\u001f]/.test(part))) {
      throw new Error('Plugin archive contains an unsafe path')
    }
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Invalid plugin archive entry')
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength
    const compressed = buffer.subarray(dataOffset, dataOffset + compressedSize)
    const data = method === 0 ? Buffer.from(compressed) : method === 8 ? inflateRawSync(compressed) : null
    if (!data || data.length !== size || crc32(data) !== checksum) throw new Error(`Invalid plugin archive entry: ${name}`)
    files.set(name, data)
  }
  return files
}

export function packPluginArchive(files) {
  const local = []
  const central = []
  let offset = 0
  for (const [name, dataValue] of files) {
    const nameBuffer = Buffer.from(name)
    const data = Buffer.from(dataValue)
    const compressed = deflateRawSync(data)
    const checksum = crc32(data)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x800, 6)
    head.writeUInt16LE(8, 8); head.writeUInt32LE(checksum, 14); head.writeUInt32LE(compressed.length, 18)
    head.writeUInt32LE(data.length, 22); head.writeUInt16LE(nameBuffer.length, 26)
    local.push(head, nameBuffer, compressed)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6)
    entry.writeUInt16LE(0x800, 8); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(checksum, 16)
    entry.writeUInt32LE(compressed.length, 20); entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(nameBuffer.length, 28); entry.writeUInt32LE(offset, 42)
    central.push(entry, nameBuffer)
    offset += head.length + nameBuffer.length + compressed.length
  }
  const centralSize = central.reduce((sum, item) => sum + item.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.size, 8); end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, ...central, end])
}
