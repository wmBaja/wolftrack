import type { PluginManifest } from './index'

const idPattern = /^[a-z0-9][a-z0-9-]{1,62}$/
const semverPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPluginPath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !value.startsWith('/')
    && !value.includes('\\') && value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

export function validatePluginManifest(value: unknown): PluginManifest {
  if (!isRecord(value)) throw new Error('Plugin manifest must be a JSON object')
  if (typeof value.id !== 'string' || !idPattern.test(value.id)) throw new Error('Invalid plugin id')
  if (typeof value.name !== 'string' || value.name.trim().length === 0) throw new Error('Invalid plugin name')
  if (typeof value.version !== 'string' || !semverPattern.test(value.version)) throw new Error('Invalid plugin version')
  if (!isRecord(value.engines) || typeof value.engines.dashboardApi !== 'string'
    || typeof value.engines.visualizerApi !== 'string') throw new Error('Invalid plugin engines')
  if (!isRecord(value.ui) || !isPluginPath(value.ui.entry)
    || (value.ui.css !== undefined && !isPluginPath(value.ui.css))) throw new Error('Invalid plugin UI paths')
  if (value.backend !== undefined && !isPluginPath(value.backend)) throw new Error('Invalid plugin backend path')
  const permissions = value.permissions ?? []
  if (!Array.isArray(permissions) || permissions.some((item) =>
    !['data:read', 'storage', 'backend'].includes(String(item)))) throw new Error('Invalid plugin permissions')
  const contributes = value.contributes ?? {}
  if (!isRecord(contributes) || Object.values(contributes).some((items) =>
    !Array.isArray(items) || items.some((item) => typeof item !== 'string'))) {
    throw new Error('Invalid plugin contributions')
  }
  return value as unknown as PluginManifest
}

export function isApiCompatible(range: string, hostVersion: string): boolean {
  if (range === '*') return true
  const match = range.match(/^(\^|~)?(\d+)\.(\d+)\.(\d+)$/)
  const host = hostVersion.match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!match || !host) return false
  const [, operator, major, minor, patch] = match
  const [hostMajor, hostMinor, hostPatch] = host.slice(1).map(Number)
  if (hostMajor === undefined || hostMinor === undefined || hostPatch === undefined) return false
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
