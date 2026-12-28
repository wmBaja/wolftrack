import path from 'node:path'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { packPluginArchive } from '../electron/pluginArchive.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const id = process.argv[2]
if (!id || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(id)) throw new Error('Usage: npm run pack-plugin -- <plugin-id>')
const pluginRoot = path.resolve(root, '../../plugins', id)
const manifest = JSON.parse(await fs.readFile(path.join(pluginRoot, 'manifest.json'), 'utf8'))
if (manifest.id !== id) throw new Error(`Plugin manifest id does not match ${id}`)
const files = new Map([['manifest.json', await fs.readFile(path.join(pluginRoot, 'manifest.json'))]])
async function addDirectory(directory, prefix = '') {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name)
    const relative = path.posix.join(prefix, entry.name)
    if (entry.isDirectory()) await addDirectory(filePath, relative)
    else if (entry.isFile() && !entry.name.endsWith('.pyc')) files.set(relative, await fs.readFile(filePath))
  }
}
await addDirectory(path.join(pluginRoot, 'dist'))
if (manifest.backend) await addDirectory(path.join(pluginRoot, 'backend'), 'backend')
const output = path.join(pluginRoot, `${id}-${manifest.version}.wtplugin`)
await fs.writeFile(output, packPluginArchive(files))
const digest = createHash('sha256').update(await fs.readFile(output)).digest('hex')
await fs.writeFile(`${output}.sha256`, `${digest}  ${path.basename(output)}\n`)
console.log(`Created ${output}`)
