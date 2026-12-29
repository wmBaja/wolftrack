import path from 'node:path'
import { pathToFileURL } from 'node:url'

export function registerWorkspaceIpc({ app, ipcMain, fileSystem, isDev, popoutPath }) {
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
    return (
      value &&
      typeof value === 'object' &&
      value.format === 'wolftrack-workspace' &&
      (value.version === 2 || value.version === 3 || value.version === 4) &&
      Array.isArray(value.tabs)
    )
  }

  ipcMain.handle('workspace:load', async () => {
    const workspacePath = getWorkspaceFilePath()
    const paths = [workspacePath, `${workspacePath}.bak`, ...getLegacyWorkspaceFilePaths()]
    for (const filePath of paths) {
      try {
        const recovered = JSON.parse(await fileSystem.readFile(filePath, 'utf8'))
        if (!isWorkspaceEnvelope(recovered)) continue
        if (filePath !== workspacePath) {
          const temporaryPath = `${workspacePath}.tmp`
          await fileSystem.writeFile(temporaryPath, JSON.stringify(recovered), 'utf8')
          await fileSystem.rename(temporaryPath, workspacePath)
        }
        return recovered
      } catch {
        // Try the backup and previous app-name locations before creating a new workspace.
      }
    }
    return null
  })

  ipcMain.handle('workspace:popout-config', async () => ({
    enabled: process.env.WOLFTRACK_ENABLE_DOCKVIEW_POPOUTS === 'true',
    url: isDev ? 'http://localhost:3000/dockview-popout.html' : pathToFileURL(popoutPath).href,
  }))

  ipcMain.handle('workspace:save', async (_event, value) => {
    if (!isWorkspaceEnvelope(value)) throw new Error('Invalid workspace document')
    const workspacePath = getWorkspaceFilePath()
    const backupPath = `${workspacePath}.bak`
    const temporaryPath = `${workspacePath}.tmp`
    const serialized = JSON.stringify(value)
    let hasLastGoodCopy = false

    try {
      const previous = JSON.parse(await fileSystem.readFile(workspacePath, 'utf8'))
      if (isWorkspaceEnvelope(previous)) {
        await fileSystem.copyFile(workspacePath, backupPath)
        hasLastGoodCopy = true
      }
    } catch {
      // A last-good backup may still be available when the current file is unreadable.
    }

    if (!hasLastGoodCopy) {
      try {
        const backup = JSON.parse(await fileSystem.readFile(backupPath, 'utf8'))
        hasLastGoodCopy = isWorkspaceEnvelope(backup)
      } catch {
        hasLastGoodCopy = false
      }
    }

    await fileSystem.writeFile(temporaryPath, serialized, 'utf8')
    await fileSystem.rename(temporaryPath, workspacePath)
    if (!hasLastGoodCopy) await fileSystem.copyFile(workspacePath, backupPath)
    return true
  })
}
