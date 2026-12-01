import { useEffect, useRef, useState } from 'react'
import { buttonClass, inputClass, secondaryClass } from '../problems/shared'
import { createTopic, deleteTopic, getTopic, listTopics, updateTopic } from './topics-api'
import { descendantIds } from './topic-tree'

export function TopicDialog({ action, topic, topics, paths, accessToken, handleError, onClose, onSaved, onRefresh, refreshing, refreshError }) {
  const dialog = useRef(null)
  const request = useRef(null)
  const [loading, setLoading] = useState(action === 'edit')
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [version, setVersion] = useState(null)
  const [latest, setLatest] = useState(null)
  const [conflicted, setConflicted] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [checked, setChecked] = useState(null)
  const [errors, setErrors] = useState({})
  const [retry, setRetry] = useState(0)
  const [form, setForm] = useState({ name: '', description: '', parentTopicId: '' })
  const excluded = action === 'edit' ? descendantIds(topic._id, topics) : new Set()

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [])

  useEffect(() => {
    if (action !== 'edit') return
    const controller = new AbortController()
    getTopic(topic._id, accessToken, controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return
      setForm({ name: data.name, description: data.description ?? '', parentTopicId: data.parentTopicId ?? '' })
      setVersion(data.__v)
      setLoading(false)
      setLoadError('')
    }).catch((err) => {
      if (!controller.signal.aborted) { setLoadError(handleError(err)); setLoading(false) }
    })
    return () => controller.abort()
  }, [action, topic, accessToken, handleError, retry])

  useEffect(() => () => request.current?.abort(), [])

  function close() {
    if (!saving) onClose()
  }

  async function reloadLatest() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setSaving(true)
    try {
      const response = await getTopic(topic._id, accessToken, controller.signal)
      if (!controller.signal.aborted) setLatest(response.data)
    } catch (err) {
      if (!controller.signal.aborted) setError(`Could not load the latest topic. ${handleError(err)}`)
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  async function checkOutcome(signal) {
    if (action === 'create') {
      const response = await listTopics(accessToken, signal)
      if (!signal.aborted) setChecked(response.data.filter((item) => item.name.toLowerCase() === form.name.trim().toLowerCase()))
    } else {
      try {
        const response = await getTopic(topic._id, accessToken, signal)
        if (!signal.aborted) setChecked(response.data)
      } catch (err) {
        if (err.status === 404 && !signal.aborted) setChecked(false)
        else throw err
      }
    }
  }
  async function retryCheck() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setSaving(true)
    try { await checkOutcome(controller.signal) }
    catch (err) { if (!controller.signal.aborted) setError(`Could not check the latest topics. ${handleError(err)}`) }
    finally { if (request.current === controller) request.current = null; if (!controller.signal.aborted) setSaving(false) }
  }

  async function submit(event) {
    event.preventDefault()
    if (request.current || loading || loadError || conflicted || uncertain) return
    const fieldErrors = {}
    const name = form.name.trim()
    const description = form.description.trim()
    if (action !== 'delete') {
      if (name.length < 2 || name.length > 50) fieldErrors.name = 'Enter 2–50 characters.'
      if (description.length > 500) fieldErrors.description = 'Use at most 500 characters.'
      if (form.parentTopicId && (!topics.some((item) => item._id === form.parentTopicId) || excluded.has(form.parentTopicId))) fieldErrors.parentTopicId = 'Choose an available parent topic.'
    }
    setErrors(fieldErrors)
    setError('')
    setStale(false)
    if (Object.keys(fieldErrors).length) return

    const controller = new AbortController()
    request.current = controller
    setSaving(true)
    try {
      const body = { name, description: description || null, parentTopicId: form.parentTopicId || null }
      if (action === 'create') await createTopic(body, accessToken, controller.signal)
      else if (action === 'edit') await updateTopic(topic._id, { ...body, expectedVersion: version }, accessToken, controller.signal)
      else await deleteTopic(topic._id, accessToken, controller.signal)
      if (!controller.signal.aborted) onSaved(action)
    } catch (err) {
      if (!controller.signal.aborted) {
        if (action === 'edit' && ((err.status === 409 && err.message === 'Topic version conflict') || err.isTimeout || err.status === null)) {
          setConflicted(true)
          setError(err.status === 409 ? 'This topic changed in another session. Review the latest information before saving your draft.' : 'The server outcome is unknown. Review the latest topic before saving your draft again.')
          try {
            const response = await getTopic(topic._id, accessToken, controller.signal)
            if (!controller.signal.aborted) setLatest(response.data)
          } catch (refreshError) {
            if (!controller.signal.aborted) setError(`Could not load the latest topic. ${handleError(refreshError)}`)
          }
          return
        }
        if (err.isTimeout || err.status === null) {
          setUncertain(true)
          setChecked(null)
          setError('The server outcome is unknown. Check the latest topics before deciding whether to try again.')
          try { await checkOutcome(controller.signal) }
          catch (refreshError) { if (!controller.signal.aborted) setError(`The outcome is unknown and topics could not be checked. ${handleError(refreshError)}`) }
          return
        }
        const fields = {}
        if (Array.isArray(err.errors)) {
          for (const item of err.errors) if (['name', 'description', 'parentTopicId'].includes(item.field)) fields[item.field] = item.message
        }
        setErrors(fields)
        setError(Object.keys(fields).length ? 'Please check the highlighted fields.' : handleError(err))
        setStale(err.status === 404 || err.status === 409 || err.message === 'Topic hierarchy cannot contain cycles')
      }
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  const heading = action === 'create' ? 'Add topic' : action === 'edit' ? 'Edit topic' : 'Delete topic?'
  return <dialog ref={dialog} aria-labelledby="topic-dialog-title" onCancel={(event) => { event.preventDefault(); close() }} className="m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-edge p-6 shadow-xl backdrop:bg-black/50 sm:p-7">
    <h2 id="topic-dialog-title" className="text-xl font-bold">{heading}</h2>
    {action !== 'create' && <p className="mt-2 break-words text-sm text-muted">{paths.get(topic._id) ?? topic.name}</p>}
    {loading ? <p role="status" className="mt-5 text-muted">Loading topic…</p> : loadError ? <div role="alert" className="mt-5"><p>{loadError}</p><button type="button" className={`${secondaryClass} mt-3`} onClick={() => { setLoadError(''); setLoading(true); setRetry((value) => value + 1) }}>Try again</button></div> : <form onSubmit={submit} noValidate>
      {action === 'delete' ? <p className="mt-5 text-sm leading-relaxed text-muted">This action cannot be undone. Deletion is blocked if this topic has child topics or is assigned to problems.</p> : <div className="mt-5 space-y-4">
        <div><label htmlFor="topic-name" className="text-sm font-semibold">Name</label><input id="topic-name" className={inputClass} value={form.name} maxLength={50} onChange={(event) => setForm({ ...form, name: event.target.value })} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'topic-name-error' : undefined} autoFocus />{errors.name && <p id="topic-name-error" className="mt-1 text-sm text-red-700">{errors.name}</p>}</div>
        <div><label htmlFor="topic-description" className="text-sm font-semibold">Description <span className="font-normal text-muted">(optional)</span></label><textarea id="topic-description" className={`${inputClass} py-3`} rows={3} maxLength={500} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} aria-invalid={Boolean(errors.description)} aria-describedby={errors.description ? 'topic-description-error' : undefined} />{errors.description && <p id="topic-description-error" className="mt-1 text-sm text-red-700">{errors.description}</p>}</div>
        <div><label htmlFor="topic-parent" className="text-sm font-semibold">Parent topic</label><select id="topic-parent" className={inputClass} value={form.parentTopicId} onChange={(event) => setForm({ ...form, parentTopicId: event.target.value })} aria-invalid={Boolean(errors.parentTopicId)} aria-describedby={errors.parentTopicId ? 'topic-parent-error' : undefined}><option value="">No parent (root topic)</option>{form.parentTopicId && (!topics.some((item) => item._id === form.parentTopicId) || excluded.has(form.parentTopicId)) && <option value={form.parentTopicId}>Unavailable parent — choose another</option>}{topics.filter((item) => !excluded.has(item._id)).map((item) => <option key={item._id} value={item._id}>{paths.get(item._id)}</option>)}</select>{errors.parentTopicId && <p id="topic-parent-error" className="mt-1 text-sm text-red-700">{errors.parentTopicId}</p>}</div>
      </div>}
      {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
      {conflicted && latest && <section className="mt-4 rounded-xl border border-edge p-4"><h3 className="font-semibold">Latest saved topic</h3><p className="break-words">{latest.name}</p><p className="whitespace-pre-wrap break-words">{latest.description || 'No description'}</p><p className="break-words">Parent: {paths.get(latest.parentTopicId) ?? (latest.parentTopicId ? 'Unavailable' : 'Root')}</p><button type="button" className={`${secondaryClass} mt-3`} onClick={() => { setVersion(latest.__v); setLatest(null); setConflicted(false); setError('Review your draft before saving.'); onRefresh() }}>I reviewed the latest information</button></section>}
      {conflicted && !latest && <button type="button" className={`${secondaryClass} mt-3`} disabled={saving} onClick={reloadLatest}>Reload latest topic</button>}
      {uncertain && <section className="mt-4 rounded-xl border border-edge p-4"><h3 className="font-semibold">Check the latest topics</h3>{checked === null ? <button type="button" className={`${secondaryClass} mt-3`} disabled={saving} onClick={retryCheck}>Check again</button> : <><p className="mt-2 text-sm">{action === 'create' ? 'Review matching names and the topic list. The original request could still finish later.' : checked ? 'The topic is still available. The original request could still finish later.' : 'The topic is no longer available. Close this dialog to refresh the list.'}</p>{Array.isArray(checked) && <ul>{checked.map((item) => <li key={item._id}>{item.name} — {paths.get(item.parentTopicId) ?? (item.parentTopicId ? 'Parent unavailable' : 'Root')}</li>)}</ul>}{checked !== false && <button type="button" className={`${secondaryClass} mt-3`} onClick={() => { setUncertain(false); setError('Review the latest information before trying again.'); onRefresh() }}>I reviewed the latest topics</button>}</>}</section>}
      {stale && <><p className="mt-2 text-sm text-muted">The hierarchy may have changed. <button type="button" disabled={refreshing} className="font-semibold text-accent underline disabled:opacity-50" onClick={onRefresh}>{refreshing ? 'Refreshing…' : 'Refresh topics'}</button></p>{refreshError && <p role="alert" className="mt-2 text-sm text-red-700">{refreshError}</p>}</>}
      {Object.keys(errors).length > 0 && <p role="alert" className="mt-4 text-sm text-red-700">Please check the highlighted fields.</p>}
      <div className="mt-6 flex flex-wrap justify-end gap-3"><button type="button" disabled={saving} className={secondaryClass} onClick={() => { if (uncertain) onRefresh(); close() }}>Cancel</button><button type="submit" disabled={saving || conflicted || uncertain} className={buttonClass}>{saving ? 'Saving…' : action === 'delete' ? 'Delete topic' : action === 'edit' ? 'Save changes' : 'Create topic'}</button></div>
    </form>}
    {(loading || loadError) && <button type="button" className={`${secondaryClass} mt-5`} onClick={close}>Cancel</button>}
  </dialog>
}
