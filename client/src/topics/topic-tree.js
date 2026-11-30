// Traverse iteratively so malformed or very deep hierarchies remain visible.
export function topicHierarchy(topics) {
  const byId = new Map(topics.map((topic) => [topic._id, topic]))
  const paths = new Map()
  const cyclic = new Set()

  for (const topic of topics) {
    const chain = []
    const seen = new Map()
    let current = topic
    let prefix = ''
    while (current) {
      if (seen.has(current._id)) {
        chain.slice(seen.get(current._id)).forEach((item) => cyclic.add(item._id))
        prefix = '[Hierarchy cycle]'
        break
      }
      seen.set(current._id, chain.length)
      chain.push(current)
      if (!current.parentTopicId) break
      const parent = byId.get(current.parentTopicId)
      if (!parent) { prefix = '[Unavailable parent]'; break }
      current = parent
    }
    paths.set(topic._id, [prefix, ...chain.reverse().map((item) => item.name)].filter(Boolean).join(' / '))
  }

  const children = new Map()
  const roots = []
  for (const topic of topics) {
    const parent = topic.parentTopicId
    if (!parent || !byId.has(parent) || cyclic.has(topic._id)) roots.push(topic)
    else {
      if (!children.has(parent)) children.set(parent, [])
      children.get(parent).push(topic)
    }
  }
  return { byId, paths, roots, children }
}

export function descendantIds(id, topics) {
  const children = new Map()
  for (const topic of topics) {
    if (!children.has(topic.parentTopicId)) children.set(topic.parentTopicId, [])
    children.get(topic.parentTopicId).push(topic._id)
  }
  const excluded = new Set([id])
  const pending = [id]
  while (pending.length) {
    for (const child of children.get(pending.pop()) ?? []) {
      if (!excluded.has(child)) { excluded.add(child); pending.push(child) }
    }
  }
  return excluded
}
