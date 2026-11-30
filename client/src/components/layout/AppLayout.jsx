import { useEffect, useRef } from 'react'
import { matchPath, Outlet, useLocation } from 'react-router-dom'
import { modules } from '../../app/modules'
import { AppHeader } from './AppHeader'
import { Brand, SidebarNavigation } from './SidebarNavigation'

export function AppLayout() {
  const { pathname } = useLocation()
  const main = useRef(null)
  const previousPath = useRef(pathname)
  const currentModule = modules.find(({ path }) => matchPath(path === '/problems' ? '/problems/*' : path, pathname))
  const currentLabel = currentModule?.label ?? 'Page not found'
  const title = pathname === '/problems/new' ? 'Add a problem' : matchPath('/problems/:id/edit', pathname) ? 'Edit problem' : matchPath('/problems/:id', pathname) ? 'Problem details' : currentLabel

  useEffect(() => {
    document.title = `${title} | Recall`
    if (previousPath.current !== '/' && previousPath.current !== pathname) {
      main.current.focus()
    }
    previousPath.current = pathname
  }, [title, pathname])

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[13rem_minmax(0,1fr)] lg:grid-cols-[15.5rem_minmax(0,1fr)]">
      <a href="#main-content" className="skip-link">Skip to main content</a>

      <aside className="hidden h-dvh flex-col bg-sidebar px-4 pt-5 text-white md:sticky md:top-0 md:flex md:overflow-y-auto lg:px-5">
        <div className="px-2">
          <Brand />
        </div>
        <div className="mt-9 border-t border-white/10 pt-5">
          <SidebarNavigation currentPath={currentModule?.path} />
        </div>
      </aside>

      <div className="min-w-0">
        <AppHeader currentLabel={currentLabel} currentPath={currentModule?.path} pathname={pathname} />
        <main
          id="main-content"
          ref={main}
          tabIndex={-1}
          aria-labelledby="page-title"
          className="mx-auto w-full max-w-5xl px-5 py-8 outline-offset-[-3px] sm:px-8 sm:py-11 lg:px-12 lg:py-14"
        >
          <Outlet />
        </main>
      </div>
    </div>
  )
}
