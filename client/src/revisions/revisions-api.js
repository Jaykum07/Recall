import { apiRequest } from '../lib/api'

export function revisionQueue(kind, page, limit, accessToken, signal) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  return apiRequest(`revisions/${kind}?${query}`, { accessToken, signal })
}

export function revisionHistory(problemId, accessToken, signal) {
  const query = new URLSearchParams({ problemId })
  return apiRequest(`revisions?${query}`, { accessToken, signal })
}

export function scheduleRevision(body, accessToken, signal) {
  return apiRequest('revisions', { method: 'POST', body, accessToken, signal })
}

export function changeRevision(id, action, body, accessToken, signal) {
  return apiRequest(`revisions/${encodeURIComponent(id)}/${action}`, { method: 'PATCH', body, accessToken, signal })
}
