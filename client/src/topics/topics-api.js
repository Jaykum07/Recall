import { apiRequest } from '../lib/api'

export const listTopics = (accessToken, signal) => apiRequest('topics', { accessToken, signal })
export const getTopic = (id, accessToken, signal) => apiRequest(`topics/${encodeURIComponent(id)}`, { accessToken, signal })
export const createTopic = (body, accessToken, signal) => apiRequest('topics', { method: 'POST', body, accessToken, signal })
export const updateTopic = (id, body, accessToken, signal) => apiRequest(`topics/${encodeURIComponent(id)}`, { method: 'PATCH', body, accessToken, signal })
export const deleteTopic = (id, accessToken, signal) => apiRequest(`topics/${encodeURIComponent(id)}`, { method: 'DELETE', accessToken, signal })
