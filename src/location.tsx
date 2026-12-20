import { Badge, Row, Text } from 'orca'
import type { Session } from './protocol'
import { refLabel } from './context'

// Give the checkout the full row so a long branch can wrap clear of action buttons.
export function locationRow(s: Session) {
  return (
    <Row gap="sm" wrap align="center">
      <Badge tone="accent">{s.project}</Badge>
      <Text weight="medium" size="sm">
        {refLabel(s)}
      </Text>
    </Row>
  )
}
