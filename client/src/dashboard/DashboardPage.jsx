import { useCallback } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, BookOpen, Layers, RotateCcw, ChartNoAxesColumnIncreasing } from 'lucide-react'
import { Difficulty, formatDate, secondaryClass, useProblemAuth } from '../problems/shared'
import { getProblem, listProblems } from '../problems/problems-api'
import { revisionQueue } from '../revisions/revisions-api'
import { Summary } from '../progress/Summary'
import { useRemote } from '../progress/useRemote'

async function loadDuePreview(accessToken, signal) {
  const response = await revisionQueue('due', 1, 5, accessToken, signal)
  const revisions = response.data.revisions
  const ids = [...new Set(revisions.map((revision) => revision.problemId))]
  const names = {}
  let next = 0
  async function worker() {
    while (next < ids.length && !signal.aborted) {
      const id = ids[next++]
      try {
        const problem = await getProblem(id, accessToken, signal)
        names[id] = { name: problem.data.problemInfo.problemName }
      } catch (error) {
        if (signal.aborted || error.status === 401) throw error
        names[id] = { error: error.status === 404 ? 'Problem unavailable' : 'Problem name could not be loaded' }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(ids.length, 4) }, () => worker()))
  return { revisions, names }
}

function SectionHeader({ title, to, link }) {
  return <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold tracking-tight">{title}</h2><Link to={to} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-accent hover:underline">{link}<ArrowRight size={16} aria-hidden="true" /></Link></div>
}

function LoadState({ state, label }) {
  if (state.loading) return <p role="status" className="py-5 text-sm text-muted">Loading {label}…</p>
  return <div role="alert" className="py-4 text-sm"><p>{state.error}</p><button type="button" className={`${secondaryClass} mt-3`} onClick={state.retry}>Try again</button></div>
}

function DuePreview({ accessToken, handleError }) {
  const load = useCallback((signal) => loadDuePreview(accessToken, signal), [accessToken])
  const state = useRemote(load, handleError)
  return <section className="min-w-0 rounded-2xl border border-edge bg-white p-5 shadow-sm sm:p-6">
    <SectionHeader title="Due revisions" to="/revisions" link="View queue" />
    <p className="mt-1 text-sm text-muted">Pending through today UTC, including overdue.</p>
    {state.loading || state.error ? <LoadState state={state} label="due revisions" /> : state.data.revisions.length === 0 ? <p className="py-6 text-sm text-muted">No revisions are due right now.</p> : <>
      <ul className="mt-4 divide-y divide-edge">{state.data.revisions.map((revision) => {
        const problem = state.data.names[revision.problemId]
        return <li key={revision._id} className="flex flex-wrap items-start justify-between gap-2 py-3"><div className="min-w-0 break-words text-sm font-semibold">{problem?.name ? <Link className="text-ink hover:text-accent hover:underline" to={`/problems/${revision.problemId}`}>{problem.name}</Link> : <span className="text-muted">{problem?.error ?? 'Problem unavailable'}</span>}<p className="mt-1 text-xs font-normal text-muted">Revision {revision.revisionNumber}</p></div><span className="text-xs text-muted">{formatDate(revision.scheduledFor)} UTC</span></li>
      })}</ul>
      {Object.values(state.data.names).some((item) => item.error === 'Problem name could not be loaded') && <p className="mt-2 text-sm text-muted">Some problem names could not be loaded. <button type="button" className="font-semibold text-accent underline" onClick={state.retry}>Try again</button></p>}
    </>}
  </section>
}

function RecentProblems({ accessToken, handleError }) {
  const load = useCallback(async (signal) => (await listProblems({ page: 1, limit: 5 }, accessToken, signal)).data.problems, [accessToken])
  const state = useRemote(load, handleError)
  return <section className="min-w-0 rounded-2xl border border-edge bg-white p-5 shadow-sm sm:p-6">
    <SectionHeader title="Recently added problems" to="/problems" link="View problems" />
    <p className="mt-1 text-sm text-muted">Your latest additions to Recall.</p>
    {state.loading || state.error ? <LoadState state={state} label="problems" /> : state.data.length === 0 ? <p className="py-6 text-sm text-muted">No problems added yet.</p> : <ul className="mt-4 divide-y divide-edge">{state.data.map((problem) => <li key={problem._id} className="flex flex-wrap items-start justify-between gap-3 py-3"><div className="min-w-0"><Link to={`/problems/${problem._id}`} className="break-words text-sm font-semibold hover:text-accent hover:underline">{problem.problemInfo.problemName}</Link><p className="mt-1 text-xs capitalize text-muted">{problem.problemInfo.platform}</p></div><Difficulty value={problem.problemInfo.difficulty} /></li>)}</ul>}
  </section>
}

export function DashboardPage() {
  const { accessToken, handleError } = useProblemAuth()
  const links = [
    { label: 'Problems', to: '/problems', icon: BookOpen },
    { label: 'Topics', to: '/topics', icon: Layers },
    { label: 'Revisions', to: '/revisions', icon: RotateCcw },
    { label: 'Progress', to: '/progress', icon: ChartNoAxesColumnIncreasing },
  ]
  return <>
    <h1 id="page-title" className="page-title">Dashboard</h1>
    <p className="mt-2 text-muted">Your practice and revisions at a glance.</p>
    <Summary accessToken={accessToken} handleError={handleError} />
    <nav aria-label="Workspace" className="mt-7 flex flex-wrap gap-2">{links.map(({ label, to, icon: Icon }) => <Link key={to} to={to} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-edge bg-white px-4 text-sm font-semibold hover:border-accent/40 hover:text-accent"><Icon size={17} aria-hidden="true" />{label}</Link>)}</nav>
    <div className="mt-6 grid gap-4 lg:grid-cols-2"><DuePreview accessToken={accessToken} handleError={handleError} /><RecentProblems accessToken={accessToken} handleError={handleError} /></div>
  </>
}
