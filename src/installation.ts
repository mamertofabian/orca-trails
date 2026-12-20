type Installation = { pluginKey: string; name: string; status: string; panels?: { id: string }[] }

// Orca assigns the publisher at install time. Only the running plugin
// with both of our panel contributions is a valid navigation target.
export function installationKey(plugins: Installation[]): string {
  const matches = plugins.filter(
    (p) =>
      p.status === 'running' &&
      p.name === 'Orca Trails' &&
      /^[a-z0-9][a-z0-9_-]*\.session-trails$/i.test(p.pluginKey) &&
      ['orca-trails', 'graph'].every((id) => p.panels?.some((panel) => panel.id === id)),
  )
  if (matches.length !== 1) throw Error('Expected one running Orca Trails installation.')
  return matches[0].pluginKey
}
