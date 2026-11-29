import { Layers } from 'lucide-react'
import { Link } from 'react-router-dom'
import { modules } from '../../app/modules'

export function Brand() {
  return (
    <div className="flex items-center gap-3 text-xl font-bold tracking-tight">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
        <Layers size={21} strokeWidth={2} aria-hidden="true" />
      </span>
      <span>Recall</span>
    </div>
  )
}

export function SidebarNavigation({ currentPath, onNavigate }) {
  return (
    <nav aria-label="Primary">
      <ul className="space-y-1.5">
        {modules.map(({ path, label, icon: Icon }) => (
          <li key={path}>
            <Link
              to={path}
              aria-current={path === currentPath ? 'page' : undefined}
              className="sidebar-link"
              onClick={onNavigate}
            >
              <Icon size={19} strokeWidth={1.75} aria-hidden="true" />
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
