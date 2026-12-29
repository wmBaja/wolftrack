import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { stopChildProcess } from './backendLifecycle.js'

describe('backend process lifecycle', () => {
  it('waits for a graceful child exit', async () => {
    const child = new EventEmitter()
    child.exitCode = null
    child.signalCode = null
    child.kill = () => {
      queueMicrotask(() => {
        child.exitCode = 0
        child.emit('exit', 0, null)
      })
      return true
    }

    await stopChildProcess(child)
    assert.equal(child.exitCode, 0)
  })

  it('force-stops a child that ignores the graceful stop', async () => {
    const child = new EventEmitter()
    child.exitCode = null
    child.signalCode = null
    const signals = []
    child.kill = (signal) => {
      signals.push(signal ?? 'default')
      if (signal === 'SIGKILL') {
        queueMicrotask(() => {
          child.signalCode = 'SIGKILL'
          child.emit('exit', null, 'SIGKILL')
        })
      }
      return true
    }

    await stopChildProcess(child, 5)
    assert.deepEqual(signals, ['SIGTERM', 'SIGKILL'])
  })
})
