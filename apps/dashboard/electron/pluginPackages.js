import { createHash, timingSafeEqual } from 'node:crypto'

function parseChecksum(value) {
  const match = String(value).trim().match(/^([a-f\d]{64})(?:\s+\*?.*)?$/i)
  if (!match) throw new Error('Plugin checksum must contain a SHA-256 digest')
  return Buffer.from(match[1].toLowerCase(), 'hex')
}

export function verifyPackage(packageBytes, checksumText) {
  const expected = parseChecksum(checksumText)
  const actual = createHash('sha256').update(packageBytes).digest()
  if (!timingSafeEqual(actual, expected)) throw new Error('Plugin SHA-256 checksum does not match')
  return actual.toString('hex')
}
