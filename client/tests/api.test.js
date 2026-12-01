import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apiRequest, ApiError } from '../src/lib/api.js'

const success = () => new Response(JSON.stringify({ success: true, message: 'OK', data: { value: 1 } }), { status: 200 })

test('successful request preserves the envelope and cleans up timeout and caller listener', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => success())
  const controller = new AbortController()
  const add = t.mock.method(controller.signal, 'addEventListener')
  const remove = t.mock.method(controller.signal, 'removeEventListener')
  const clear = t.mock.method(globalThis, 'clearTimeout')
  const response = await apiRequest('example', { accessToken: 'test-token', signal: controller.signal, timeoutMs: 1000 })
  assert.deepEqual(response, { success: true, message: 'OK', data: { value: 1 } })
  assert.equal(fetch.mock.calls[0].arguments[1].headers.get('Authorization'), 'Bearer test-token')
  assert.equal(add.mock.callCount(), 1)
  assert.equal(remove.mock.callCount(), 1)
  assert.equal(clear.mock.callCount(), 1)
})

test('timeout is identifiable even when fetch ignores cancellation', async (t) => {
  t.mock.method(globalThis, 'fetch', () => new Promise(() => {}))
  const controller = new AbortController()
  const remove = t.mock.method(controller.signal, 'removeEventListener')
  const clear = t.mock.method(globalThis, 'clearTimeout')
  await assert.rejects(apiRequest('example', { signal: controller.signal, timeoutMs: 10 }), (error) => error instanceof ApiError && error.isTimeout && error.status === null)
  assert.equal(remove.mock.callCount(), 1)
  assert.equal(clear.mock.callCount(), 1)
})

test('timeout remains identifiable when fetch rejects on abort', async (t) => {
  t.mock.method(globalThis, 'fetch', (url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true })
  }))
  await assert.rejects(apiRequest('example', { timeoutMs: 10 }), (error) => error instanceof ApiError && error.isTimeout)
})

test('caller cancellation is not classified as timeout or network failure', async (t) => {
  t.mock.method(globalThis, 'fetch', () => new Promise(() => {}))
  const controller = new AbortController()
  const pending = apiRequest('example', { signal: controller.signal, timeoutMs: 1000 })
  controller.abort()
  await assert.rejects(pending, (error) => error.name === 'AbortError' && !(error instanceof ApiError))
  await assert.rejects(apiRequest('example', { signal: controller.signal }), { name: 'AbortError' })
})

test('network failures remain distinct from timeout and HTTP errors', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('network detail') })
  await assert.rejects(apiRequest('example'), (error) => error instanceof ApiError && error.status === null && !error.isTimeout && error.message === 'Unable to reach the server')
})

test('HTTP errors and response body timeout retain their distinct classifications', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ message: 'Invalid input', errors: [{ field: 'name', message: 'Required' }] }), { status: 400 }))
  await assert.rejects(apiRequest('example'), (error) => error.status === 400 && error.message === 'Invalid input' && error.errors[0].field === 'name' && !error.isTimeout)
  fetch.mock.mockImplementation(async () => ({ ok: true, status: 200, headers: new Headers(), json: () => new Promise(() => {}) }))
  await assert.rejects(apiRequest('example', { timeoutMs: 10 }), (error) => error.isTimeout)
})

test('GET retries are explicit and timed-out mutations are sent once', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => new Promise(() => {}))
  await assert.rejects(apiRequest('problems', { timeoutMs: 10 }), (error) => error.isTimeout)
  assert.equal(fetch.mock.callCount(), 1)
  fetch.mock.mockImplementation(async () => success())
  assert.equal((await apiRequest('problems', { timeoutMs: 100 })).success, true)
  assert.equal(fetch.mock.callCount(), 2)
  fetch.mock.mockImplementation(() => new Promise(() => {}))
  await assert.rejects(apiRequest('problems', { method: 'POST', body: { name: 'draft' }, timeoutMs: 10 }), (error) => error.isTimeout)
  assert.equal(fetch.mock.callCount(), 3)
})

test('authentication and version conflicts retain their HTTP status', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ message: 'Authentication required' }), { status: 401 }))
  await assert.rejects(apiRequest('example'), (error) => error.status === 401 && !error.isTimeout)
  fetch.mock.mockImplementation(async () => new Response(JSON.stringify({ message: 'Problem version conflict' }), { status: 409 }))
  await assert.rejects(apiRequest('example', { method: 'PATCH', body: {} }), (error) => error.status === 409 && error.message === 'Problem version conflict')
})
