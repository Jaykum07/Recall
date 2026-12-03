import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AppLayout } from './components/layout/AppLayout'
import { ModulePage, NotFoundPage } from './app/ModulePage'
import { modules } from './app/modules'
import { LoginPage } from './auth/LoginPage'
import { ProtectedRoute } from './auth/ProtectedRoute'
import { RegisterPage } from './auth/RegisterPage'
import { ProblemsPage } from './problems/ProblemsPage'
import { ProblemDetail } from './problems/ProblemDetail'
import { ProblemForm } from './problems/ProblemForm'
import { TopicsPage } from './topics/TopicsPage'
import { RevisionsPage } from './revisions/RevisionsPage'
import { DashboardPage } from './dashboard/DashboardPage'
import { ProgressPage } from './progress/ProgressPage'
import { LandingPage } from './landing/LandingPage'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/" element={<LandingPage />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route path="/problems" element={<ProblemsPage />} />
            <Route path="/problems/new" element={<ProblemForm />} />
            <Route path="/problems/:id" element={<ProblemDetail />} />
            <Route path="/problems/:id/edit" element={<ProblemForm />} />
            <Route path="/topics" element={<TopicsPage />} />
            <Route path="/revisions" element={<RevisionsPage />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/progress" element={<ProgressPage />} />
            {modules.filter((module) => !['/problems', '/topics', '/revisions', '/dashboard', '/progress'].includes(module.path)).map((module) => (
              <Route key={module.path} path={module.path} element={<ModulePage module={module} />} />
            ))}
          </Route>
        </Route>
        <Route path="*" element={
          <main aria-labelledby="page-title" className="mx-auto w-full max-w-5xl px-5 py-8 sm:px-8 sm:py-11 lg:px-12 lg:py-14">
            <NotFoundPage />
          </main>
        } />
      </Routes>
    </BrowserRouter>
  )
}
