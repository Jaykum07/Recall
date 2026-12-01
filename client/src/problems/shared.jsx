/* eslint-disable react-refresh/only-export-components */
import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/auth-context'
import { getTopics } from './problems-api'
import { topicHierarchy } from '../topics/topic-tree'

export const inputClass = 'mt-1.5 min-h-11 w-full rounded-xl border border-edge bg-white px-3 text-ink'
export const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-white hover:bg-[#194e3b] disabled:cursor-not-allowed disabled:opacity-50'
export const secondaryClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-edge bg-white px-4 text-sm font-semibold hover:bg-canvas disabled:opacity-50'

export function useProblemAuth() {
  const { accessToken, signOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const handleError = useCallback((error) => {
    if (error?.status === 401) {
      signOut()
      navigate('/login', { replace: true, state: { from: location.pathname + location.search, message: 'Your session expired. Please log in again.' } })
      return 'Your session expired. Please log in again.'
    }
    if (error?.status === 404) return 'This item could not be found.'
    if (error?.isTimeout) return 'The request timed out. Please try again.'
    if (error?.status === null) return 'Unable to connect. Check your connection and try again.'
    return error?.status && error.status < 500 ? error.message : 'Something went wrong. Please try again.'
  }, [signOut, navigate, location.pathname, location.search])
  return { accessToken, handleError }
}

export function useTopics(accessToken, handleError) {
  const [state, setState] = useState({ topics: [], loading: true, error: '' })
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    getTopics(accessToken, controller.signal).then((response) => {
      if (!controller.signal.aborted) setState({ topics: response.data, loading: false, error: '' })
    }).catch((error) => {
      if (!controller.signal.aborted) setState({ topics: [], loading: false, error: handleError(error) })
    })
    return () => controller.abort()
  }, [accessToken, handleError, retry])
  return { ...state, retryTopics: () => { setState((s) => ({ ...s, loading: true, error: '' })); setRetry((n) => n + 1) } }
}

export function TopicNames({ ids = [], topics }) {
  if (!ids.length) return <span className="text-muted">No topics</span>
  const names = topicHierarchy(topics).paths
  return <span>{ids.map((id) => names.get(id) ?? 'Unavailable topic').join(', ')}</span>
}

export function TopicSelector({ topics, value, onChange, disabled }) {
  const paths = topicHierarchy(topics).paths
  return <fieldset disabled={disabled} className="rounded-xl border border-edge p-4"><legend className="px-1 text-sm font-semibold">Topics</legend>
    {topics.length === 0 ? <p className="text-sm text-muted">No topics available.</p> : <div className="grid gap-2 sm:grid-cols-2">{topics.map((topic) => <label key={topic._id} className="flex min-w-0 items-start gap-2 break-words text-sm"><input type="checkbox" className="mt-1 accent-accent" checked={value.includes(topic._id)} onChange={(event) => onChange(event.target.checked ? [...value, topic._id] : value.filter((id) => id !== topic._id))} /><span className="min-w-0 break-words">{paths.get(topic._id)}</span></label>)}</div>}
    {value.some((id) => !topics.some((topic) => topic._id === id)) && <p className="mt-2 text-sm text-muted">Unavailable topic associations will be preserved.</p>}
  </fieldset>
}

export function Difficulty({ value }) {
  const colors = { easy: 'bg-emerald-50 text-emerald-800', medium: 'bg-amber-50 text-amber-800', hard: 'bg-rose-50 text-rose-800' }
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${colors[value] ?? 'bg-canvas text-ink'}`}>{value}</span>
}

export function formatDate(value) {
  const date = new Date(value)
  return value && !Number.isNaN(date.getTime()) ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(date) : 'Not available'
}
