import { useEffect, useRef, useState } from 'react'
import { buttonClass, secondaryClass, useProblemAuth } from '../problems/shared'
import { revisionHistory } from './revisions-api'
import { RevisionDialog } from './RevisionDialog'
import { RevisionRow } from './RevisionRow'

export function RevisionHistory({ problemId }) {
  const { accessToken, handleError } = useProblemAuth()
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reload, setReload] = useState(0)
  const [dialog, setDialog] = useState(null)
  const opener = useRef(null)
  const heading = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    revisionHistory(problemId, accessToken, controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) { setHistory(data); setError(''); setLoading(false) }
    }).catch((err) => {
      if (!controller.signal.aborted) { setError(handleError(err)); setLoading(false) }
    })
    return () => controller.abort()
  }, [problemId, accessToken, handleError, reload])

  function refresh() { setLoading(true); setReload((value) => value + 1) }
  function open(event, action, revision = null) { opener.current = event.currentTarget; setNotice(''); setDialog({ action, revision }) }
  function close() {
    setDialog(null)
    requestAnimationFrame(() => { if (opener.current?.isConnected) opener.current.focus(); else heading.current?.focus() })
  }
  function saved(action) {
    close()
    setNotice(action === 'schedule' ? 'Revision scheduled.' : `Revision ${action === 'complete' ? 'completed' : action === 'skip' ? 'skipped' : 'rescheduled'}.`)
    refresh()
  }
  function conflict(action, uncertain = false) {
    close()
    setNotice(uncertain ? 'The server outcome is unknown. Review the refreshed history before deciding whether to try again.' : action === 'schedule' ? 'A pending revision may already exist, or another scheduling request changed the history. Review the latest history.' : 'This revision changed. Review the latest history before choosing an action again.')
    refresh()
  }

  return <section className="mt-5 rounded-2xl border border-edge bg-white p-5 sm:p-7" aria-labelledby="revision-history-title">
    <div className="flex flex-wrap items-start justify-between gap-4"><div><h2 id="revision-history-title" ref={heading} tabIndex={-1} className="text-lg font-semibold">Revisions</h2><p className="mt-1 text-sm text-muted">Scheduled dates follow the UTC calendar.</p></div><button type="button" className={buttonClass} disabled={loading || Boolean(error)} onClick={(event) => open(event, 'schedule')}>Schedule revision</button></div>
    {notice && <p role="status" className="mt-4 rounded-xl bg-accent-soft p-3 text-sm text-accent">{notice}</p>}
    <div className="mt-5" aria-live="polite">{loading ? <p className="text-sm text-muted">Loading revision history…</p> : error ? <div role="alert"><p className="text-sm text-red-700">{error}</p><button type="button" className={`${secondaryClass} mt-3`} onClick={refresh}>Try again</button></div> : history.length === 0 ? <p className="text-sm text-muted">No revisions scheduled for this problem yet.</p> : <ol className="space-y-3">{history.map((revision) => <RevisionRow key={revision._id} revision={revision} onAction={open} />)}</ol>}</div>
    {dialog && <RevisionDialog action={dialog.action} revision={dialog.revision} problemId={problemId} accessToken={accessToken} handleError={handleError} onClose={close} onSaved={saved} onConflict={conflict} />}
  </section>
}
