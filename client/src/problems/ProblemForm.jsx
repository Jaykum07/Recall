import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { createProblem, getProblem, listProblems, updateProblem } from './problems-api'
import { buttonClass, secondaryClass, inputClass, useProblemAuth, useTopics, TopicSelector } from './shared'

const initial = { problemName: '', problemUrl: '', description: '', platform: '', difficulty: '', tags: '', topicIds: [], firstSolvedAt: '', lastSolvedAt: '', confidence: 3, whatILearned: '', whatIStruggledWith: '', mistake: '' }
const learningFields = [['whatILearned', 'What I learned'], ['whatIStruggledWith', 'What I struggled with'], ['mistake', 'Mistakes']]

function validUrl(value) {
  // Match the server's rejection of control characters and malformed escapes.
  // eslint-disable-next-line no-control-regex
  if (value.length > 2048 || !/^https?:\/\/[^/?#\\\s]/i.test(value) || /[\s\\\x00-\x1f\x7f]|%(?![a-f0-9]{2})/iu.test(value)) return false
  try {
    const { hostname } = new URL(value)
    if (hostname.startsWith('[')) return true
    const host = hostname.replace(/\.$/, '')
    return host.length <= 253 && host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  } catch { return false }
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function ProblemForm() {
  const { id } = useParams()
  const editing = Boolean(id)
  const navigate = useNavigate()
  const { accessToken, handleError } = useProblemAuth()
  const topics = useTopics(accessToken, handleError)
  const [form, setForm] = useState(initial)
  const [problem, setProblem] = useState(null)
  const [latest, setLatest] = useState(null)
  const [conflicted, setConflicted] = useState(false)
  const [creationUncertain, setCreationUncertain] = useState(false)
  const [matches, setMatches] = useState(null)
  const [loading, setLoading] = useState(editing)
  const [loadError, setLoadError] = useState('')
  const [notFound, setNotFound] = useState(false)
  const [retry, setRetry] = useState(0)
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const request = useRef(null)
  useEffect(() => {
    if (!editing) return
    const controller = new AbortController()
    getProblem(id, accessToken, controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return
      setProblem(data)
      setForm({ ...initial, ...data.problemInfo, ...data.userLearningInfo, tags: (data.problemInfo.tags ?? []).join(', ') })
      setLoading(false)
      setLoadError('')
    }).catch((error) => {
      if (!controller.signal.aborted) { setNotFound(error.status === 404 || error.status === 400); setLoadError(handleError(error)); setLoading(false) }
    })
    return () => controller.abort()
  }, [id, editing, accessToken, handleError, retry])
  useEffect(() => () => request.current?.abort(), [])
  function change(key, value) { setForm((current) => ({ ...current, [key]: value })); setErrors((current) => ({ ...current, [key]: '' })) }
  async function reloadLatest() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setSaving(true)
    try {
      const response = await getProblem(id, accessToken, controller.signal)
      if (!controller.signal.aborted) setLatest(response.data)
    } catch (error) {
      if (!controller.signal.aborted) setFormError(`Could not load the latest problem. ${handleError(error)}`)
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setSaving(false)
    }
  }
  async function checkCreation(signal) {
    const response = await listProblems({ search: form.problemName.trim(), limit: 100 }, accessToken, signal)
    if (!signal.aborted) setMatches(response.data.problems.filter((item) => item.problemInfo.problemName.toLowerCase() === form.problemName.trim().toLowerCase()))
  }
  async function retryCreationCheck() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setSaving(true)
    try { await checkCreation(controller.signal) }
    catch (error) { if (!controller.signal.aborted) setFormError(`Could not check the problem list. ${handleError(error)}`) }
    finally { if (request.current === controller) request.current = null; if (!controller.signal.aborted) setSaving(false) }
  }
  async function submit(event) {
    event.preventDefault()
    if (request.current || topics.loading || topics.error || conflicted || creationUncertain) return
    const next = {}
    const tags = form.tags.trim() ? form.tags.split(',').map((tag) => tag.trim()) : []
    if (!editing) {
      if (form.problemName.trim().length < 3 || form.problemName.trim().length > 100) next.problemName = 'Enter 3–100 characters.'
      if (!validUrl(form.problemUrl.trim())) next.problemUrl = 'Enter a valid HTTP or HTTPS URL of at most 2,048 characters.'
      if (!['leetcode', 'gfg', 'codechef', 'codeforces', 'other'].includes(form.platform)) next.platform = 'Choose a platform.'
      if (!['easy', 'medium', 'hard'].includes(form.difficulty)) next.difficulty = 'Choose a difficulty.'
      if (tags.length > 20 || tags.some((tag) => !tag || tag.length > 50)) next.tags = 'Enter up to 20 nonempty tags of at most 50 characters each.'
      if (!validDate(form.firstSolvedAt)) next.firstSolvedAt = 'Enter a valid date.'
      if (!validDate(form.lastSolvedAt)) next.lastSolvedAt = 'Enter a valid date.'
      else if (validDate(form.firstSolvedAt) && form.lastSolvedAt < form.firstSolvedAt) next.lastSolvedAt = 'Last solved cannot be before first solved.'
    }
    if (form.topicIds.some((topic) => !/^[a-f\d]{24}$/i.test(topic)) || new Set(form.topicIds.map((topic) => topic.toLowerCase())).size !== form.topicIds.length) next.topicIds = 'Select distinct valid topics.'
    if (editing && (String(form.confidence).trim() === '' || !Number.isFinite(Number(form.confidence)) || Number(form.confidence) < 0 || Number(form.confidence) > 5)) next.confidence = 'Enter a confidence from 0 to 5.'
    for (const [key] of learningFields) if (form[key].length > 1000) next[key] = 'Use at most 1,000 characters.'
    setErrors(next)
    setFormError('')
    if (Object.keys(next).length) return
    const learning = Object.fromEntries(learningFields.map(([key]) => [key, form[key]]))
    const body = editing ? { expectedVersion: problem.__v, problemInfo: { topicIds: form.topicIds }, userLearningInfo: { ...learning, confidence: Number(form.confidence) } } : {
      problemInfo: { problemName: form.problemName.trim(), problemUrl: form.problemUrl.trim(), description: form.description, platform: form.platform, difficulty: form.difficulty, tags: [...new Set(tags)], topicIds: form.topicIds },
      userLearningInfo: { firstSolvedAt: form.firstSolvedAt, lastSolvedAt: form.lastSolvedAt, ...learning },
    }
    const controller = new AbortController()
    request.current = controller
    setSaving(true)
    try {
      const response = editing ? await updateProblem(id, body, accessToken, controller.signal) : await createProblem(body, accessToken, controller.signal)
      if (!controller.signal.aborted) navigate(`/problems/${response.data._id}`, { replace: true, state: { message: editing ? 'Problem updated.' : 'Problem created.' } })
    } catch (error) {
      if (!controller.signal.aborted) {
        if (editing && (error.status === 409 || error.isTimeout || error.status === null)) {
          setConflicted(true)
          setFormError(error.status === 409 ? 'This problem changed in another session. Review the latest information before saving your draft.' : 'The server outcome is unknown. Review the latest problem before saving your draft again.')
          try {
            const response = await getProblem(id, accessToken, controller.signal)
            if (!controller.signal.aborted) setLatest(response.data)
          } catch (refreshError) {
            if (!controller.signal.aborted) setFormError(`Could not load the latest problem. ${handleError(refreshError)}`)
          }
          return
        }
        if (!editing && (error.isTimeout || error.status === null)) {
          setCreationUncertain(true)
          setMatches(null)
          setFormError('The server outcome is unknown. Check for an existing problem before deciding whether to submit again.')
          try { await checkCreation(controller.signal) }
          catch (refreshError) { if (!controller.signal.aborted) setFormError(`The outcome is unknown and the problem list could not be checked. ${handleError(refreshError)}`) }
          return
        }
        const fieldErrors = {}
        if (Array.isArray(error.errors)) for (const detail of error.errors) {
          const key = detail.field?.split('.')[1]
          if (key && Object.hasOwn(initial, key)) fieldErrors[key] = detail.message
        }
        setErrors(fieldErrors)
        setFormError(Object.keys(fieldErrors).length ? 'Please check the highlighted fields.' : handleError(error))
      }
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setSaving(false)
    }
  }
  function field(key, label, options = {}) {
    const { type = 'text', maxLength, hint, multiline = false } = options
    const props = { id: key, value: form[key], onChange: (event) => change(key, event.target.value), className: inputClass, 'aria-invalid': Boolean(errors[key]), 'aria-describedby': errors[key] ? `${key}-error` : hint ? `${key}-hint` : undefined, maxLength }
    return <div><label htmlFor={key} className="block text-sm font-semibold">{label}</label>{multiline ? <textarea {...props} rows={4} className={`${inputClass} py-3`} /> : <input {...props} type={type} />}{hint && <p id={`${key}-hint`} className="mt-1 text-xs text-muted">{hint}</p>}{errors[key] && <p id={`${key}-error`} className="mt-1 text-sm text-red-700">{errors[key]}</p>}</div>
  }
  return <><Link to={editing ? `/problems/${id}` : '/problems'} className="text-sm font-semibold text-accent hover:underline">← {editing ? 'Back to problem' : 'Back to problems'}</Link><h1 id="page-title" className="page-title mt-5">{editing ? 'Edit learning details' : 'Add a problem'}</h1><p className="mt-2 text-muted">{editing ? 'Update your learning notes, confidence, and topics.' : 'Save a problem and the lessons you want to remember.'}</p>
    {loading ? <p role="status" className="mt-6 text-muted">Loading problem…</p> : loadError ? <div role="alert" className="mt-6"><p>{notFound ? 'This problem is unavailable or no longer exists.' : loadError}</p>{!notFound && <button className={`${secondaryClass} mt-4`} onClick={() => { setLoading(true); setRetry((n) => n + 1) }}>Try again</button>}</div> : <form onSubmit={submit} noValidate className="mt-7 space-y-5">
      {editing ? <section className="rounded-2xl border border-edge bg-white p-5 sm:p-6"><h2 className="font-semibold">Problem</h2><p className="mt-2 break-words text-muted">{problem?.problemInfo.problemName}</p><p className="mt-1 text-sm text-muted">Problem metadata and solved dates cannot be edited.</p></section> : <section className="space-y-4 rounded-2xl border border-edge bg-white p-5 sm:p-6"><h2 className="text-lg font-semibold">Problem details</h2>{field('problemName', 'Problem name', { maxLength: 100 })}{field('problemUrl', 'Problem URL', { type: 'url', maxLength: 2048 })}<div className="grid gap-4 sm:grid-cols-2">{[['platform', 'Platform', ['leetcode', 'gfg', 'codechef', 'codeforces', 'other']], ['difficulty', 'Difficulty', ['easy', 'medium', 'hard']]].map(([key, label, options]) => <div key={key}><label htmlFor={key} className="text-sm font-semibold">{label}</label><select id={key} className={inputClass} value={form[key]} onChange={(e) => change(key, e.target.value)} aria-invalid={Boolean(errors[key])} aria-describedby={errors[key] ? `${key}-error` : undefined}><option value="">Choose {label.toLowerCase()}</option>{options.map((option) => <option key={option} value={option}>{option}</option>)}</select>{errors[key] && <p id={`${key}-error`} className="mt-1 text-sm text-red-700">{errors[key]}</p>}</div>)}</div>{field('description', 'Description', { multiline: true })}{field('tags', 'Tags', { hint: 'Separate tags with commas. Tags are case-sensitive.' })}<div className="grid gap-4 sm:grid-cols-2">{field('firstSolvedAt', 'First solved', { type: 'date', hint: 'Calendar dates are stored at midnight UTC.' })}{field('lastSolvedAt', 'Last solved', { type: 'date' })}</div></section>}
      <section className="space-y-4 rounded-2xl border border-edge bg-white p-5 sm:p-6"><h2 className="text-lg font-semibold">Learning details</h2>{editing && field('confidence', 'Confidence (0–5)', { type: 'number', hint: 'Use a number between 0 and 5.' })}{learningFields.map(([key, label]) => <div key={key}>{field(key, label, { multiline: true, maxLength: 1000 })}</div>)}</section>
      <section className="rounded-2xl border border-edge bg-white p-5 sm:p-6">{topics.loading ? <p role="status" className="text-muted">Loading topics…</p> : topics.error ? <p role="alert" className="text-red-700">Topics could not be loaded. <button type="button" className="underline" onClick={topics.retryTopics}>Try again</button></p> : <TopicSelector topics={topics.topics} value={form.topicIds} onChange={(value) => change('topicIds', value)} disabled={saving} />}{errors.topicIds && <p role="alert" className="mt-2 text-sm text-red-700">{errors.topicIds}</p>}</section>
      {conflicted && latest && <section className="rounded-2xl border border-edge bg-white p-5"><h2 className="font-semibold">Latest saved learning details</h2><p>Confidence: {latest.userLearningInfo.confidence}</p>{learningFields.map(([key, label]) => <p key={key} className="whitespace-pre-wrap break-words"><strong>{label}:</strong> {latest.userLearningInfo[key] || '—'}</p>)}<p className="break-words">Topics: {(latest.problemInfo.topicIds ?? []).map((topicId) => topics.topics.find((topic) => topic._id === topicId)?.name ?? `Unavailable (${topicId})`).join(', ') || 'None'}</p><button type="button" className={`${secondaryClass} mt-3`} onClick={() => { setProblem(latest); setLatest(null); setConflicted(false); setFormError('Review your draft before saving.') }}>I reviewed the latest information</button></section>}
      {conflicted && !latest && <button type="button" className={secondaryClass} disabled={saving} onClick={reloadLatest}>Reload latest problem</button>}
      {creationUncertain && <section className="rounded-2xl border border-edge bg-white p-5"><h2 className="font-semibold">Check existing problems</h2>{matches ? <><p className="mt-2 text-sm">Review matching names. The request could still finish later, and search results are limited to 100 records.</p><ul>{matches.map((item) => <li key={item._id}><Link className="text-accent underline" to={`/problems/${item._id}`}>{item.problemInfo.problemName}</Link></li>)}</ul><Link className="text-accent underline" to="/problems">Review the full problem list</Link><button type="button" className={`${secondaryClass} mt-3`} onClick={() => { setCreationUncertain(false); setFormError('Review your draft before submitting again.') }}>I reviewed the list</button></> : <button type="button" className={`${secondaryClass} mt-3`} disabled={saving} onClick={retryCreationCheck}>Check problem list</button>}</section>}
      <div role="alert" className="text-sm text-red-700">{formError || (Object.values(errors).some(Boolean) ? 'Please check the highlighted fields.' : '')}</div><div className="flex flex-wrap gap-3"><button className={buttonClass} disabled={saving || conflicted || creationUncertain || topics.loading || Boolean(topics.error)}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Create problem'}</button><Link className={secondaryClass} to={editing ? `/problems/${id}` : '/problems'}>Cancel</Link></div>
    </form>}
  </>
}
