import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { deleteProblem, getProblem } from './problems-api'
import { buttonClass, secondaryClass, useProblemAuth, useTopics, TopicNames, Difficulty, formatDate } from './shared'
import { RevisionHistory } from '../revisions/RevisionHistory'

export function ProblemDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { accessToken, handleError } = useProblemAuth()
  const topics = useTopics(accessToken, handleError)
  const [problem, setProblem] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notFound, setNotFound] = useState(false)
  const [retry, setRetry] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteUncertain, setDeleteUncertain] = useState(false)
  const request = useRef(null)
  const dialog = useRef(null)
  useEffect(() => {
    const controller = new AbortController()
    getProblem(id, accessToken, controller.signal).then((response) => {
      if (!controller.signal.aborted) { setProblem(response.data); setLoading(false); setError('') }
    }).catch((err) => {
      if (!controller.signal.aborted) { setNotFound(err.status === 404 || err.status === 400); setError(handleError(err)); setLoading(false) }
    })
    return () => controller.abort()
  }, [id, accessToken, handleError, retry])
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => { if (confirming) dialog.current?.showModal() }, [confirming])
  async function checkDeletion(controller) {
    try {
      const response = await getProblem(id, accessToken, controller.signal)
      if (!controller.signal.aborted) {
        setProblem(response.data)
        setDeleteUncertain(false)
        setError('The deletion outcome is unknown. The problem is currently available. Review it before trying again.')
      }
    } catch (err) {
      if (controller.signal.aborted) return
      if (err.status === 404) navigate('/problems', { replace: true, state: { message: 'The problem is no longer available.' } })
      else setError(`The deletion outcome is unknown. Could not check the problem. ${handleError(err)}`)
    }
  }
  async function retryDeletionCheck() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setDeleting(true)
    try { await checkDeletion(controller) }
    finally { if (request.current === controller) request.current = null; if (!controller.signal.aborted) setDeleting(false) }
  }
  async function remove() {
    if (request.current || deleteUncertain) return
    const controller = new AbortController()
    request.current = controller
    setDeleting(true)
    try {
      await deleteProblem(id, accessToken, controller.signal)
      if (!controller.signal.aborted) navigate('/problems', { replace: true, state: { message: 'Problem deleted.' } })
    } catch (err) {
      if (!controller.signal.aborted) {
        dialog.current?.close(); setConfirming(false)
        if (err.isTimeout || err.status === null) {
          setDeleteUncertain(true)
          setError('The deletion outcome is unknown. Checking the problem…')
          await checkDeletion(controller)
        } else setError(handleError(err))
      }
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setDeleting(false)
    }
  }
  return <><Link className="text-sm font-semibold text-accent hover:underline" to="/problems">← Back to problems</Link>
    {loading ? <><h1 id="page-title" className="page-title mt-5">Problem</h1><p className="mt-5 text-muted" role="status">Loading problem…</p></> : !problem ? <><h1 id="page-title" className="page-title mt-5">{notFound ? 'Problem not found' : 'Problem'}</h1><p role="alert" className="mt-4 text-muted">{notFound ? 'This problem is unavailable or no longer exists.' : error}</p>{!notFound && <button className={`${secondaryClass} mt-4`} onClick={() => { setLoading(true); setRetry((n) => n + 1) }}>Try again</button>}</> : <>
      <div className="mt-5 flex flex-wrap items-start justify-between gap-4"><div className="min-w-0"><h1 id="page-title" className="page-title break-words">{problem.problemInfo.problemName}</h1><div className="mt-3 flex flex-wrap items-center gap-3"><Difficulty value={problem.problemInfo.difficulty} /><span className="text-sm capitalize text-muted">{problem.problemInfo.platform}</span>{/^https?:\/\//i.test(problem.problemInfo.problemUrl) && <a href={problem.problemInfo.problemUrl} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-accent underline">Open problem ↗</a>}</div></div><div className="flex gap-2"><Link className={secondaryClass} to={`/problems/${id}/edit`}>Edit</Link><button className={secondaryClass} disabled={deleteUncertain || deleting} onClick={() => setConfirming(true)}>Delete</button></div></div>
      {location.state?.message && <p role="status" className="mt-4 rounded-xl bg-accent-soft p-4 text-sm text-accent">{location.state.message}</p>}
      {error && <p role="alert" className="mt-4 text-red-700">{error}</p>}
      {deleteUncertain && <button type="button" className={`${secondaryClass} mt-3`} disabled={deleting} onClick={retryDeletionCheck}>Check problem again</button>}
      {topics.error && <p role="alert" className="mt-4 text-sm text-red-700">Topics could not be loaded. <button className="underline" onClick={topics.retryTopics}>Try again</button></p>}
      <section className="mt-7 rounded-2xl border border-edge bg-white p-5 sm:p-7"><h2 className="text-lg font-semibold">Problem details</h2><dl className="mt-5 grid gap-5 text-sm sm:grid-cols-2"><div><dt className="font-semibold">First solved</dt><dd className="mt-1 text-muted">{formatDate(problem.userLearningInfo.firstSolvedAt)}</dd></div><div><dt className="font-semibold">Last solved</dt><dd className="mt-1 text-muted">{formatDate(problem.userLearningInfo.lastSolvedAt)}</dd></div><div><dt className="font-semibold">Confidence</dt><dd className="mt-1 text-muted">{problem.userLearningInfo.confidence} / 5</dd></div><div className="break-words"><dt className="font-semibold">Topics</dt><dd className="mt-1 text-muted">{topics.loading ? 'Loading…' : <TopicNames ids={problem.problemInfo.topicIds} topics={topics.topics} />}</dd></div><div className="break-words sm:col-span-2"><dt className="font-semibold">Tags</dt><dd className="mt-1 text-muted">{problem.problemInfo.tags?.join(', ') || 'None'}</dd></div><div className="break-words sm:col-span-2"><dt className="font-semibold">Description</dt><dd className="mt-1 whitespace-pre-wrap text-muted">{problem.problemInfo.description || 'No description added.'}</dd></div></dl></section>
      <section className="mt-5 rounded-2xl border border-edge bg-white p-5 sm:p-7"><h2 className="text-lg font-semibold">Learning notes</h2><dl className="mt-5 grid gap-5 text-sm">{[['What I learned', 'whatILearned'], ['What I struggled with', 'whatIStruggledWith'], ['Mistakes', 'mistake']].map(([label, key]) => <div key={key}><dt className="font-semibold">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-muted">{problem.userLearningInfo[key] || 'No notes added.'}</dd></div>)}</dl></section>
      <RevisionHistory key={id} problemId={id} />
      {confirming && <dialog ref={dialog} onCancel={(event) => { if (deleting) event.preventDefault(); else setConfirming(false) }} onClose={() => setConfirming(false)} className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-2xl border border-edge p-6 shadow-xl backdrop:bg-black/50"><h2 className="text-xl font-bold">Delete problem?</h2><p className="mt-3 break-words text-muted">Delete “{problem.problemInfo.problemName}”? This action cannot be undone.</p><div className="mt-6 flex flex-wrap justify-end gap-3"><button disabled={deleting} className={secondaryClass} onClick={() => dialog.current?.close()}>Cancel</button><button disabled={deleting} className={buttonClass} onClick={remove}>{deleting ? 'Deleting…' : 'Delete problem'}</button></div></dialog>}
    </>}
  </>
}
