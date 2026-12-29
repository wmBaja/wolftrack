const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  backend: {
    getPort: () => ipcRenderer.invoke('get-backend-port'),
    getAuthToken: () => ipcRenderer.invoke('get-backend-auth-token'),
  },
  files: {
    openFile: (filters) => ipcRenderer.invoke('dialog:openFile', filters),
    downloadFromUrl: (url, suggestedFilename) => ipcRenderer.invoke('download:file-from-url', { url, suggestedFilename }),
  },
  workspace: {
    load: () => ipcRenderer.invoke('workspace:load'),
    save: (document) => ipcRenderer.invoke('workspace:save', document),
    popoutConfig: () => ipcRenderer.invoke('workspace:popout-config'),
  },
  daq: {
    discoverServices: () => ipcRenderer.invoke('discover-daq-services'),
  },
  plugins: {
    list: () => ipcRenderer.invoke('plugins:list'),
    install: () => ipcRenderer.invoke('plugins:choose-install'),
    installFromUrl: (url, expectedId) => ipcRenderer.invoke('plugins:install-url', url, expectedId),
    loadUnpacked: () => ipcRenderer.invoke('plugins:load-unpacked'),
    setEnabled: (id, enabled) => ipcRenderer.invoke('plugins:set-enabled', id, enabled),
    rollback: (id) => ipcRenderer.invoke('plugins:rollback', id),
    uninstall: (id) => ipcRenderer.invoke('plugins:uninstall', id),
  },
})
