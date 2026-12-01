const DEFAULT_API_BASE_URL = 'http://localhost:5000/api'
const DEFAULT_TIMEOUT_MS = 15000

export class ApiError extends Error {
  constructor(message, { status = null, errors = null, retryAfter = null, isTimeout = false } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.errors = errors
    this.retryAfter = retryAfter
    this.isTimeout = isTimeout
  }
}

function getApiUrl(endpoint) {
  let base
  try {
    base = new URL(import.meta.env?.VITE_API_BASE_URL || DEFAULT_API_BASE_URL)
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

export async function apiRequest(endpoint, { method = 'GET', body, accessToken, signal, headers, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const url = getApiUrl(endpoint)
  const requestHeaders = new Headers(headers)
  requestHeaders.set('Accept', 'application/json')
  requestHeaders.delete('Authorization')
  if (accessToken) requestHeaders.set('Authorization', `Bearer ${accessToken}`)
  if (body !== undefined) requestHeaders.set('Content-Type', 'application/json')
  const requestBody = body === undefined ? undefined : JSON.stringify(body)

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) throw new Error('Invalid request timeout')
  if (signal?.aborted) throw new DOMException('Request cancelled', 'AbortError')
  const controller = new AbortController()
  let timer
  let cancel
  const cancellation = new Promise((resolve, reject) => {
    cancel = () => {
      controller.abort()
      reject(new DOMException('Request cancelled', 'AbortError'))
    }
    signal?.addEventListener('abort', cancel, { once: true })
    timer = setTimeout(() => {
      controller.abort()
      reject(new ApiError('The request timed out. Please try again.', { isTimeout: true }))
    }, timeoutMs)
  })

  try {
    return await Promise.race([performRequest(), cancellation])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }

  async function performRequest() {
    let response
    try {
      response = await fetch(url, {
        method,
        headers: requestHeaders,
        body: requestBody,
        signal: controller.signal,
      })
    } catch (error) {
      if (controller.signal.aborted) throw error
      throw new ApiError('Unable to reach the server')
    }

    const retryAfter = response.headers.get('Retry-After')
    let envelope
    try {
      envelope = await response.json()
    } catch (error) {
      if (controller.signal.aborted) throw error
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
}
