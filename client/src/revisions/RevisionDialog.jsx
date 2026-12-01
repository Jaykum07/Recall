import { useEffect, useRef, useState } from 'react'
import { buttonClass, inputClass, secondaryClass } from '../problems/shared'
import { changeRevision, scheduleRevision } from './revisions-api'
import { validCalendarDate } from './revision-utils'
import { getProblem } from '../problems/problems-api'

export function RevisionDialog({ action, revision, problemId, accessToken, handleError, onClose, onSaved, onConflict }) {
  const dialog = useRef(null)
  const request = useRef(null)
  const [date, setDate] = useState(action === 'reschedule' ? revision.scheduledFor.slice(0, 10) : '')
  const [confidence, setConfidence] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const needsDate = action === 'schedule' || action === 'reschedule'
  const [minimumDate, setMinimumDate] = useState('')
  const [loadingProblem, setLoadingProblem] = useState(needsDate)
  const [problemError, setProblemError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => { if (element.open) element.close(); request.current?.abort() }
  }, [])

  useEffect(() => {
    if (!needsDate) return
    const controller = new AbortController()
    getProblem(problemId ?? revision.problemId, accessToken, controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return
      const firstSolvedAt = data.userLearningInfo?.firstSolvedAt
      const parsed = new Date(firstSolvedAt)
      if (!firstSolvedAt || Number.isNaN(parsed.getTime())) throw new Error('First solved date unavailable')
      setMinimumDate(parsed.toISOString().slice(0, 10))
      setProblemError('')
      setLoadingProblem(false)
    }).catch((err) => {
      if (!controller.signal.aborted) {
        setProblemError(err.status ? handleError(err) : 'Unable to load the problem’s first solved date. Please try again.')
        setLoadingProblem(false)
      }
    })
    return () => controller.abort()
  }, [needsDate, problemId, revision, accessToken, handleError, retry])

  async function submit(event) {
    event.preventDefault()
    if (request.current || (needsDate && (loadingProblem || problemError || !minimumDate))) return
    setError('')
    setFieldError('')
    if ((action === 'schedule' || action === 'reschedule') && !validCalendarDate(date)) {
      setFieldError('Enter a valid calendar date.')
      return
    }
    if (needsDate && date < minimumDate) {
      setFieldError('Choose a date on or after the problem’s first solved date.')
      return
    }
    if (action === 'complete' && (confidence.trim() === '' || !Number.isFinite(Number(confidence)) || Number(confidence) < 0 || Number(confidence) > 5)) {
      setFieldError('Enter a number from 0 to 5.')
      return
    }
    const controller = new AbortController()
    request.current = controller
    setSaving(true)
    try {
      if (action === 'schedule') {
        await scheduleRevision({ problemId, scheduledFor: date }, accessToken, controller.signal)
      } else {
        const body = { expectedVersion: revision.__v }
        if (action === 'complete') body.confidence = Number(confidence)
        if (action === 'reschedule') body.scheduledFor = date
        await changeRevision(revision._id, action, body, accessToken, controller.signal)
      }
      if (!controller.signal.aborted) onSaved(action)
    } catch (err) {
      if (!controller.signal.aborted) {
        if (err.isTimeout || err.status === null) onConflict(action, true)
        else if (err.status === 409) onConflict(action)
        else if (err.status === 400 && Array.isArray(err.errors)) {
          const detail = err.errors.find((item) => ['scheduledFor', 'confidence'].includes(item.field))
          if (detail) setFieldError(detail.message)
          else setError(handleError(err))
        } else setError(handleError(err))
      }
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  const title = { schedule: 'Schedule revision', complete: 'Complete revision', skip: 'Skip revision?', reschedule: 'Reschedule revision' }[action]
  return <dialog ref={dialog} aria-labelledby="revision-dialog-title" onCancel={(event) => { event.preventDefault(); if (!saving) onClose() }} className="m-auto w-[min(30rem,calc(100%-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-edge p-6 shadow-xl backdrop:bg-black/50">
    <h2 id="revision-dialog-title" className="text-xl font-bold">{title}</h2>
    {revision && <p className="mt-2 text-sm text-muted">Revision {revision.revisionNumber}</p>}
    <form onSubmit={submit} noValidate>
      {needsDate && <div className="mt-5"><label htmlFor="revision-date" className="text-sm font-semibold">Scheduled date</label><input autoFocus id="revision-date" type="date" min={minimumDate || undefined} disabled={loadingProblem || Boolean(problemError)} className={inputClass} value={date} onChange={(event) => setDate(event.target.value)} aria-invalid={Boolean(fieldError)} aria-describedby={fieldError ? 'revision-field-error' : 'revision-date-hint'} /><p id="revision-date-hint" className="mt-1 text-xs text-muted">Choose the first solved date or later, using the UTC calendar.{minimumDate && ` First solved on ${minimumDate} UTC.`}</p>{loadingProblem && <p role="status" className="mt-2 text-sm text-muted">Loading first solved date…</p>}{problemError && <p role="alert" className="mt-2 text-sm text-red-700">{problemError} <button type="button" className="underline" onClick={() => { setProblemError(''); setLoadingProblem(true); setRetry((value) => value + 1) }}>Try again</button></p>}</div>}
      {action === 'complete' && <div className="mt-5"><label htmlFor="revision-confidence" className="text-sm font-semibold">Confidence (0–5)</label><input autoFocus id="revision-confidence" type="number" min="0" max="5" step="any" className={inputClass} value={confidence} onChange={(event) => setConfidence(event.target.value)} aria-invalid={Boolean(fieldError)} aria-describedby={fieldError ? 'revision-field-error' : undefined} /></div>}
      {action === 'skip' && <p className="mt-5 text-sm text-muted">Skip this revision? It will remain in the problem’s history.</p>}
      {fieldError && <p id="revision-field-error" role="alert" className="mt-2 text-sm text-red-700">{fieldError}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      <div className="mt-6 flex flex-wrap justify-end gap-3"><button type="button" className={secondaryClass} disabled={saving} onClick={onClose}>Cancel</button><button type="submit" className={buttonClass} disabled={saving || (needsDate && (loadingProblem || Boolean(problemError) || !minimumDate))}>{saving ? 'Saving…' : title.replace('?', '')}</button></div>
    </form>
  </dialog>
}
