import type { OrcaWorkerApi } from 'orca/worker'
import type { Session } from './protocol'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

export async function inspectGit(
  root: string,
  gitEnv: { GIT_CONFIG_GLOBAL?: string; GIT_CONFIG_NOSYSTEM?: string } = {},
) {
  if (!isAbsolute(root) || (await realpath(root)) !== root)
    throw Error('Expected a local worktree root.')
  const options = {
    cwd: root,
    timeout: 5000,
    maxBuffer: 2 * 1024 * 1024,
    env: {
      ...gitEnv,
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LC_ALL: 'C',
      GIT_TERMINAL_PROMPT: '0',
      GIT_NO_LAZY_FETCH: '1',
    },
  }
  const run = async (...args: string[]) =>
    (
      await promisify(execFile)(
        'git',
        [
          '--no-optional-locks',
          '--no-pager',
          '-c',
          'core.fsmonitor=false',
          '-c',
          'core.hooksPath=/dev/null',
          ...args,
        ],
        options,
      )
    ).stdout
  const top = (await run('rev-parse', '--show-toplevel')).trimEnd()
  if (top !== root) throw Error('Workspace is not a Git worktree root.')
  // Refuse configured content filters rather than executing repository-specific helpers.
  const config = await run('config', '--name-only', '--list')
  if (/^filter\..*\.(clean|process)$/im.test(config))
    throw Error('Git filters configured. Status check skipped to avoid running external commands.')
  const files = (
    await run(
      'status',
      '--porcelain=v1',
      '--untracked-files=all',
      '--ignore-submodules=all',
      '--no-renames',
      '-z',
    )
  )
    .split('\0')
    .filter(Boolean)
  let staged = 0,
    unstaged = 0,
    untracked = 0,
    conflicts = 0
  for (const f of files) {
    const xy = f.slice(0, 2)
    if (xy === '??') untracked++
    else if (['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'].includes(xy)) conflicts++
    else {
      if (xy[0] !== ' ') staged++
      if (xy[1] !== ' ') unstaged++
    }
  }
  return [
    files.length
      ? staged +
        ' staged · ' +
        unstaged +
        ' unstaged · ' +
        untracked +
        ' untracked' +
        (conflicts ? ' · ' + conflicts + ' conflicts' : '')
      : 'Clean worktree',
    ...files.slice(0, 8).map((f) => f.replace(/[\p{Cc}\p{Cf}]/gu, ' ')),
    ...(files.length > 8 ? ['and ' + (files.length - 8) + ' more files'] : []),
  ].join('\n')
}
export async function gitSummary(orca: OrcaWorkerApi, s: Session) {
  if (!s.workspaceId) throw Error('Workspace not available.')
  const ws = (await orca.host.call('workspace.list')).workspaces.find((w) => w.id === s.workspaceId)
  if (!ws || ws.kind !== 'worktree' || (ws.hostId && ws.hostId !== 'local'))
    throw Error('Git status requires a local worktree.')
  try {
    return await inspectGit(ws.path)
  } catch (e) {
    if (e instanceof Error && !('code' in e)) throw e
    throw Error('Git status unavailable. Check the worktree and Git installation.')
  }
}
