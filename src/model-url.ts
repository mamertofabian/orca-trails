const path = '/v1/chat/completions'
export const defaultModelUrl = 'http://127.0.0.1:1234' + path

export function modelUrl(value: unknown): string {
  const invalid =
    'Enter a server URL, API base or chat completions URL without credentials, query or fragment.'
  if (typeof value !== 'string') throw Error(invalid)
  const input = value.trim()
  if (input.length > 512 || !/^https?:\/\/[^/]/i.test(input) || /[\s\\?#@]/.test(input))
    throw Error(invalid)
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw Error(invalid)
  }
  const base = url.pathname.replace(/\/+$/, '')
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    throw Error('Use HTTPS for a model server on another computer.')
  const endpoint = url.origin + (!base ? path : base.endsWith('/chat/completions') ? base : base + '/chat/completions')
  if (endpoint.length > 512) throw Error('The complete model URL must fit within 512 characters.')
  return endpoint
}
