import { ArrowLeft } from 'lucide-react'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'

export function ModulePage({ module }) {
  const { label, description, icon: Icon } = module

  return (
    <>
      <h1 id="page-title" className="page-title">{label}</h1>
      <p className="mt-2 text-muted">{description}</p>

      <div className="placeholder mt-8 rounded-3xl border border-edge bg-white px-5 py-14 text-center sm:py-20">
        <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl border border-accent/20 bg-accent-soft text-accent">
          <Icon size={25} strokeWidth={1.75} aria-hidden="true" />
        </div>
        <h2 className="text-lg font-semibold tracking-tight">{label} is coming soon</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">This module is still in development.</p>
      </div>
    </>
  )
}

export function NotFoundPage() {
  useEffect(() => {
    document.title = 'Page not found | Recall'
  }, [])

  return (
    <>
      <h1 id="page-title" className="page-title">Page not found</h1>
      <p className="mt-2 text-muted">Check the address or return to the dashboard.</p>
      <Link to="/dashboard" className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-md font-semibold text-accent hover:underline">
        <ArrowLeft size={18} aria-hidden="true" />
        Back to dashboard
      </Link>
    </>
  )
}
