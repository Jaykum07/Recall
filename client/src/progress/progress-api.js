import { apiRequest } from '../lib/api'

export function getProgressSummary(accessToken, signal) {
  return apiRequest('progress/summary', { accessToken, signal })
}
