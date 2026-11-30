import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Plus } from 'lucide-react'
import { buttonClass, secondaryClass, useProblemAuth } from '../problems/shared'
import { listTopics } from './topics-api'
import { topicHierarchy } from './topic-tree'
import { TopicDialog } from './TopicDialog'

export function TopicsPage() {
  const { accessToken, handleError } = useProblemAuth()
  const [topics, setTopics] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [collapsed, setCollapsed] = useState(() => new Set())
  const [dialog, setDialog] = useState(null)
  const listRequest = useRef(null)
  const opener = useRef(null)
  const heading = useRef(null)
  const hierarchy = useMemo(() => topicHierarchy(topics), [topics])

  const refresh = useCallback(async () => {
    listRequest.current?.abort()
    const controller = new AbortController()
    listRequest.current = controller
    setLoading(true)
    setError('')
    try {
      const response = await listTopics(accessToken, controller.signal)
      if (!controller.signal.aborted) setTopics(response.data)
    } catch (err) {
      if (!controller.signal.aborted) setError(handleError(err))
    } finally {
      if (listRequest.current === controller) listRequest.current = null
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [accessToken, handleError])

  useEffect(() => {
    const controller = new AbortController()
    listRequest.current = controller
    listTopics(accessToken, controller.signal).then((response) => {
      if (!controller.signal.aborted) { setTopics(response.data); setLoading(false) }
    }).catch((err) => {
      if (!controller.signal.aborted) { setError(handleError(err)); setLoading(false) }
    })
    return () => controller.abort()
  }, [accessToken, handleError])

  useEffect(() => () => listRequest.current?.abort(), [])

  function openDialog(event, action, topic = null) {
    opener.current = event.currentTarget
    setMessage('')
    setDialog({ action, topic })
  }

  function closeDialog() {
    setDialog(null)
    requestAnimationFrame(() => {
      if (opener.current?.isConnected) opener.current.focus()
      else heading.current?.focus()
    })
  }

  function saved(action) {
    closeDialog()
    setMessage(action === 'create' ? 'Topic created.' : action === 'edit' ? 'Topic updated.' : 'Topic deleted.')
    refresh()
  }

  function toggle(id) {
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const visible = []
  const pending = hierarchy.roots.slice().reverse().map((topic) => ({ topic, depth: 0 }))
  while (pending.length) {
    const item = pending.pop()
    visible.push(item)
    if (!collapsed.has(item.topic._id)) {
      const children = hierarchy.children.get(item.topic._id) ?? []
      for (let index = children.length - 1; index >= 0; index--) pending.push({ topic: children[index], depth: item.depth + 1 })
    }
  }

  return <>
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><h1 id="page-title" ref={heading} tabIndex={-1} className="page-title">Topics</h1><p className="mt-2 text-muted">Organize your practice into topics and subtopics.</p></div>
      <button type="button" className={buttonClass} onClick={(event) => openDialog(event, 'create')}><Plus size={18} aria-hidden="true" /> Add topic</button>
    </div>
    {message && <p role="status" className="mt-5 rounded-xl bg-accent-soft p-4 text-sm text-accent">{message}</p>}
    <div className="mt-8">
      {loading ? <p role="status" className="text-muted">Loading topics…</p> : error ? <div role="alert" className="rounded-2xl border border-edge bg-white p-5"><p>{error}</p><button type="button" className={`${secondaryClass} mt-4`} onClick={refresh}>Try again</button></div> : topics.length === 0 ? <section className="rounded-2xl border border-edge bg-white p-8 text-center"><h2 className="text-lg font-semibold">No topics yet</h2><p className="mt-2 text-sm text-muted">Create a topic to start organizing your practice.</p><button type="button" className={`${buttonClass} mt-5`} onClick={(event) => openDialog(event, 'create')}><Plus size={18} aria-hidden="true" /> Add topic</button></section> : <>
        <p className="mb-4 text-sm font-medium text-muted">{topics.length} {topics.length === 1 ? 'topic' : 'topics'}</p>
        <ul aria-label="Topic hierarchy" className="space-y-3">{visible.map(({ topic, depth }) => {
          const hasChildren = (hierarchy.children.get(topic._id) ?? []).length > 0
          const expanded = !collapsed.has(topic._id)
          const path = hierarchy.paths.get(topic._id)
          return <li key={topic._id} style={{ marginInlineStart: `${Math.min(depth, 4) * 1.25}rem` }} className="min-w-0 rounded-2xl border border-edge bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3"><div className="flex min-w-0 flex-1 items-start gap-2">
              {hasChildren ? <button type="button" aria-expanded={expanded} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${path}`} className="grid size-9 shrink-0 place-items-center rounded-lg hover:bg-canvas" onClick={() => toggle(topic._id)}>{expanded ? <ChevronDown size={18} aria-hidden="true" /> : <ChevronRight size={18} aria-hidden="true" />}</button> : <span aria-hidden="true" className="w-9 shrink-0" />}
              <div className="min-w-0"><h2 className="break-words font-semibold">{topic.name}</h2><p className="mt-1 break-words text-xs text-muted">{path}</p>{topic.description && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted">{topic.description}</p>}</div>
            </div><div className="flex flex-wrap gap-2"><button type="button" className={secondaryClass} aria-label={`Edit ${path}`} onClick={(event) => openDialog(event, 'edit', topic)}>Edit</button><button type="button" className={secondaryClass} aria-label={`Delete ${path}`} onClick={(event) => openDialog(event, 'delete', topic)}>Delete</button></div></div>
          </li>
        })}</ul>
      </>}
    </div>
    {dialog && <TopicDialog action={dialog.action} topic={dialog.topic} topics={topics} paths={hierarchy.paths} accessToken={accessToken} handleError={handleError} onClose={closeDialog} onSaved={saved} onRefresh={refresh} refreshing={loading} refreshError={error} />}
  </>
}
