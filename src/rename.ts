import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Session } from './protocol'
import { resolveCli } from './sessions'

async function runCli(args: string[]) {
  const cli = resolveCli(process.platform, process.env.ORCA_USER_DATA_PATH)
  const { stdout } = await promisify(execFile)(cli, args, {
    timeout: 4500,
    maxBuffer: 1024 * 1024,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
  })
  return stdout
}

// Only called on explicit request. A provider ID cannot identify an Orca chat.
export async function renameChat(session: Session, title: string, run = runCli): Promise<void> {
  if (
    !session.canRename ||
    session.archived ||
    session.state === 'history' ||
    !/^orca:[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(session.id)
  )
    throw Error('Only an open local Orca chat can be renamed.')
  const name = title.trim()
  if (!name || name.startsWith('-') || name.length > 200 || /[\u0000-\u001f\u007f]/.test(name))
    throw Error('Choose a one-line title up to 200 characters without a leading dash.')
  try {
    const reply = JSON.parse(
      await run([
        'chat',
        'rename',
        '--session',
        session.id.slice(5),
        '--name',
        name,
        '--environment',
        'local',
        '--json',
      ]),
    )
    if (reply?.ok && reply.result?.applied === true) return
  } catch {
    throw Error('Could not confirm the rename. Check the chat title in Orca.')
  }
  throw Error('Orca did not apply the chat title.')
}
