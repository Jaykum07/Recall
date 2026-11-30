import { useEffect, useState } from 'react'

export function useRemote(load, handleError) {
  const [state, setState] = useState({ loading: true, error: '', data: null })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal).then((data) => {
      if (!controller.signal.aborted) setState({ loading: false, error: '', data })
    }).catch((error) => {
      if (!controller.signal.aborted) setState({ loading: false, error: handleError(error), data: null })
    })
    return () => controller.abort()
  }, [load, handleError, attempt])

  function retry() {
    setState({ loading: true, error: '', data: null })
    setAttempt((value) => value + 1)
  }
  return { ...state, retry }
}
