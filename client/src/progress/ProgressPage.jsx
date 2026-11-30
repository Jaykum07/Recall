import { useCallback } from 'react'
import { Link } from 'react-router-dom'
import { listProblems } from '../problems/problems-api'
import { secondaryClass, useProblemAuth } from '../problems/shared'
import { Summary } from './Summary'
import { useRemote } from './useRemote'

const difficulties = [
  { value: 'easy', label: 'Easy', color: 'bg-emerald-600' },
  { value: 'medium', label: 'Medium', color: 'bg-amber-500' },
  { value: 'hard', label: 'Hard', color: 'bg-rose-600' },
]

function DifficultyDistribution({ accessToken, handleError }) {
  const load = useCallback(async (signal) => {
    const results = await Promise.all(difficulties.map(({ value }) => listProblems({ difficulty: value, limit: 1 }, accessToken, signal)))
    return results.map((response) => response.data.pagination.totalProblems)
  }, [accessToken])
  const state = useRemote(load, handleError)
  const max = state.data ? Math.max(...state.data) : 0
  return <section aria-labelledby="difficulty-title" className="mt-7 rounded-2xl border border-edge bg-white p-5 shadow-sm sm:p-7">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="difficulty-title" className="text-lg font-semibold">Problems by difficulty</h2><p className="mt-1 text-sm text-muted">Existing problems grouped by their recorded difficulty.</p></div><Link to="/problems" className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline">View problems →</Link></div>
    {state.loading ? <p role="status" className="mt-5 text-sm text-muted">Loading difficulty counts…</p> : state.error ? <div role="alert" className="mt-5"><p className="text-sm">{state.error}</p><button type="button" className={`${secondaryClass} mt-3`} onClick={state.retry}>Try again</button></div> : <>
      {max === 0 && <p className="mt-5 text-sm text-muted">No problems to show yet.</p>}
      <ul className="mt-5 space-y-5">{difficulties.map(({ value, label, color }, index) => <li key={value}>
        <div className="flex items-baseline justify-between gap-3 text-sm"><span className="font-semibold">{label}</span><span className="tabular-nums text-muted">{state.data[index]} {state.data[index] === 1 ? 'problem' : 'problems'}</span></div>
        <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-canvas"><div className={`h-full rounded-full ${color}`} style={{ width: max ? `${state.data[index] / max * 100}%` : '0%' }} /></div>
      </li>)}</ul>
      <p className="mt-5 text-xs text-muted">Counts are fetched separately and may change while you view them.</p>
    </>}
  </section>
}

export function ProgressPage() {
  const { accessToken, handleError } = useProblemAuth()
  return <>
    <h1 id="page-title" className="page-title">Progress</h1>
    <p className="mt-2 text-muted">A view of the problems and revisions in your workspace.</p>
    <Summary accessToken={accessToken} handleError={handleError} />
    <DifficultyDistribution accessToken={accessToken} handleError={handleError} />
  </>
}
