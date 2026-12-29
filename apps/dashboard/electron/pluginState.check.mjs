import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readPluginStateFile } from './pluginState.js'

describe('plugin state reads', () => {
  it('treats only a missing state file as an empty registry', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'wolftrack-plugin-state-'))
    try {
      const statePath = path.join(directory, 'state.json')
      assert.deepEqual(await readPluginStateFile(statePath, { readFile }), { plugins: [] })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('rejects malformed state without changing the existing file', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'wolftrack-plugin-state-'))
    const statePath = path.join(directory, 'state.json')
    const original = '{"plugins":'
    try {
      await writeFile(statePath, original)
      await assert.rejects(readPluginStateFile(statePath, { readFile }), /not valid JSON/)
      assert.equal(await readFile(statePath, 'utf8'), original)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('rejects unreadable state instead of replacing it with an empty registry', async () => {
    const error = Object.assign(new Error('permission denied'), { code: 'EACCES' })
    await assert.rejects(
      readPluginStateFile('/private/state.json', { readFile: async () => { throw error } }),
      /Could not read plugin state/,
    )
  })
})
