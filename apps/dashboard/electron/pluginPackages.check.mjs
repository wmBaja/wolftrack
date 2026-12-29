import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { describe, it } from 'node:test'
import { verifyPackage } from './pluginPackages.js'

describe('plugin package verification', () => {
  it('accepts a matching SHA-256 checksum', () => {
    const bytes = Buffer.from('plugin archive')
    const checksum = createHash('sha256').update(bytes).digest('hex')
    assert.equal(verifyPackage(bytes, `${checksum}  test.wtplugin`), checksum)
  })

  it('rejects malformed and mismatched checksums', () => {
    assert.throws(() => verifyPackage(Buffer.from('x'), 'bad'), /SHA-256/)
    assert.throws(() => verifyPackage(Buffer.from('x'), '0'.repeat(64)), /does not match/)
  })
})
