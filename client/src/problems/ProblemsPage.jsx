import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Plus, Search } from 'lucide-react'
import { listProblems } from './problems-api'
import { buttonClass, secondaryClass, inputClass, useProblemAuth, useTopics, TopicNames, Difficulty, formatDate } from './shared'

const defaults = { search: '', difficulty: '', platform: '', tags: '', sortBy: '', order: 'asc', limit: 10, page: 1 }

export function ProblemsPage() {
  const { accessToken, handleError } = useProblemAuth()
  const topics = useTopics(accessToken, handleError)
  const location = useLocation()
  const [draft, setDraft] = useState(defaults)
  const [query, setQuery] = useState(defaults)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  const [filterError, setFilterError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    listProblems(query, accessToken, controller.signal).then((response) => {
      if (!controller.signal.aborted) { setResult(response.data); setError(''); setLoading(false) }
    }).catch((err) => {
      if (!controller.signal.aborted) { setError(handleError(err)); setLoading(false) }
    })
    return () => controller.abort()
  }, [query, accessToken, handleError, retry])

  function applyFilters(event) {
    event.preventDefault()
    const tags = draft.tags.trim() ? draft.tags.split(',').map((tag) => tag.trim()) : []
    if (tags.length > 20 || tags.some((tag) => !tag || tag.length > 50)) { setFilterError('Enter up to 20 nonempty tags of at most 50 characters each.'); return }
    setFilterError('')
    const next = { ...draft, order: draft.sortBy ? draft.order : 'asc', tags: [...new Set(tags)].join(','), search: draft.search.trim(), page: 1 }
    if (JSON.stringify(next) !== JSON.stringify(query)) { setLoading(true); setQuery(next) }
  }
  function changePage(page) { setLoading(true); setQuery((current) => ({ ...current, page })) }
  const filtered = Boolean(query.search || query.tags || query.difficulty || query.platform)
  return <>
    <div className="flex flex-wrap items-end justify-between gap-4"><div><h1 id="page-title" className="page-title">Problems</h1><p className="mt-2 text-muted">Keep track of the problems you practice and what you learn.</p></div><Link className={buttonClass} to="/problems/new"><Plus size={18} aria-hidden="true" /> Add problem</Link></div>
    {location.state?.message && <p role="status" className="mt-5 rounded-xl bg-accent-soft p-4 text-sm text-accent">{location.state.message}</p>}
    <form onSubmit={applyFilters} className="mt-8 rounded-2xl border border-edge bg-white p-5 sm:p-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm font-semibold sm:col-span-2">Search by name<input className={inputClass} type="search" maxLength={100} value={draft.search} onChange={(e) => setDraft({ ...draft, search: e.target.value })} placeholder="Search problems" /></label>
        <label className="text-sm font-semibold">Difficulty<select className={inputClass} value={draft.difficulty} onChange={(e) => setDraft({ ...draft, difficulty: e.target.value })}><option value="">All difficulties</option>{['easy', 'medium', 'hard'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
        <label className="text-sm font-semibold">Platform<select className={inputClass} value={draft.platform} onChange={(e) => setDraft({ ...draft, platform: e.target.value })}><option value="">All platforms</option>{['leetcode', 'gfg', 'codechef', 'codeforces', 'other'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
        <label className="text-sm font-semibold sm:col-span-2">Tags<input className={inputClass} value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} placeholder="arrays, dynamic programming" aria-describedby="filter-tags-hint" /><span id="filter-tags-hint" className="mt-1 block text-xs font-normal text-muted">Matches any tag. Tags are case-sensitive.</span></label>
        <label className="text-sm font-semibold">Sort by<select className={inputClass} value={draft.sortBy} onChange={(e) => setDraft({ ...draft, sortBy: e.target.value })}><option value="">Newest first</option><option value="difficulty">Difficulty</option><option value="confidence">Confidence</option><option value="firstSolvedAt">First solved</option><option value="lastSolvedAt">Last solved</option></select></label>
        <label className="text-sm font-semibold">Order<select className={inputClass} disabled={!draft.sortBy} value={draft.order} onChange={(e) => setDraft({ ...draft, order: e.target.value })}><option value="asc">Ascending</option><option value="desc">Descending</option></select></label>
      </div>
      {filterError && <p role="alert" className="mt-3 text-sm text-red-700">{filterError}</p>}
      <div className="mt-4 flex flex-wrap items-end gap-3"><button className={buttonClass} type="submit"><Search size={16} aria-hidden="true" /> Apply filters</button><label className="text-sm font-semibold">Per page<select className={`${inputClass} ml-2 w-auto`} value={draft.limit} onChange={(e) => setDraft({ ...draft, limit: Number(e.target.value) })}>{[10, 20, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}</select></label></div>
    </form>
    {topics.error && <p role="alert" className="mt-4 text-sm text-red-700">Topics could not be loaded. <button className="underline" onClick={topics.retryTopics}>Try again</button></p>}
    <div className="mt-7" aria-live="polite">{loading ? <p className="text-muted">Loading problems…</p> : error ? <div role="alert" className="rounded-xl border border-edge bg-white p-5"><p>{error}</p><button className={`${secondaryClass} mt-4`} onClick={() => { setLoading(true); setRetry((n) => n + 1) }}>Try again</button></div> : <>
      <p className="mb-4 text-sm font-medium text-muted">{result.pagination.totalProblems} {result.pagination.totalProblems === 1 ? 'problem' : 'problems'}</p>
      {result.problems.length === 0 ? <div className="rounded-2xl border border-edge bg-white p-8 text-center"><h2 className="font-semibold">{filtered ? 'No matching problems' : query.page > 1 ? 'No problems on this page' : 'Your problem list is empty'}</h2><p className="mt-2 text-sm text-muted">{filtered ? 'Try changing your search or filters.' : query.page > 1 ? 'Return to a previous page.' : 'Add a problem to start tracking your learning.'}</p></div> : <ul className="grid gap-4">{result.problems.map((problem) => <li key={problem._id} className="min-w-0 rounded-2xl border border-edge bg-white p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><Link to={`/problems/${problem._id}`} className="break-words text-lg font-semibold text-ink hover:text-accent hover:underline">{problem.problemInfo.problemName}</Link><p className="mt-1 text-sm capitalize text-muted">{problem.problemInfo.platform}</p></div><Difficulty value={problem.problemInfo.difficulty} /></div><dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4"><div><dt className="text-muted">First solved</dt><dd>{formatDate(problem.userLearningInfo.firstSolvedAt)}</dd></div><div><dt className="text-muted">Last solved</dt><dd>{formatDate(problem.userLearningInfo.lastSolvedAt)}</dd></div><div><dt className="text-muted">Confidence</dt><dd>{problem.userLearningInfo.confidence} / 5</dd></div><div className="min-w-0 break-words"><dt className="text-muted">Topics</dt><dd>{topics.loading ? 'Loading…' : <TopicNames ids={problem.problemInfo.topicIds} topics={topics.topics} />}</dd></div></dl>{problem.problemInfo.tags?.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{problem.problemInfo.tags.map((tag) => <span key={tag} className="max-w-full break-all rounded-full bg-canvas px-2.5 py-1 text-xs text-muted">{tag}</span>)}</div>}</li>)}</ul>}
      <nav aria-label="Problems pagination" className="mt-5 flex flex-wrap items-center justify-between gap-3"><button className={secondaryClass} disabled={!result.pagination.hasPreviousPage} onClick={() => changePage(query.page - 1)}>Previous</button><span className="text-sm text-muted">Page {result.pagination.page} of {result.pagination.totalPages || 1}</span><button className={secondaryClass} disabled={!result.pagination.hasNextPage || query.page * query.limit > 100000} onClick={() => changePage(query.page + 1)}>Next</button></nav>
    </>}</div>
  </>
}
