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
})
