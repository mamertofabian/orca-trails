import type { Snapshot } from './protocol'

// Orca draws components panels itself. The HTML graph uses the same labels,
// destinations and slot sizes so switching renderers preserves the hit targets.
export const header = {
  title: 'Orca Trails',
  titleWidth: 100,
  toolsWidth: 136,
  size: 32,
  tabs: [
    { label: 'Now', target: 'now', width: 50 },
    { label: 'Find', target: 'find', width: 49 },
    { label: 'Map', target: 'graph', width: 51 },
    { label: 'Visits', target: 'visits', width: 57 },
    { label: 'Outline', target: 'outline', width: 69 },
  ],
} as const
export function toolsLabel(data: Snapshot | null) {
  const hidden = (data?.hiddenTools?.length ?? 0) + (data?.hiddenProjects?.length ?? 0)
  return hidden ? 'Tools · ' + hidden + ' hidden' : 'Tools'
}
