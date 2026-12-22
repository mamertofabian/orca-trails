export type Session = {
  id: string
  searchSnippet?: string
  title: string
  orcaTabTitle?: string
  originalTitle?: string
  titleSource?: 'manual' | 'automatic'
  mergedId?: string
  canRename?: boolean
  project: string
  branch?: string
  workspace: string
  workspaceId: string | null
  remoteHost?: string
  pairedEnvironment?: string
  agent: string
  createdAt?: number
  updatedAt: number
  state: 'working' | 'waiting' | 'done' | 'history'
  last: string
  archived?: boolean
  running?: boolean
  paneKey?: string
  orcaId?: string
  forkItemId?: string
  forkParentId?: string
  terminalId?: string
  nativeId?: string
}
export type Reply = {
  text: string
  limited: boolean
  at?: number
  previous?: string
  next?: string
  findText?: string
}
export type ResponseRef = { itemId: string; at?: number; preview: string }
export type Bookmark = { itemId: string; name: string; savedAt: number }
export type Mark = {
  bookmarks?: Bookmark[]
  star?: true
  resume?: true
  tags?: string[]
  note?: string
}
export type Trail = {
  marks?: Record<string, Mark>
  readAt?: Record<string, number>
  hiddenParentChildren?: string[]
  dismissed?: { parent: string; child: string }[]
  links: { parent: string; child: string; fork?: boolean }[]
  visits: { id: string; at: number }[]
  pins: string[]
}
export type Insight = {
  title: string
  prompt: string
  summary: string
  tags: string[]
  date: string
}
export type TabGuide = { pane: string; position: number; total: number; title: string }
export type Destination = {
  itemId?: string
  target: 'details' | 'link'
  id: string
}
export type ModelSettings = { url: string; modelName?: string; hasKey?: boolean }
export type PairedEnvironment = { id: string; name: string; enabled: boolean }
export type Snapshot = {
  environments?: PairedEnvironment[]
  activeId?: string | null
  modelUrl?: string
  modelName?: string
  hasKey?: boolean
  revalidate?: boolean
  projects?: string[]
  hiddenProjects?: string[]
  naming?: Naming
  tools?: string[]
  hiddenTools?: string[]
  sessions: Session[]
  warnings: string[]
  trail: Trail
}
export type Naming = { enabled: boolean; remaining: number; running: boolean; issue: string }
export type Change = {
  action:
    | 'bookmark'
    | 'forget'
    | 'star'
    | 'resume'
    | 'annotate'
    | 'merge'
    | 'link'
    | 'unlink'
    | 'visit'
    | 'pin'
    | 'dismiss'
  id: string
  itemId?: string
  name?: string
  parent?: string
  note?: string
  tags?: string[]
}
declare module 'orca' {
  interface PluginPanelEvents {
    'trails.modelChanged': ModelSettings
    'trails.focus': { id: string | null }
    'trails.observed': { id: string; at: number }
  }
  interface PluginRequests {
    'trails.model': {
      input: {
        action: 'test' | 'save'
        url: string
        modelName?: string
        apiKey?: string
        reuseKey?: boolean
      }
      output: ModelSettings
    }
    'trails.responses': {
      input: { id: string; before?: number }
      output: { items: ResponseRef[]; before?: number }
    }
    'trails.response': {
      input: { id: string; itemId: string }
      output: Reply
    }
    'trails.conversation': {
      input: { id: string }
      output: { messages: { role: string; text: string }[]; limited: boolean }
    }
    'trails.git': { input: { id: string }; output: { text: string } }
    'trails.daily': { output: import('./briefing').DailyBriefing }
    'trails.archive': {
      input: { query: string; project: string; semantic: boolean; cursor?: string }
      output: { sessions: Session[]; warnings: string[]; cursor?: string }
    }
    'trails.project': { input: { project: string; hidden: boolean }; output: { saved: boolean } }
    'trails.title': {
      input: { id: string; action: 'manual' | 'generate' | 'sync'; title?: string }
      output: { title: string }
    }
    'trails.naming': { input: { enabled: boolean }; output: Naming }
    'trails.batch': { output: { naming: Naming; session?: Session } }
    'trails.environment': { input: { id: string; enabled: boolean }; output: { saved: boolean } }
    'trails.tool': { input: { agent: string; hidden: boolean }; output: { saved: boolean } }
    'trails.summary': {
      input: { id: string; cursor?: string }
      output: { text: string; cursor?: string }
    }
    'trails.semantic': { input: { query: string; project: string }; output: { ids: string[] } }
    'trails.related': { input: { id: string }; output: { child: Session; trail: Trail } }
    'trails.list': { input: { preferCache: boolean } | undefined; output: Snapshot }
    'trails.edit': { input: Change; output: Trail }
    'trails.brief': { input: { id: string }; output: { insights: Insight[] } }
    'trails.open': {
      input: { id: string; resume?: boolean }
      output: { opened: boolean; exact?: boolean; message?: string; guide?: TabGuide }
    }
  }
}
