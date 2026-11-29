import { useEffect, useRef } from 'react'
import { ChevronRight, Menu, X } from 'lucide-react'
import { Brand, SidebarNavigation } from './SidebarNavigation'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../auth/auth-context'

export function AppHeader({ currentLabel, currentPath, pathname }) {
  const navigation = useRef(null)
  const navigate = useNavigate()
  const { signOut } = useAuth()

  useEffect(() => {
    navigation.current.close()
  }, [pathname])

  useEffect(() => {
    const tablet = window.matchMedia('(min-width: 48rem)')
    const dialog = navigation.current

    function closeAtTabletWidth(event) {
      if (event.matches) dialog.close()
    }

    tablet.addEventListener('change', closeAtTabletWidth)
    return () => tablet.removeEventListener('change', closeAtTabletWidth)
  }, [])

  return (
    <header className="border-b border-edge bg-white">
      <div className="mx-auto flex min-h-17 max-w-5xl items-center justify-between gap-3 px-5 sm:px-8 lg:px-12">
        <div className="md:hidden">
          <Brand />
        </div>
        <div className="hidden items-center gap-2.5 text-sm md:flex">
          <span className="text-muted">Workspace</span>
          <ChevronRight size={15} className="text-muted" aria-hidden="true" />
          <span className="font-semibold">{currentLabel}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              signOut()
              navigate('/login', { replace: true })
            }}
            className="min-h-11 rounded-xl px-3 text-sm font-semibold text-accent hover:bg-accent-soft"
          >
            Log out
          </button>
          <button
            type="button"
            className="icon-button md:hidden"
            aria-label="Open navigation"
            aria-haspopup="dialog"
            aria-controls="mobile-navigation"
            onClick={() => navigation.current.showModal()}
          >
            <Menu size={22} aria-hidden="true" />
          </button>
        </div>
      </div>

      <dialog
        id="mobile-navigation"
        ref={navigation}
        aria-label="Navigation menu"
        className="mobile-navigation"
        onClick={(event) => {
          if (event.target === event.currentTarget) navigation.current.close()
        }}
      >
        <div className="min-h-full px-4 py-4">
          <div className="mb-5 flex items-center justify-between gap-3 border-b border-white/10 pb-4 pl-2">
            <Brand />
            <form method="dialog">
              <button type="submit" className="icon-button icon-button-dark" aria-label="Close navigation" autoFocus>
                <X size={22} aria-hidden="true" />
              </button>
            </form>
          </div>
          <SidebarNavigation
            currentPath={currentPath}
            onNavigate={(event) => {
              if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                navigation.current.close()
              }
            }}
          />
        </div>
      </dialog>
    </header>
  )
}
