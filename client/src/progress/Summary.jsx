import { useCallback } from 'react'
import { BookOpen, CalendarClock, CircleAlert, CircleCheck } from 'lucide-react'
import { formatDate, secondaryClass } from '../problems/shared'
import { getProgressSummary } from './progress-api'
import { useRemote } from './useRemote'

const metrics = [
  { key: 'totalProblems', label: 'Total problems', description: 'Problems in your workspace', icon: BookOpen },
  { key: 'dueRevisions', label: 'Due revisions', description: 'Scheduled through today UTC', icon: CalendarClock },
  { key: 'overdueRevisions', label: 'Overdue revisions', description: 'Included in due revisions', icon: CircleAlert },
  { key: 'completedRevisions', label: 'Completed revisions', description: 'All-time completed revisions', icon: CircleCheck },
]

export function Summary({ accessToken, handleError }) {
  const load = useCallback(async (signal) => (await getProgressSummary(accessToken, signal)).data, [accessToken])
  const summary = useRemote(load, handleError)

  if (summary.loading) return <p role="status" className="mt-7 text-muted">Loading your summary…</p>
  if (summary.error) return <div role="alert" className="mt-7 rounded-2xl border border-edge bg-white p-5"><p>{summary.error}</p><button type="button" className={`${secondaryClass} mt-4`} onClick={summary.retry}>Try again</button></div>

  return <section aria-label="Your summary" className="mt-7">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {metrics.map(({ key, label, description, icon: Icon }) => <article key={key} className="rounded-2xl border border-edge bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-3"><h2 className="text-sm font-semibold text-muted">{label}</h2><span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent"><Icon size={18} aria-hidden="true" /></span></div>
        <p className="mt-3 text-3xl font-bold tracking-tight tabular-nums">{summary.data[key]}</p>
        <p className="mt-2 text-xs leading-relaxed text-muted">{description}</p>
      </article>)}
    </div>
    <p className="mt-3 text-xs leading-relaxed text-muted">Revision dates use UTC. Today starts {formatDate(summary.data.todayStartUTC)} at 00:00 UTC. Completed counts include each completed revision, including multiple revisions of one problem.</p>
  </section>
}
