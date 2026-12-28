export {}

declare global {
  interface DaqDiscoveryService {
    id: string
    host: string
    port: number
    label?: string
    lastUsedAt?: string
  }

  interface Window {
    electronAPI: {
      isElectron: boolean
      backend: { getPort: () => Promise<number>; getAuthToken: () => Promise<string> }
      files: {
        openFile: (filters: Array<{ name: string; extensions: string[] }>) => Promise<string | null>
        downloadFromUrl: (url: string, suggestedFilename: string) => Promise<boolean>
      }
      workspace: {
        load: () => Promise<unknown>
        save: (document: unknown) => Promise<boolean>
        popoutConfig: () => Promise<{ enabled: boolean; url: string }>
      }
      daq: { discoverServices: () => Promise<DaqDiscoveryService[]> }
      plugins: {
        list: () => Promise<{ safeMode: boolean; plugins: Array<{
          id: string; version: string; path: string; enabled: boolean; unpacked?: boolean
          previousVersions?: Array<{ version: string; path: string }>
          manifest?: import('@wolftrack/plugin-sdk').PluginManifest; manifestError?: string
        }> }>
        install: () => Promise<{ id: string; version: string; enabled: boolean; backend?: boolean; name?: string } | null>
        installFromUrl: (url: string, expectedId?: string) => Promise<{ id: string; version: string; enabled: boolean; backend?: boolean; name?: string } | null>
        loadUnpacked: () => Promise<{ id: string; version: string; enabled: boolean; backend?: boolean; name?: string } | null>
        setEnabled: (id: string, enabled: boolean) => Promise<boolean>
        rollback: (id: string) => Promise<boolean>
        uninstall: (id: string) => Promise<boolean>
      }
    } | undefined
  }
}
