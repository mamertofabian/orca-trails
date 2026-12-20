import { Box, Row, Text } from 'orca'
import type { Session } from './protocol'
import { refLabel } from './context'

// Use native background tints so the text keeps the theme's normal contrast.
// FNV-1a keeps a project's color independent of filtering and activity order.
const tints = ['success', 'warning', 'danger'] as const
export function projectPill(project: string) {
  const name = project.trim().toLowerCase()
  let hash = 2166136261
  for (let i = 0; i < name.length; i++) {
    hash = Math.imul(hash ^ name.charCodeAt(i), 16777619) >>> 0
  }
  const tint = !name || name === 'no project' ? 'muted' : tints[hash % tints.length]
  return (
    <Box background={tint} radius="full" paddingX="sm" height={22} justify="center">
      <Text size="xs" weight="semibold" truncate>
        {project}
      </Text>
    </Box>
  )
}

// Give the checkout the full row so a long branch can wrap clear of action buttons.
export function locationRow(s: Session) {
  return (
    <Row gap="sm" wrap align="center">
      {projectPill(s.project)}
      <Text weight="medium" size="sm">
        {refLabel(s)}
      </Text>
    </Row>
  )
}
