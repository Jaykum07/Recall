const DEFAULT_API_BASE_URL = 'http://localhost:5000/api'

export class ApiError extends Error {
  constructor(message, { status = null, errors = null, retryAfter = null } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.errors = errors
    this.retryAfter = retryAfter
  }
}

function getApiUrl(endpoint) {
  let base
  try {
    base = new URL(import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL)
  } catch {
    throw new Error('Invalid API base URL')
  }

  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error('Invalid API base URL')
  }
  if (typeof endpoint !== 'string' || !endpoint || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(endpoint) || endpoint.includes('\\')) {
    throw new Error('Invalid API endpoint')
  }

  const basePath = base.pathname.replace(/\/+$/, '')
  const url = new URL(`${base.origin}${basePath}/${endpoint.replace(/^\/+/, '')}`)
  if (url.origin !== base.origin || (basePath && !url.pathname.startsWith(`${basePath}/`))) {
    throw new Error('Invalid API endpoint')
  }
  return url.toString()
}

export async function apiRequest(endpoint, { method = 'GET', body, accessToken, signal, headers } = {}) {
  const url = getApiUrl(endpoint)
  const requestHeaders = new Headers(headers)
  requestHeaders.set('Accept', 'application/json')
  requestHeaders.delete('Authorization')
  if (accessToken) requestHeaders.set('Authorization', `Bearer ${accessToken}`)
  if (body !== undefined) requestHeaders.set('Content-Type', 'application/json')
  const requestBody = body === undefined ? undefined : JSON.stringify(body)

  let response
  try {
    response = await fetch(url, {
      method,
      headers: requestHeaders,
      body: requestBody,
      signal,
    })
  } catch (error) {
    if (error.name === 'AbortError' || signal?.aborted) throw error
    throw new ApiError('Unable to reach the server')
  }

  const retryAfter = response.headers.get('Retry-After')
  let envelope
  try {
    envelope = await response.json()
  } catch (error) {
    if (error.name === 'AbortError' || signal?.aborted) throw error
    throw new ApiError('Invalid response from the server', { status: response.status, retryAfter })
  }

  if (!response.ok) {
    const message = response.status >= 500 ? 'Server error' : envelope?.message
    throw new ApiError(typeof message === 'string' && message ? message : 'Request failed', {
      status: response.status,
      errors: response.status >= 500 ? null : envelope?.errors ?? null,
      retryAfter,
    })
  }

  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) || envelope.success !== true || typeof envelope.message !== 'string') {
    throw new ApiError('Invalid response from the server', { status: response.status })
  }
  return envelope
}
