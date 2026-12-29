import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const DEFAULT_STOP_TIMEOUT_MS = 5_000
const execFileAsync = promisify(execFile)

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timer)
      child.removeListener('exit', onExit)
      child.removeListener('error', onError)
      if (error) reject(error)
      else resolve()
    }
    const onExit = () => finish()
    const onError = (error) => finish(error)
    const timer = setTimeout(() => finish(new Error('Timed out waiting for child process to exit')), timeoutMs)
    child.once('exit', onExit)
    child.once('error', onError)
  })
}

async function stopProcessTree(child, signal, platform) {
  if (platform === 'win32' && child.pid) {
    await execFileAsync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true })
    return
  }
  if (platform !== 'win32' && child.pid && platform === process.platform) {
    try {
      process.kill(-child.pid, signal)
      return
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
  child.kill(signal)
}

export async function stopChildProcess(
  child,
  timeoutMs = DEFAULT_STOP_TIMEOUT_MS,
  platform = process.platform,
) {
  if (child.exitCode !== null || child.signalCode !== null) return
  try {
    await stopProcessTree(child, 'SIGTERM', platform)
    await waitForExit(child, timeoutMs)
  } catch {
    await stopProcessTree(child, 'SIGKILL', platform)
    await waitForExit(child, timeoutMs)
  }
}
