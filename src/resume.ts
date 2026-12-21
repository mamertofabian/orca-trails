import type { Session } from './protocol'

// Finished tasks can still have an open pane. Only provider history can be resumed.
export function canResume(
  s: Session,
): s is Session & { agent: 'claude' | 'codex'; nativeId: string; workspaceId: string } {
  return (
    s.state === 'history' &&
    !s.archived &&
    !s.running &&
    !!s.workspaceId &&
    !!s.nativeId &&
    (s.agent === 'claude' || s.agent === 'codex')
  )
}
