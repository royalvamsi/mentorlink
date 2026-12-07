import { Outlet } from 'react-router-dom'
import { Navbar } from '../components/Navbar'
import { ConnectionStatusBanner } from '../components/ConnectionStatusBanner'
import { ErrorBoundary } from '../components/ui/ErrorBoundary'

/**
 * AppLayout
 *
 * Persistent application layout providing global Navbar, real-time connection
 * banner, error boundary isolation, and page outlet.
 */
export default function AppLayout() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col text-slate-800">
      <Navbar />
      <ConnectionStatusBanner />
      <main className="flex-1">
        <ErrorBoundary>
          <Outlet />
        </ErrorBoundary>
      </main>
    </div>
  )
}
