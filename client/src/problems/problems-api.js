import { apiRequest } from '../lib/api'

export function listProblems(query, accessToken, signal) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== '' && value != null && (key !== 'order' || query.sortBy)) params.set(key, String(value))
  }
  return apiRequest(`problems?${params}`, { accessToken, signal })
}

export const getProblem = (id, accessToken, signal) => apiRequest(`problems/${encodeURIComponent(id)}`, { accessToken, signal })
export const getTopics = (accessToken, signal) => apiRequest('topics', { accessToken, signal })
export const createProblem = (body, accessToken, signal) => apiRequest('problems', { method: 'POST', body, accessToken, signal })
export const updateProblem = (id, body, accessToken, signal) => apiRequest(`problems/${encodeURIComponent(id)}`, { method: 'PATCH', body, accessToken, signal })
export const deleteProblem = (id, accessToken, signal) => apiRequest(`problems/${encodeURIComponent(id)}`, { method: 'DELETE', accessToken, signal })
