import { Suspense, lazy } from 'react'
import { BrowserRouter, Route, Routes, Navigate } from 'react-router-dom'
import { useAuth } from './hooks/useAuth'
import { ProtectedRoute } from './components/ProtectedRoute'
import { ErrorBoundary } from './components/ui/ErrorBoundary'
import { PageSpinner } from './components/ui/StatusStates'
import AppLayout from './layouts/AppLayout'
import type { UserRole } from './types/auth'

const LandingPage = lazy(() => import('./pages/LandingPage'))
const LegalPage = lazy(() => import('./pages/LegalPage'))
const LoginPage = lazy(() => import('./pages/LoginPage'))
const RegisterPage = lazy(() => import('./pages/RegisterPage'))
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'))
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'))
const DashboardPage = lazy(() => import('./pages/DashboardPage'))
const ProfilePage = lazy(() => import('./pages/ProfilePage'))
const EditProfilePage = lazy(() => import('./pages/EditProfilePage'))
const MentorDiscoveryPage = lazy(() => import('./pages/MentorDiscoveryPage'))
const MentorProfilePage = lazy(() => import('./pages/MentorProfilePage'))
const MentorshipDashboardPage = lazy(() => import('./pages/MentorshipDashboardPage'))
const SendRequestPage = lazy(() => import('./pages/SendRequestPage'))
const ChatPage = lazy(() => import('./pages/ChatPage'))
const SchedulingPage = lazy(() => import('./pages/SchedulingPage'))
const BookSessionPage = lazy(() => import('./pages/BookSessionPage'))
const FeedbackPage = lazy(() => import('./pages/FeedbackPage'))
const FilesPage = lazy(() => import('./pages/FilesPage'))
const ForumPage = lazy(() => import('./pages/ForumPage'))
const PostPage = lazy(() => import('./pages/PostPage'))
const GoalsPage = lazy(() => import('./pages/GoalsPage'))
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'))
const AdminPage = lazy(() => import('./pages/AdminPage'))
const SearchPage = lazy(() => import('./pages/SearchPage'))

const PARTICIPANT_ROLES: UserRole[] = ['JUNIOR', 'SENIOR', 'ALUMNI']

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth()
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50" role="status" aria-label="Loading">
        <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }
  return isAuthenticated ? <Navigate to="/dashboard" replace /> : <>{children}</>
}

export default function App() {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <Suspense fallback={<PageSpinner label="Loading view..." />}>
          <Routes>
            {/* Public Landing & Legal Pages */}
            <Route path="/" element={<LandingPage />} />
            <Route path="/legal" element={<LegalPage />} />

            {/* Public-only routes — redirect to dashboard if already logged in */}
            <Route path="/login" element={<PublicOnlyRoute><LoginPage /></PublicOnlyRoute>} />
            <Route path="/register" element={<PublicOnlyRoute><RegisterPage /></PublicOnlyRoute>} />
            <Route path="/forgot-password" element={<PublicOnlyRoute><ForgotPasswordPage /></PublicOnlyRoute>} />
            <Route path="/reset-password" element={<PublicOnlyRoute><ResetPasswordPage /></PublicOnlyRoute>} />

            {/* Protected routes wrapped in persistent AppLayout */}
            <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/profile/edit" element={<EditProfilePage />} />
              <Route path="/mentors" element={<MentorDiscoveryPage />} />
              <Route path="/mentors/:id" element={<MentorProfilePage />} />
              <Route
                path="/mentorships"
                element={
                  <ProtectedRoute roles={PARTICIPANT_ROLES}>
                    <MentorshipDashboardPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/mentorships/request/:mentorId"
                element={
                  <ProtectedRoute roles={PARTICIPANT_ROLES}>
                    <SendRequestPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/chat" element={<ChatPage />} />
              <Route
                path="/scheduling"
                element={
                  <ProtectedRoute roles={PARTICIPANT_ROLES}>
                    <SchedulingPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/book/:mentorId"
                element={
                  <ProtectedRoute roles={PARTICIPANT_ROLES}>
                    <BookSessionPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/feedback"
                element={
                  <ProtectedRoute roles={PARTICIPANT_ROLES}>
                    <FeedbackPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/files" element={<FilesPage />} />
              <Route path="/forum" element={<ForumPage />} />
              <Route path="/forum/:id" element={<PostPage />} />
              <Route
                path="/goals"
                element={
                  <ProtectedRoute roles={PARTICIPANT_ROLES}>
                    <GoalsPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/notifications" element={<NotificationsPage />} />
              <Route
                path="/admin"
                element={
                  <ProtectedRoute roles={['ADMIN']}>
                    <AdminPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/search" element={<SearchPage />} />
            </Route>

            {/* Default fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </BrowserRouter>
  )
}
