import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { waitForBackendReady } from './backendReadiness.js'
import { stopChildProcess } from './backendLifecycle.js'

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url))

export function createBackendRuntime({
  app,
  spawnProcess = spawn,
  waitForReady = waitForBackendReady,
  stopProcess = stopChildProcess,
  env = process.env,
  platform = process.platform,
  resourcesPath = process.resourcesPath,
}) {
  let backendProcess = null
  let backendStopPromise = null
  let readinessStarted = false
  let readinessSettled = false
  let resolvePort
  let rejectPort
  const authToken = randomBytes(32).toString('hex')
  const portPromise = new Promise((resolve, reject) => {
    resolvePort = resolve
    rejectPort = reject
  })

  function resolveBackendPort(port) {
    if (readinessSettled) return
    readinessSettled = true
    resolvePort(port)
  }

  function rejectBackendPort(error) {
    if (readinessSettled) return
    readinessSettled = true
    rejectPort(error)
  }

  async function stop() {
    if (backendStopPromise) return backendStopPromise
    const child = backendProcess
    if (!child) return
    backendStopPromise = (async () => {
      try {
        await stopProcess(child)
      } catch (error) {
        console.error('Could not stop visualizer backend', error)
      }
      if (backendProcess === child) backendProcess = null
    })()
    try {
      await backendStopPromise
    } finally {
      backendStopPromise = null
    }
  }

  function start() {
    const executableName =
      platform === 'win32' ? 'wolftrack-visualizer.exe' : 'wolftrack-visualizer'
    const userDataPath = app.getPath('userData')
    const backendEnv = {
      ...env,
      APP_LOG_DIR: path.join(userDataPath, 'backend_logs'),
      WOLFTRACK_USER_DATA: userDataPath,
      WOLFTRACK_PLUGIN_STATE: path.join(userDataPath, 'plugins', 'state.json'),
      WOLFTRACK_AUTH_TOKEN: authToken,
    }

    let backendPath
    let childArgs
    let cwd
    if (app.isPackaged) {
      cwd = path.join(resourcesPath, 'backend')
      backendPath = path.join(cwd, executableName)
      childArgs = []
    } else {
      cwd = env.WOLFTRACK_VISUALIZER_DIR || path.join(moduleDirectory, '../../visualizer')
      backendPath = path.join(cwd, 'src/app.py')
      childArgs = ['run', 'python', backendPath]
      backendPath = 'uv'
    }

    backendProcess = spawnProcess(backendPath, childArgs, {
      cwd,
      env: backendEnv,
      detached: platform !== 'win32',
    })

    backendProcess.stdout.on('data', (data) => {
      const output = data.toString()
      console.log(`Backend: ${output}`)
      if (readinessStarted || !output.includes('WOLFTRACK_WS_PORT=')) return
      const match = output.match(/WOLFTRACK_WS_PORT=(\d+)/)
      if (!match?.[1]) return
      readinessStarted = true
      const port = match[1]
      env.WOLFTRACK_WS_PORT = port
      void waitForReady({ port, token: authToken })
        .then(() => resolveBackendPort(port))
        .catch(rejectBackendPort)
    })

    backendProcess.stderr.on('data', (data) => console.error(`Backend Error: ${data.toString()}`))
    backendProcess.on('error', rejectBackendPort)
    backendProcess.on('exit', (code, signal) => {
      if (!readinessSettled) {
        rejectBackendPort(
          new Error(
            `Visualizer backend exited before becoming ready (code=${code}, signal=${signal}).`,
          ),
        )
      }
    })
  }

  function registerIpc(ipcMain) {
    ipcMain.handle('get-backend-port', async () => await portPromise)
    ipcMain.handle('get-backend-auth-token', async () => authToken)
  }

  return { authToken, portPromise, registerIpc, start, stop }
}
