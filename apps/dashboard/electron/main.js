import path from 'path'
import { promises as fs } from 'fs'
import { spawn } from 'child_process'
import { randomBytes } from 'crypto'
import { app, BrowserWindow, ipcMain, dialog, protocol } from 'electron'
import { fileURLToPath, pathToFileURL } from 'url'
import { waitForBackendReady } from './backendReadiness.js'
import { unpackPluginArchive } from './pluginArchive.js'

protocol.registerSchemesAsPrivileged([{
  scheme: 'wolftrack-plugin', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}])

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Check if running in development
const isDev = process.env.NODE_ENV === 'development';
const dockviewPopoutsEnabled = process.env.WOLFTRACK_ENABLE_DOCKVIEW_POPOUTS === 'true';
const safeMode = process.argv.includes('--safe-mode') || process.env.WOLFTRACK_SAFE_MODE === '1'
const pluginMimeTypes = {
  '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.wasm': 'application/wasm',
}

function pluginRoot() { return path.join(app.getPath('userData'), 'plugins') }
function pluginStatePath() { return path.join(pluginRoot(), 'state.json') }
async function confirmBackendRestart(plugin, action) {
  const result = await dialog.showMessageBox(BrowserWindow.getFocusedWindow(), {
    type: 'warning',
    title: 'Restart backend',
    message: `${plugin.name ?? plugin.id} includes a backend component. Restarting WolfTrack will disconnect the live DAQ session.`,
    detail: `Restart the backend now to ${action}?`,
    buttons: ['Restart now', 'Later'],
    defaultId: 1,
    cancelId: 1,
  })
  return result.response === 0
}
function isApiCompatible(range, hostVersion) {
  if (range === '*') return true
  const wanted = range.match(/^(\^|~)?(\d+)\.(\d+)\.(\d+)$/)
  const host = hostVersion.match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!wanted || !host) return false
  const [, operator, major, minor, patch] = wanted
  const [hostMajor, hostMinor, hostPatch] = host.slice(1).map(Number)
  const wantedMajor = Number(major)
  const wantedMinor = Number(minor)
  const wantedPatch = Number(patch)
  if (!operator) return wantedMajor === hostMajor && wantedMinor === hostMinor && wantedPatch === hostPatch
  if (operator === '^') {
    if (wantedMajor > 0) return hostMajor === wantedMajor
      && (hostMinor > wantedMinor || (hostMinor === wantedMinor && hostPatch >= wantedPatch))
    if (wantedMinor > 0) return hostMajor === 0 && hostMinor === wantedMinor && hostPatch >= wantedPatch
    return hostMajor === 0 && hostMinor === 0 && hostPatch === wantedPatch
  }
  return wantedMajor === hostMajor && wantedMinor === hostMinor && hostPatch >= wantedPatch
}
async function assertPluginCompatible(manifest) {
  const port = await backendPortPromise
  const response = await fetch(`http://127.0.0.1:${port}/api/version`, {
    headers: { Authorization: `Bearer ${backendAuthToken}` },
  })
  if (!response.ok) throw new Error(`Could not verify plugin compatibility (${response.status})`)
  const version = await response.json()
  if (!isApiCompatible(manifest.engines?.dashboardApi ?? '', '1.0.0')
    || !isApiCompatible(manifest.engines?.visualizerApi ?? '', version.visualizerApi ?? '')) {
    throw new Error('Plugin API version is incompatible with this WolfTrack version')
  }
}
async function restartApp() {
  app.relaunch()
  app.exit(0)
}
async function callBackendPluginAction(id, action) {
  const port = process.env.WOLFTRACK_WS_PORT
  if (!port) return
  try {
    await fetch(`http://127.0.0.1:${port}/api/system/plugins/${encodeURIComponent(id)}/${action}`, {
      method: 'POST', headers: { Authorization: `Bearer ${backendAuthToken}` },
    })
  } catch (error) { console.warn(`Could not ${action} backend plugin ${id}`, error) }
}
async function readPluginState() {
  try {
    const state = JSON.parse(await fs.readFile(pluginStatePath(), 'utf8'))
    return Array.isArray(state.plugins) ? state : { plugins: [] }
  } catch { return { plugins: [] } }
}
async function writePluginState(state) {
  await fs.mkdir(pluginRoot(), { recursive: true })
  const temp = `${pluginStatePath()}.tmp`
  await fs.writeFile(temp, JSON.stringify(state, null, 2))
  await fs.rename(temp, pluginStatePath())
}
function safePluginPath(value) {
  return typeof value === 'string' && value.length > 0 && !path.posix.isAbsolute(value)
    && !path.win32.isAbsolute(value) && !value.includes('\\')
    && value.split('/').every((part) => part && part !== '.' && part !== '..'
      && !/[<>:"|?*\u0000-\u001f]/.test(part))
}
function validateInstalledManifest(manifest) {
  const validAsset = (value) => safePluginPath(value)
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(manifest.id ?? '')
    || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(manifest.version ?? '')
    || typeof manifest.name !== 'string' || !manifest.name.trim()
    || typeof manifest.engines?.dashboardApi !== 'string' || typeof manifest.engines?.visualizerApi !== 'string'
    || !validAsset(manifest.ui?.entry) || (manifest.ui?.css !== undefined && !validAsset(manifest.ui.css))
    || (manifest.backend !== undefined && !validAsset(manifest.backend))) {
    throw new Error('Plugin manifest is invalid')
  }
  const validPermissions = ['data:read', 'storage', 'backend']
  if (manifest.permissions !== undefined && (!Array.isArray(manifest.permissions)
    || manifest.permissions.some((permission) => !validPermissions.includes(permission)))) {
    throw new Error('Plugin manifest permissions are invalid')
  }
  if (manifest.contributes !== undefined && (!manifest.contributes || typeof manifest.contributes !== 'object'
    || Array.isArray(manifest.contributes) || Object.values(manifest.contributes).some((values) =>
      !Array.isArray(values) || values.some((value) => typeof value !== 'string')))) {
    throw new Error('Plugin manifest contributions are invalid')
  }
  return manifest
}

async function installPluginArchive(filePath) {
  if (!filePath.toLowerCase().endsWith('.wtplugin')) throw new Error('Choose a .wtplugin file')
  const files = unpackPluginArchive(await fs.readFile(filePath))
  const manifestBytes = files.get('manifest.json')
  if (!manifestBytes) throw new Error('Plugin archive is missing manifest.json')
  const manifest = validateInstalledManifest(JSON.parse(manifestBytes.toString('utf8')))
  if (!files.has(manifest.ui.entry) || (manifest.ui.css && !files.has(manifest.ui.css))
    || (manifest.backend && !files.has(manifest.backend))) throw new Error('Plugin archive is missing a manifest asset')
  const target = path.join(pluginRoot(), manifest.id, manifest.version)
  const staging = `${target}.staging-${process.pid}`
  await fs.rm(staging, { recursive: true, force: true })
  await fs.mkdir(staging, { recursive: true })
  try {
    for (const [name, data] of files) {
      if (!safePluginPath(name)) throw new Error('Plugin archive contains an unsafe path')
      const destination = path.join(staging, ...name.split('/'))
      await fs.mkdir(path.dirname(destination), { recursive: true })
      await fs.writeFile(destination, data)
    }
    await fs.rm(target, { recursive: true, force: true })
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.rename(staging, target)
  } catch (error) {
    await fs.rm(staging, { recursive: true, force: true })
    throw error
  }
  const state = await readPluginState()
  state.plugins = state.plugins.filter((item) => item.id !== manifest.id)
  state.plugins.push({ id: manifest.id, version: manifest.version, path: target, enabled: false })
  await writePluginState(state)
  return { id: manifest.id, version: manifest.version, enabled: false, backend: Boolean(manifest.backend), name: manifest.name, manifest }
}

async function registerPluginProtocol() {
  await protocol.handle('wolftrack-plugin', async (request) => {
    const url = new URL(request.url)
    const [version, ...parts] = decodeURIComponent(url.pathname).split('/').filter(Boolean)
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(url.hostname) || !version || !parts.length
      || parts.some((part) => part === '.' || part === '..' || part.includes('\\')
        || /[<>:"|?*\u0000-\u001f]/.test(part))) {
      return new Response('Invalid plugin path', { status: 400 })
    }
    const state = await readPluginState()
    const plugin = state.plugins.find((item) => item.id === url.hostname && item.version === version)
    if (!plugin) return new Response('Plugin not found', { status: 404 })
    const root = path.resolve(plugin.path)
    const file = path.resolve(root, ...parts)
    if (!file.startsWith(`${root}${path.sep}`)) return new Response('Invalid plugin path', { status: 400 })
    try {
      const realRoot = await fs.realpath(root)
      const realFile = await fs.realpath(file)
      if (!realFile.startsWith(`${realRoot}${path.sep}`)) return new Response('Invalid plugin path', { status: 400 })
      const data = await fs.readFile(realFile)
      return new Response(data, { headers: {
        'Content-Type': pluginMimeTypes[path.extname(realFile).toLowerCase()] ?? 'application/octet-stream',
        'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff',
      } })
    } catch { return new Response('Plugin file not found', { status: 404 }) }
  })
}

ipcMain.handle('plugins:list', async () => {
  const state = await readPluginState()
  const plugins = await Promise.all(state.plugins.map(async (item) => {
    try { return { ...item, manifest: JSON.parse(await fs.readFile(path.join(item.path, 'manifest.json'), 'utf8')) } }
    catch (error) { return { ...item, manifestError: String(error) } }
  }))
  return { safeMode, plugins }
})
ipcMain.handle('plugins:choose-install', async () => {
  const result = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'WolfTrack Plugin', extensions: ['wtplugin'] }] })
  if (result.canceled || !result.filePaths[0]) return null
  const installed = await installPluginArchive(result.filePaths[0])
  if (installed.backend) await assertPluginCompatible(installed.manifest)
  const restartBackend = installed.backend && await confirmBackendRestart(installed, 'enable its backend routes')
  if (installed.backend && restartBackend) {
    const state = await readPluginState()
    const plugin = state.plugins.find((item) => item.id === installed.id)
    if (plugin) plugin.enabled = true
    await writePluginState(state)
    await callBackendPluginAction(installed.id, 'load')
    await restartApp()
  } else if (installed.backend) {
    await callBackendPluginAction(installed.id, 'unload')
  }
  return { id: installed.id, version: installed.version, enabled: installed.enabled, backend: installed.backend, name: installed.name }
})
ipcMain.handle('plugins:load-unpacked', async () => {
  if (app.isPackaged) throw new Error('Load unpacked is available only in development builds')
  const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
  if (result.canceled || !result.filePaths[0]) return null
  const root = result.filePaths[0]
  const manifest = validateInstalledManifest(JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8')))
  if (!await fs.stat(path.join(root, manifest.ui.entry)).catch(() => null)) throw new Error('Plugin UI entry was not found')
  const state = await readPluginState()
  state.plugins = state.plugins.filter((item) => item.id !== manifest.id)
  state.plugins.push({ id: manifest.id, version: manifest.version, path: root, enabled: false, unpacked: true })
  await writePluginState(state)
  const installed = { id: manifest.id, version: manifest.version, enabled: false, backend: Boolean(manifest.backend), name: manifest.name }
  if (installed.backend) await assertPluginCompatible(manifest)
  const restartBackend = installed.backend && await confirmBackendRestart(installed, 'enable its backend routes')
  if (installed.backend && restartBackend) {
    const nextState = await readPluginState()
    const plugin = nextState.plugins.find((item) => item.id === installed.id)
    if (plugin) plugin.enabled = true
    await writePluginState(nextState)
    await callBackendPluginAction(installed.id, 'load')
    await restartApp()
  } else if (installed.backend) {
    await callBackendPluginAction(installed.id, 'unload')
  }
  return installed
})
ipcMain.handle('plugins:set-enabled', async (_event, id, enabled) => {
  const state = await readPluginState()
  const plugin = state.plugins.find((item) => item.id === id)
  if (!plugin) throw new Error('Plugin is not installed')
  const wasEnabled = plugin.enabled
  const next = Boolean(enabled) && !safeMode
  let manifest = {}
  try { manifest = JSON.parse(await fs.readFile(path.join(plugin.path, 'manifest.json'), 'utf8')) }
  catch { /* The renderer reports malformed manifests. */ }
  if (manifest.backend && plugin.enabled !== next) {
    if (next) await assertPluginCompatible(manifest)
    if (!await confirmBackendRestart(manifest, next ? 'enable its backend routes' : 'disable its backend routes')) return plugin.enabled
  }
  plugin.enabled = next
  await writePluginState(state)
  if (manifest.backend && wasEnabled !== plugin.enabled) {
    await callBackendPluginAction(id, next ? 'load' : 'unload')
    await restartApp()
  }
  return plugin.enabled
})
ipcMain.handle('plugins:uninstall', async (_event, id) => {
  const state = await readPluginState()
  const index = state.plugins.findIndex((item) => item.id === id)
  if (index < 0) return false
  const plugin = state.plugins[index]
  let manifest = {}
  try { manifest = JSON.parse(await fs.readFile(path.join(plugin.path, 'manifest.json'), 'utf8')) }
  catch { /* A malformed plugin can still be removed. */ }
  if (manifest.backend && !await confirmBackendRestart(manifest, 'remove its backend component')) return false
  state.plugins.splice(index, 1)
  if (manifest.backend) await callBackendPluginAction(id, 'unload')
  if (!plugin.unpacked) await fs.rm(plugin.path, { recursive: true, force: true })
  await writePluginState(state)
  if (manifest.backend) await restartApp()
  return true
})

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    },
    icon: app.isPackaged
      ? path.join(process.resourcesPath, 'dist', 'icon.png')
      : path.join(__dirname, '../public/icon.png')
  });

  const rendererEntry = app.isPackaged
    ? path.join(process.resourcesPath, 'dist', 'index.html')
    : path.join(__dirname, '../dist/index.html')
  const appUrl = isDev ? 'http://localhost:3000/' : pathToFileURL(rendererEntry).href
  const popoutUrl = isDev
    ? 'http://localhost:3000/dockview-popout.html'
    : pathToFileURL(path.join(process.resourcesPath, 'dist', 'dockview-popout.html')).href
  win.webContents.setWindowOpenHandler(({ url }) => ({
    action: url.startsWith(appUrl) || (dockviewPopoutsEnabled && url.startsWith(popoutUrl)) ? 'allow' : 'deny',
  }))

  // In development, load from dev server
  // In production, load from built files
  if (isDev) {
    win.loadURL('http://localhost:3000'); // Adjust port to match your Vue dev server
    win.webContents.openDevTools();
  } else {
    win.loadFile(rendererEntry);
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

function getWorkspaceFilePath() {
  return path.join(app.getPath('userData'), 'workspace.json')
}

function getLegacyWorkspaceFilePaths() {
  const appDataPath = app.getPath('appData')
  return [
    path.join(appDataPath, 'wolftrack', 'workspace.json'),
    path.join(appDataPath, 'WolfTrack', 'workspace.json'),
    path.join(appDataPath, '@wolftrack', 'dashboard', 'workspace.json'),
  ].filter((filePath) => filePath !== getWorkspaceFilePath())
}

function isWorkspaceEnvelope(value) {
  return value && typeof value === 'object'
    && value.format === 'wolftrack-workspace'
    && (value.version === 2 || value.version === 3 || value.version === 4)
    && Array.isArray(value.tabs)
}

ipcMain.handle('workspace:load', async () => {
  const workspacePath = getWorkspaceFilePath()
  const paths = [workspacePath, `${workspacePath}.bak`, ...getLegacyWorkspaceFilePaths()]
  for (const filePath of paths) {
    try {
      const recovered = JSON.parse(await fs.readFile(filePath, 'utf8'))
      if (!isWorkspaceEnvelope(recovered)) continue
      if (filePath !== workspacePath) {
        const temporaryPath = `${workspacePath}.tmp`
        await fs.writeFile(temporaryPath, JSON.stringify(recovered), 'utf8')
        await fs.rename(temporaryPath, workspacePath)
      }
      return recovered
    } catch {
      // Try the backup and previous app-name locations before creating a new workspace.
    }
  }
  return null
})

ipcMain.handle('workspace:popout-config', async () => ({
  enabled: dockviewPopoutsEnabled,
  url: isDev
    ? 'http://localhost:3000/dockview-popout.html'
    : pathToFileURL(path.join(process.resourcesPath, 'dist', 'dockview-popout.html')).href,
}))

ipcMain.handle('workspace:save', async (_event, value) => {
  if (!isWorkspaceEnvelope(value)) throw new Error('Invalid workspace document')
  const workspacePath = getWorkspaceFilePath()
  const backupPath = `${workspacePath}.bak`
  const temporaryPath = `${workspacePath}.tmp`
  const serialized = JSON.stringify(value)
  let hasLastGoodCopy = false

  try {
    const previous = JSON.parse(await fs.readFile(workspacePath, 'utf8'))
    if (isWorkspaceEnvelope(previous)) {
      await fs.copyFile(workspacePath, backupPath)
      hasLastGoodCopy = true
    }
  } catch {
    // A last-good backup may still be available when the current file is unreadable.
  }

  if (!hasLastGoodCopy) {
    try {
      const backup = JSON.parse(await fs.readFile(backupPath, 'utf8'))
      hasLastGoodCopy = isWorkspaceEnvelope(backup)
    } catch {
      hasLastGoodCopy = false
    }
  }

  await fs.writeFile(temporaryPath, serialized, 'utf8')
  await fs.rename(temporaryPath, workspacePath)
  if (!hasLastGoodCopy) await fs.copyFile(workspacePath, backupPath)
  return true
})

async function discoverDaqServices() {
  let Bonjour

  try {
    ;({ Bonjour } = await import('bonjour-service'))
  } catch (error) {
    console.warn('bonjour-service is unavailable:', error)
    return []
  }

  const bonjour = new Bonjour()
  const browser = bonjour.find({ type: 'wolftrack-daq', protocol: 'tcp' })

  return await new Promise((resolve) => {
    const services = new Map()

    browser.on('up', (service) => {
      const host = service.addresses?.find((address) => /^\d+\.\d+\.\d+\.\d+$/.test(address))
      if (!host) return

      const id = `${service.name}-${host}-${service.port}`
      services.set(id, {
        id,
        host,
        port: service.port,
        label: service.name,
      })
    })

    setTimeout(() => {
      browser.stop()
      bonjour.destroy()
      resolve(Array.from(services.values()))
    }, 2500)
  })
}

ipcMain.handle('discover-daq-services', async () => {
  return await discoverDaqServices()
})

let backendProcess = null;
const backendAuthToken = randomBytes(32).toString('hex')
let backendPortResolver = null;
let backendPortRejecter = null;
let backendReadinessStarted = false;
let backendReadinessSettled = false;
const backendPortPromise = new Promise((resolve, reject) => {
  backendPortResolver = resolve;
  backendPortRejecter = reject;
});

function resolveBackendPort(port) {
  if (backendReadinessSettled) return
  backendReadinessSettled = true
  backendPortResolver(port)
}

function rejectBackendPort(error) {
  if (backendReadinessSettled) return
  backendReadinessSettled = true
  backendPortRejecter(error)
}

ipcMain.handle('get-backend-port', async () => {
  return await backendPortPromise;
});

ipcMain.handle('get-backend-auth-token', async () => backendAuthToken)

function startBackend() {
  const isWindows = process.platform === 'win32';
  const executableName = isWindows ? 'wolftrack-visualizer.exe' : 'wolftrack-visualizer';

  let backendPath;
  const userDataPath = app.getPath('userData');
  const backendEnv = { 
    ...process.env,
    APP_LOG_DIR: path.join(userDataPath, 'backend_logs'),
    WOLFTRACK_USER_DATA: userDataPath,
    WOLFTRACK_PLUGIN_STATE: path.join(userDataPath, 'plugins', 'state.json'),
    WOLFTRACK_AUTH_TOKEN: backendAuthToken
  };

  if (app.isPackaged) {
    // In production, point to the packaged executable
    const backendDir = path.join(process.resourcesPath, 'backend');
    backendPath = path.join(backendDir, executableName);
    backendProcess = spawn(backendPath, [], {
      cwd: backendDir,
      env: backendEnv
    });
  } else {
    // In development, run the python script directly
    const visualizerDir = process.env.WOLFTRACK_VISUALIZER_DIR || path.join(__dirname, '../../visualizer');
    backendPath = path.join(visualizerDir, 'src/app.py');
    backendProcess = spawn('uv', ['run', 'python', backendPath], {
      cwd: visualizerDir,
      env: backendEnv
    });
  }

  backendProcess.stdout.on('data', (data) => {
    const output = data.toString();
    console.log(`Backend: ${output}`);

    // Parse the port if needed by your renderer
    if (!backendReadinessStarted && output.includes('WOLFTRACK_WS_PORT=')) {
      const match = output.match(/WOLFTRACK_WS_PORT=(\d+)/);
      if (match && match[1]) {
        const port = match[1];
        backendReadinessStarted = true
        process.env.WOLFTRACK_WS_PORT = port;
        void waitForBackendReady({ port, token: backendAuthToken })
          .then(() => resolveBackendPort(port))
          .catch((error) => rejectBackendPort(error))
      }
    }
  });

  backendProcess.stderr.on('data', (data) => {
    console.error(`Backend Error: ${data.toString()}`);
  });

  backendProcess.on('error', (error) => {
    rejectBackendPort(error)
  })

  backendProcess.on('exit', (code, signal) => {
    if (!backendReadinessSettled) {
      rejectBackendPort(new Error(
        `Visualizer backend exited before becoming ready (code=${code}, signal=${signal}).`
      ))
    }
  })
}

app.whenReady().then(async () => {
  await registerPluginProtocol()
  startBackend();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  if (backendProcess) {
    backendProcess.kill();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
