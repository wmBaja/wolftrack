import type { PluginManifest } from './index'
import Ajv2020 from 'ajv/dist/2020.js'
import manifestSchema from '../manifest.schema.json' with { type: 'json' }

const validateManifest = new Ajv2020({ allErrors: true }).compile(manifestSchema)

export function validatePluginManifest(value: unknown): PluginManifest {
  if (!validateManifest(value)) {
    const details = validateManifest.errors?.map((item) => `${item.instancePath || '/'} ${item.message}`).join('; ')
    throw new Error(`Invalid plugin manifest${details ? `: ${details}` : ''}`)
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
