import { Outlet } from 'react-router-dom'
import { Navbar } from '../components/Navbar'
import { ConnectionStatusBanner } from '../components/ConnectionStatusBanner'

/**
 * AppLayout
 *
 * Persistent application layout providing global Navbar, real-time connection
 * banner, and page outlet. Keeps navigation bar mounted across client-side transitions.
 */
export default function AppLayout() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col text-slate-800">
      <Navbar />
      <ConnectionStatusBanner />
      <main className="flex-1">
        <Outlet />
      </main>
    </div>
  )
}
