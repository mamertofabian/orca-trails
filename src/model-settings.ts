import { randomUUID } from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import type { ModelSettings } from './protocol'
import { modelAt, type Model } from './ai'
import { defaultModelUrl, modelUrl } from './model-url'

type Saved = { url: string; modelName?: string; secret?: string }
const storageKey = 'model-url'

function name(value: unknown) {
  if (value == null || value === '') return undefined
  if (typeof value !== 'string' || value.length > 256 || /[\p{Cc}]/u.test(value))
    throw Error('Invalid model ID.')
  return value.trim() || undefined
}
function token(value: unknown) {
  if (typeof value !== 'string' || !/^[!-~]{1,4096}$/.test(value))
    throw Error('Enter the API key without whitespace or a Bearer prefix.')
  return value
}
function settings(saved: Saved): ModelSettings {
  return {
    url: saved.url,
    ...(saved.modelName ? { modelName: saved.modelName } : {}),
    ...(saved.secret ? { hasKey: true } : {}),
  }
}

export function modelSettings(orca: OrcaWorkerApi, makeModel = modelAt) {
  let revision = 0
  let saving = false
  function parse(stored: Awaited<ReturnType<typeof orca.storage.get>>): Saved {
    if (stored == null) return { url: defaultModelUrl }
    if (typeof stored === 'string') return { url: modelUrl(stored) }
    if (typeof stored !== 'object' || Array.isArray(stored)) throw Error('Invalid model settings.')
    const { url, modelName, secret } = stored
    if (
      secret !== undefined &&
      (typeof secret !== 'string' || !/^model-[a-f0-9-]{36}$/.test(secret))
    )
      throw Error('Invalid saved key reference.')
    return { url: modelUrl(url), modelName: name(modelName), secret }
  }
  async function read() {
    return parse(await orca.storage.get(storageKey))
  }
  async function keyFor(saved: Saved) {
    if (!saved.secret) return undefined
    try {
      const raw = await orca.secrets.get(saved.secret)
      const entry = raw && JSON.parse(raw)
      if (entry?.url === saved.url) return token(entry.key)
    } catch {
      // Never surface secret-store diagnostics or send an unauthenticated retry.
    }
    throw Error('Model unavailable. Unlock your OS keyring or replace the saved API key.')
  }
  // A summary can span multiple requests. Never split it across providers.
  function configuredModel(): Model {
    const version = revision
    return async (...args) => {
      const saved = await read()
      const key = await keyFor(saved)
      if (version !== revision) throw Error('Model URL changed. Retry this request.')
      return makeModel(saved.url, saved.modelName, key)(...args)
    }
  }
  async function removeSecret(id: string) {
    try {
      await orca.secrets.delete(id)
    } catch {
      orca.log('Could not remove an unused encrypted model key. Revoke it with the provider.')
      throw Error('An unused encrypted key could not be removed. Revoke it with the provider.')
    }
  }
  orca.panels.handle('trails.model', async (input) => {
    const { action, reuseKey } = input
    const url = modelUrl(input.url)
    const modelName = name(input.modelName)
    const apiKey = input.apiKey == null ? undefined : token(input.apiKey)
    if (saving) throw Error('Model settings are being saved. Try again.')
    if (action !== 'test' && action !== 'save') throw Error('Unknown model action.')
    if (action === 'save') saving = true
    try {
      const stored = await orca.storage.get(storageKey)
      let previous: Saved | undefined
      try {
        previous = parse(stored)
      } catch {
        // A malformed preference can be replaced, but never reused for authentication.
        if (reuseKey) throw Error('Invalid saved model settings. Enter a new key.')
      }
      if (reuseKey && (apiKey || !previous?.secret || previous.url !== url))
        throw Error('A saved API key can only be used with its original URL.')
      const next: Saved = { url, ...(modelName ? { modelName } : {}) }
      if (reuseKey) next.secret = previous!.secret
      if (action === 'test') {
        const key = apiKey ?? (await keyFor(next))
        const result = await makeModel(
          url,
          modelName,
          key,
        )('Return exactly {"status":"ready"}.', { test: true })
        if (result.status !== 'ready')
          throw Error('The model did not return the expected test response.')
        return settings(next)
      }
      // Stage a new key before committing its reference. A failed write leaves the old pair intact.
      if (apiKey) {
        next.secret = 'model-' + randomUUID()
        try {
          await orca.secrets.set(next.secret, JSON.stringify({ url, key: apiKey }))
        } catch {
          throw Error(
            'Cannot save this API key securely. Enable or unlock the OS keyring and retry.',
          )
        }
      }
      try {
        await orca.storage.set(storageKey, next)
      } catch {
        if (apiKey && next.secret) await removeSecret(next.secret)
        throw Error('Could not save model settings.')
      }
      revision++
      orca.panels.post('trails.modelChanged', settings(next))
      if (previous?.secret && previous.secret !== next.secret) await removeSecret(previous.secret)
      return settings(next)
    } finally {
      if (action === 'save') saving = false
    }
  })
  return { configuredModel, current: async () => settings(await read()) }
}
