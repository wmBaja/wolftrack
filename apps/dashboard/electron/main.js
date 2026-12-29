import path from 'path'
import { promises as fs } from 'fs'
import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import { fileURLToPath, pathToFileURL } from 'url'
import { createBackendRuntime } from './backendRuntime.js'
import { registerDaqDiscoveryIpc } from './daqDiscovery.js'
import { registerPluginIpc, registerPluginScheme } from './pluginIpc.js'
import { registerWorkspaceIpc } from './workspaceIpc.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Check if running in development
const isDev = process.env.NODE_ENV === 'development'
const dockviewPopoutsEnabled = process.env.WOLFTRACK_ENABLE_DOCKVIEW_POPOUTS === 'true'
const safeMode = process.argv.includes('--safe-mode') || process.env.WOLFTRACK_SAFE_MODE === '1'
if (process.env.WOLFTRACK_PLUGIN_LIFECYCLE_TEST_USER_DATA) {
  app.setPath('userData', process.env.WOLFTRACK_PLUGIN_LIFECYCLE_TEST_USER_DATA)
}

const backendRuntime = createBackendRuntime({ app })
let exitAfterBackendStop = false

async function restartApp() {
  if (process.env.WOLFTRACK_PLUGIN_LIFECYCLE_TEST !== '1') app.relaunch()
  try {
    await backendRuntime.stop()
  } finally {
    exitAfterBackendStop = true
    app.exit(0)
  }
}

registerPluginScheme()
const registerPluginProtocol = registerPluginIpc({
  backendPortPromise: backendRuntime.portPromise,
  backendAuthToken: backendRuntime.authToken,
  restartApp,
  isDev,
  safeMode,
})
backendRuntime.registerIpc(ipcMain)
registerDaqDiscoveryIpc(ipcMain)
registerWorkspaceIpc({
  app,
  ipcMain,
  fileSystem: fs,
  isDev,
  popoutPath: path.join(process.resourcesPath, 'dist', 'dockview-popout.html'),
})

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
    icon: app.isPackaged
      ? path.join(process.resourcesPath, 'dist', 'icon.png')
      : path.join(__dirname, '../public/icon.png'),
  })

  const rendererEntry = app.isPackaged
    ? path.join(process.resourcesPath, 'dist', 'index.html')
    : path.join(__dirname, '../dist/index.html')
  const appUrl = isDev ? 'http://localhost:3000/' : pathToFileURL(rendererEntry).href
  const popoutUrl = isDev
    ? 'http://localhost:3000/dockview-popout.html'
    : pathToFileURL(path.join(process.resourcesPath, 'dist', 'dockview-popout.html')).href
  win.webContents.setWindowOpenHandler(({ url }) => ({
    action:
      url.startsWith(appUrl) || (dockviewPopoutsEnabled && url.startsWith(popoutUrl))
        ? 'allow'
        : 'deny',
  }))
  void loadDashboardRenderer(win, appUrl, rendererEntry).catch((error) => {
    console.error('Dashboard renderer could not be loaded:', error)
  })
  if (isDev) win.webContents.openDevTools()
}

async function loadDashboardRenderer(win, appUrl, rendererEntry) {
  if (!isDev) {
    await win.loadFile(rendererEntry)
    return
  }

  try {
    await win.loadURL(appUrl)
  } catch (error) {
    console.error(`Could not load the Vite dashboard at ${appUrl}:`, error)
    try {
      await fs.access(rendererEntry)
      console.warn(`Loading the built dashboard fallback: ${rendererEntry}`)
      await win.loadFile(rendererEntry)
    } catch (fallbackError) {
      console.error(`Dashboard fallback HTML is unavailable at ${rendererEntry}:`, fallbackError)
      throw fallbackError
    }
  }
}

ipcMain.handle('dialog:openFile', async (_event, filters) => {
  const result = await dialog.showOpenDialog({ properties: ['openFile'], filters })
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths[0]
})

ipcMain.handle('download:file-from-url', async (_event, { url, suggestedFilename }) => {
  const result = await dialog.showSaveDialog({
    defaultPath: path.join(app.getPath('downloads'), path.basename(suggestedFilename)),
  })

  if (result.canceled || !result.filePath) {
    return false
  }

  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to download file (${response.status}).`)
  }

  const data = Buffer.from(await response.arrayBuffer())
  await fs.writeFile(result.filePath, data)
  return true
})

app.whenReady().then(async () => {
  await registerPluginProtocol()
  backendRuntime.start()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('before-quit', (event) => {
  if (exitAfterBackendStop) return
  event.preventDefault()
  void backendRuntime
    .stop()
    .catch((error) => {
      console.error('Could not stop visualizer backend during app shutdown', error)
    })
    .finally(() => {
      exitAfterBackendStop = true
      app.exit(0)
    })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
