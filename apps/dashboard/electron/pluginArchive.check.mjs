import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { packPluginArchive, unpackPluginArchive } from './pluginArchive.js'

describe('plugin archive', () => {
  it('round trips the manifest and plugin assets', () => {
    const original = new Map([
      ['manifest.json', Buffer.from('{"id":"sample-plugin"}')],
      ['ui/index.mjs', Buffer.from('export function activate() {}')],
    ])
    const unpacked = unpackPluginArchive(packPluginArchive(original))
    assert.deepEqual([...unpacked.keys()], [...original.keys()])
    assert.equal(unpacked.get('ui/index.mjs')?.toString(), 'export function activate() {}')
  })

  it('rejects archive entries with path traversal', () => {
    const unsafe = new Map([['../outside', Buffer.from('bad')]])
    assert.throws(() => unpackPluginArchive(packPluginArchive(unsafe)), /unsafe path/)
  })

  it('rejects archives with oversized declared expansion before inflating entries', () => {
    const archive = packPluginArchive(new Map([['manifest.json', Buffer.from('{}')]]))
    const centralDirectory = archive.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    archive.writeUInt32LE(33 * 1024 * 1024, centralDirectory + 24)
    assert.throws(() => unpackPluginArchive(archive), /expanded size limit/)
  })

  it('rejects truncated central directory records cleanly', () => {
    const archive = packPluginArchive(new Map([['manifest.json', Buffer.from('{}')]]))
    assert.throws(() => unpackPluginArchive(archive.subarray(0, archive.length - 30)), /Invalid plugin archive/)
  })
})
