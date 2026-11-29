import { BookOpen, ChartNoAxesColumnIncreasing, Layers, LayoutDashboard, RotateCcw } from 'lucide-react'

export const modules = [
  {
    path: '/dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    description: 'Your workspace for DSA practice and revision.',
  },
  {
    path: '/problems',
    label: 'Problems',
    icon: BookOpen,
    description: 'A place to organize the problems you practice.',
  },
  {
    path: '/topics',
    label: 'Topics',
    icon: Layers,
    description: 'A place to group your practice by topic.',
  },
  {
    path: '/revisions',
    label: 'Revisions',
    icon: RotateCcw,
    description: 'A place to revisit what you have learned.',
  },
  {
    path: '/progress',
    label: 'Progress',
    icon: ChartNoAxesColumnIncreasing,
    description: 'A place to see how your practice develops over time.',
  },
]
