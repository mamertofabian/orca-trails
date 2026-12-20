import type { Snapshot } from './protocol'

// Fixed slots keep tab and refresh controls in place as the content changes.
export const header = {
  title: 'Trails for Orca',
  titleWidth: 126,
  toolsWidth: 128,
  size: 32,
  tabs: [
    { label: 'Now', width: 50 },
    { label: 'Find', width: 49 },
    { label: 'Map', width: 51 },
    { label: 'Visits', width: 57 },
    { label: 'Outline', width: 69 },
  ],
} as const
export function toolsLabel(data: Snapshot | null) {
  const hidden = (data?.hiddenTools?.length ?? 0) + (data?.hiddenProjects?.length ?? 0)
  return hidden ? 'Tools · ' + hidden + ' hidden' : 'Tools'
}
