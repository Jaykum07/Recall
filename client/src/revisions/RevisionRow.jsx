import { secondaryClass } from '../problems/shared'
import { formatCompletion, formatRevisionDate } from './revision-utils'

export function RevisionRow({ revision, children, onAction }) {
  return <li className="min-w-0 rounded-xl border border-edge bg-white p-4">
    <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0">{children && <div className="break-words font-semibold">{children}</div>}<p className="mt-1 text-sm text-muted">Revision {revision.revisionNumber} · Scheduled {formatRevisionDate(revision.scheduledFor)} UTC</p><p className="mt-1 text-sm capitalize text-muted">{revision.status}</p>{revision.status === 'completed' && <p className="mt-1 text-sm text-muted">Completed {formatCompletion(revision.completedAt)} · Confidence {revision.confidence} / 5</p>}</div>
      {revision.status === 'pending' && <div className="flex flex-wrap gap-2">{[['complete', 'Complete'], ['skip', 'Skip'], ['reschedule', 'Reschedule']].map(([action, label]) => <button key={action} type="button" className={secondaryClass} onClick={(event) => onAction(event, action, revision)} aria-label={`${label} revision ${revision.revisionNumber}`}>{label}</button>)}</div>}
    </div>
  </li>
}
