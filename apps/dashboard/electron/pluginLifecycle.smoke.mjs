import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { access, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
import { packPluginArchive } from './pluginArchive.js'

const dashboardRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const appId = 'plugin-lifecycle-smoke'
const timeoutMs = 30_000

function manifest(version) {
  return {
    id: appId,
    name: 'Plugin lifecycle smoke test',
    version,
    engines: { dashboardApi: '^1.0.0', visualizerApi: '^1.0.0' },
    ui: { entry: 'ui/index.mjs' },
    backend: 'backend/__init__.py',
    permissions: ['backend'],
  }
}

function archive(version) {
  return packPluginArchive(new Map([
    ['manifest.json', Buffer.from(JSON.stringify(manifest(version)))],
    ['ui/index.mjs', Buffer.from(
      `export function activate() { globalThis.__WOLFTRACK_PLUGIN_LIFECYCLE__ = '${version}' }`,
    )],
    ['backend/__init__.py', Buffer.from(
      `async def activate(context):\n` +
      `    async def health():\n` +
      `        return {"plugin": "${appId}", "version": "${version}"}\n` +
      `    context.register_plugin_route("GET", "/health", health)\n`,
    )],
  ]))
}

async function findPackagedExecutable() {
  const candidates = process.platform === 'win32'
    ? [path.join(dashboardRoot, 'release', 'win-unpacked', 'WolfTrack.exe')]
    : process.platform === 'darwin'
      ? [
          path.join(dashboardRoot, 'release', 'mac', 'WolfTrack.app', 'Contents', 'MacOS', 'WolfTrack'),
          path.join(dashboardRoot, 'release', 'mac-arm64', 'WolfTrack.app', 'Contents', 'MacOS', 'WolfTrack'),
        ]
      : [
          path.join(dashboardRoot, 'release', 'linux-unpacked', 'WolfTrack'),
          path.join(dashboardRoot, 'release', 'linux-unpacked', 'wolftrack'),
        ]
  for (const candidate of candidates) {
    try {
      await access(candidate)
      return candidate
    } catch {}
  }
  throw new Error(`Could not find unpacked packaged WolfTrack app. Checked: ${candidates.join(', ')}`)
}

function waitForExit(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('Packaged app did not restart in time')), timeoutMs)
    const onExit = (code, signal) => finish(null, { code, signal })
    const finish = (error, result) => {
      clearTimeout(timer)
      child.removeListener('exit', onExit)
      if (error) reject(error)
      else resolve(result)
    }
    child.once('exit', onExit)
  })
}

async function waitForBackendPortClosed(port) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      await fetch(`http://127.0.0.1:${port}/api/config`, { signal: AbortSignal.timeout(500) })
    } catch {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Old backend still responds on port ${port} after the app restart`)
}

async function launchPackagedApp(executablePath, userDataPath) {
  const app = await electron.launch({
    executablePath,
    args: process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : ['--disable-gpu'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      WOLFTRACK_PLUGIN_LIFECYCLE_TEST: '1',
      WOLFTRACK_PLUGIN_LIFECYCLE_TEST_USER_DATA: userDataPath,
      APP_LOG_TO_CONSOLE: 'false',
      APP_LOG_TO_FILE: 'false',
    },
    timeout: timeoutMs,
  })
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.electronAPI?.plugins), null, { timeout: timeoutMs })
  await page.waitForLoadState('domcontentloaded')
  return { app, page }
}

async function backendPort(page) {
  return page.evaluate(() => window.electronAPI.backend.getPort())
}

async function restartThroughPluginAction(app, page, action) {
  const port = await backendPort(page)
  const process = app.process()
  const exited = waitForExit(process)
  await page.evaluate((request) => {
    void window.electronAPI.plugins[request.method](...request.args).catch(() => {})
  }, action)
  const result = await exited
  assert.equal(result.code, 0, `WolfTrack exited unexpectedly: ${JSON.stringify(result)}`)
  await waitForBackendPortClosed(port)
}

async function waitForPluginVersion(page, version) {
  await page.waitForFunction((expected) => globalThis.__WOLFTRACK_PLUGIN_LIFECYCLE__ === expected, version, {
    timeout: timeoutMs,
  })
  const health = await page.evaluate(async (id) => {
    const port = await window.electronAPI.backend.getPort()
    const token = await window.electronAPI.backend.getAuthToken()
    const response = await fetch(`http://127.0.0.1:${port}/api/plugins/${id}/health`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    return { status: response.status, value: await response.json() }
  }, appId)
  assert.deepEqual(health, { status: 200, value: { plugin: appId, version } })
}

const packages = new Map([
  ['/v1/plugin.wtplugin', archive('1.0.0')],
  ['/v2/plugin.wtplugin', archive('2.0.0')],
])
const server = createServer((request, response) => {
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname
  const packageBytes = packages.get(pathname.replace(/\.sha256$/, ''))
  if (!packageBytes) {
    response.writeHead(404).end()
    return
  }
  if (pathname.endsWith('.sha256')) {
    response.writeHead(200, { 'Content-Type': 'text/plain' })
    response.end(`${createHash('sha256').update(packageBytes).digest('hex')}\n`)
    return
  }
  response.writeHead(200, { 'Content-Type': 'application/octet-stream' })
  response.end(packageBytes)
})

const executablePath = await findPackagedExecutable()
const userDataPath = await mkdtemp(path.join(os.tmpdir(), 'wolftrack-plugin-lifecycle-'))
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const { port: serverPort } = server.address()
const pluginUrl = (version) => `http://127.0.0.1:${serverPort}/${version}/plugin.wtplugin`
let running

try {
  running = await launchPackagedApp(executablePath, userDataPath)
  await running.page.evaluate(({ url, id }) => window.electronAPI.plugins.installFromUrl(url, id), {
    url: pluginUrl('v1'), id: appId,
  })
  await restartThroughPluginAction(running.app, running.page, {
    method: 'setEnabled', args: [appId, true],
  })
  running = await launchPackagedApp(executablePath, userDataPath)
  await waitForPluginVersion(running.page, '1.0.0')

  await restartThroughPluginAction(running.app, running.page, {
    method: 'installFromUrl', args: [pluginUrl('v2'), appId],
  })
  running = await launchPackagedApp(executablePath, userDataPath)
  await waitForPluginVersion(running.page, '2.0.0')

  await restartThroughPluginAction(running.app, running.page, { method: 'rollback', args: [appId] })
  running = await launchPackagedApp(executablePath, userDataPath)
  await waitForPluginVersion(running.page, '1.0.0')

  await restartThroughPluginAction(running.app, running.page, {
    method: 'setEnabled', args: [appId, false],
  })
  running = await launchPackagedApp(executablePath, userDataPath)
  assert.equal(await running.page.evaluate(() => globalThis.__WOLFTRACK_PLUGIN_LIFECYCLE__), undefined)

  await restartThroughPluginAction(running.app, running.page, { method: 'uninstall', args: [appId] })
  running = await launchPackagedApp(executablePath, userDataPath)
  const state = await running.page.evaluate(() => window.electronAPI.plugins.list())
  assert.equal(state.plugins.some((plugin) => plugin.id === appId), false)
  console.log('Packaged plugin lifecycle smoke test passed')
} finally {
  if (running?.app) await running.app.close().catch(() => {})
  server.close()
  await rm(userDataPath, { recursive: true, force: true })
}
