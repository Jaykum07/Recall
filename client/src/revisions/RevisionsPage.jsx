import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getProblem } from '../problems/problems-api'
import { inputClass, secondaryClass, useProblemAuth } from '../problems/shared'
import { revisionQueue } from './revisions-api'
import { RevisionDialog } from './RevisionDialog'
import { RevisionRow } from './RevisionRow'

async function resolveProblems(revisions, accessToken, signal) {
  const ids = [...new Set(revisions.map((revision) => revision.problemId))]
  const names = {}
  let next = 0
  async function worker() {
    while (next < ids.length && !signal.aborted) {
      const id = ids[next++]
      try {
        const response = await getProblem(id, accessToken, signal)
        names[id] = { name: response.data.problemInfo.problemName }
      } catch (error) {
        if (signal.aborted || error.status === 401) throw error
        names[id] = { error: error.status === 404 ? 'Problem unavailable' : 'Problem name could not be loaded' }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(ids.length, 4) }, () => worker()))
  return names
}

export function RevisionsPage() {
  const { accessToken, handleError } = useProblemAuth()
  const [kind, setKind] = useState('due')
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState(10)
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [namesLoading, setNamesLoading] = useState(false)
  const [result, setResult] = useState(null)
  const [names, setNames] = useState({})
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState(null)
  const opener = useRef(null)
  const heading = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    revisionQueue(kind, page, limit, accessToken, controller.signal).then(async ({ data }) => {
      if (controller.signal.aborted) return
      setResult(data)
      setError('')
      setLoading(false)
      setNames({})
      setNamesLoading(true)
      try {
        const resolved = await resolveProblems(data.revisions, accessToken, controller.signal)
        if (!controller.signal.aborted) setNames(resolved)
      } catch (err) {
        if (!controller.signal.aborted) setError(handleError(err))
      } finally {
        if (!controller.signal.aborted) setNamesLoading(false)
      }
    }).catch((err) => {
      if (!controller.signal.aborted) { setError(handleError(err)); setLoading(false) }
    })
    return () => controller.abort()
  }, [kind, page, limit, accessToken, handleError, reload])

  function refresh() { setLoading(true); setReload((value) => value + 1) }
  function open(event, action, revision) { opener.current = event.currentTarget; setNotice(''); setDialog({ action, revision }) }
  function close() {
    setDialog(null)
    requestAnimationFrame(() => { if (opener.current?.isConnected) opener.current.focus(); else heading.current?.focus() })
  }
  function saved(action) {
    close()
    setNotice(`Revision ${action === 'complete' ? 'completed' : action === 'skip' ? 'skipped' : 'rescheduled'}.`)
    refresh()
  }
  function conflict(action, uncertain = false) {
    close()
    setNotice(uncertain ? 'The server outcome is unknown. Review the refreshed queue and problem history before choosing an action again.' : 'This revision changed. Review the latest queue before choosing an action again.')
    refresh()
  }

  return <>
    <h1 id="page-title" ref={heading} tabIndex={-1} className="page-title">Revisions</h1>
    <p className="mt-2 text-muted">Review the problems you have scheduled.</p>
    <p className="mt-2 text-sm text-muted">Queues follow UTC calendar days. Overdue revisions are also included in Due.</p>
    <div className="mt-7 flex flex-wrap items-end justify-between gap-4"><div role="group" aria-label="Revision queue" className="flex flex-wrap gap-2"><button type="button" className={`${secondaryClass} ${kind === 'due' ? 'border-accent bg-accent-soft text-accent' : ''}`} aria-pressed={kind === 'due'} onClick={() => { if (kind !== 'due') { setLoading(true); setKind('due'); setPage(1); setNotice('') } }}>Due</button><button type="button" className={`${secondaryClass} ${kind === 'overdue' ? 'border-accent bg-accent-soft text-accent' : ''}`} aria-pressed={kind === 'overdue'} onClick={() => { if (kind !== 'overdue') { setLoading(true); setKind('overdue'); setPage(1); setNotice('') } }}>Overdue</button></div><label className="text-sm font-semibold">Per page<select className={`${inputClass} ml-2 w-auto`} value={limit} onChange={(event) => { setLoading(true); setPage(1); setLimit(Number(event.target.value)) }}>{[10, 20, 50, 100].map((value) => <option key={value} value={value}>{value}</option>)}</select></label></div>
    {notice && <p role="status" className="mt-5 rounded-xl bg-accent-soft p-4 text-sm text-accent">{notice}</p>}
    <div className="mt-6" aria-live="polite">{loading ? <p className="text-muted">Loading revisions…</p> : error ? <div role="alert" className="rounded-xl border border-edge bg-white p-5"><p>{error}</p><button type="button" className={`${secondaryClass} mt-4`} onClick={refresh}>Try again</button></div> : result && <>
      <p className="mb-4 text-sm font-medium text-muted">{result.pagination.totalRevisions} {kind} {result.pagination.totalRevisions === 1 ? 'revision' : 'revisions'}</p>
      {result.revisions.length === 0 ? <section className="rounded-2xl border border-edge bg-white p-8 text-center"><h2 className="font-semibold">{page > 1 ? 'No revisions on this page' : `No ${kind} revisions`}</h2><p className="mt-2 text-sm text-muted">{page > 1 ? 'Return to a previous page.' : 'You can schedule a revision from a problem’s detail page.'}</p><Link className="mt-3 inline-block text-sm font-semibold text-accent underline" to="/problems">View problems</Link></section> : <ul className="space-y-3">{result.revisions.map((revision) => {
        const problem = names[revision.problemId]
        return <RevisionRow key={revision._id} revision={revision} onAction={open}>{namesLoading && !problem ? 'Loading problem…' : problem?.name ? <Link className="text-accent hover:underline" to={`/problems/${revision.problemId}`}>{problem.name}</Link> : problem?.error ?? 'Problem unavailable'}</RevisionRow>
      })}</ul>}
      {Object.values(names).some((item) => item.error === 'Problem name could not be loaded') && <p className="mt-3 text-sm text-muted">Some problem names could not be loaded. <button type="button" className="text-accent underline" onClick={refresh}>Try again</button></p>}
      <nav aria-label="Revisions pagination" className="mt-5 flex flex-wrap items-center justify-between gap-3"><button type="button" className={secondaryClass} disabled={!result.pagination.hasPreviousPage} onClick={() => { setLoading(true); setPage(page - 1) }}>Previous</button><span className="text-sm text-muted">Page {page} of {result.pagination.totalPages || 1}</span><button type="button" className={secondaryClass} disabled={!result.pagination.hasNextPage || page * limit > 100000} onClick={() => { setLoading(true); setPage(page + 1) }}>Next</button></nav>
    </>}</div>
    {dialog && <RevisionDialog action={dialog.action} revision={dialog.revision} accessToken={accessToken} handleError={handleError} onClose={close} onSaved={saved} onConflict={conflict} />}
  </>
}
