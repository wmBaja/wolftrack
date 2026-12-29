export async function readPluginStateFile(statePath, fileSystem) {
  let contents
  try {
    contents = await fileSystem.readFile(statePath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { plugins: [] }
    throw new Error(`Could not read plugin state at ${statePath}`, { cause: error })
  }
  let state
  try { state = JSON.parse(contents) }
  catch (error) { throw new Error(`Plugin state at ${statePath} is not valid JSON`, { cause: error }) }
  if (!state || typeof state !== 'object' || Array.isArray(state) || !Array.isArray(state.plugins)) {
    throw new Error(`Plugin state at ${statePath} must contain a plugins array`)
  }
  return state
}
