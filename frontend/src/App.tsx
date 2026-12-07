import { BrowserRouter, Route, Routes, Navigate } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import LandingPage from './pages/LandingPage'
import LoginPage from './pages/LoginPage'
import RegisterPage from './pages/RegisterPage'
import ForgotPasswordPage from './pages/ForgotPasswordPage'
import ResetPasswordPage from './pages/ResetPasswordPage'
import DashboardPage from './pages/DashboardPage'
import ProfilePage from './pages/ProfilePage'
import EditProfilePage from './pages/EditProfilePage'
import MentorDiscoveryPage from './pages/MentorDiscoveryPage'
import MentorProfilePage from './pages/MentorProfilePage'
import MentorshipDashboardPage from './pages/MentorshipDashboardPage'
import SendRequestPage from './pages/SendRequestPage'
import ChatPage from './pages/ChatPage'
import SchedulingPage from './pages/SchedulingPage'
import BookSessionPage from './pages/BookSessionPage'
import FeedbackPage from './pages/FeedbackPage'
import FilesPage from './pages/FilesPage'
import ForumPage from './pages/ForumPage'
import PostPage from './pages/PostPage'
import GoalsPage from './pages/GoalsPage'
import NotificationsPage from './pages/NotificationsPage'
import AdminPage from './pages/AdminPage'
import SearchPage from './pages/SearchPage'
import { ProtectedRoute } from './components/ProtectedRoute'
import AppLayout from './layouts/AppLayout'

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth()
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }
  return isAuthenticated ? <Navigate to="/dashboard" replace /> : <>{children}</>
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Public Landing Page */}
        <Route path="/" element={<LandingPage />} />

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
          <Route path="/mentorships" element={<MentorshipDashboardPage />} />
          {/* Only mentees/mentors (not ADMIN) can initiate a mentorship request */}
          <Route path="/mentorships/request/:mentorId" element={<ProtectedRoute roles={['JUNIOR', 'SENIOR', 'ALUMNI']}><SendRequestPage /></ProtectedRoute>} />
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/scheduling" element={<SchedulingPage />} />
          {/* Only non-admin users can book a session */}
          <Route path="/book/:mentorId" element={<ProtectedRoute roles={['JUNIOR', 'SENIOR', 'ALUMNI']}><BookSessionPage /></ProtectedRoute>} />
          <Route path="/feedback" element={<FeedbackPage />} />
          <Route path="/files" element={<FilesPage />} />
          <Route path="/forum" element={<ForumPage />} />
          <Route path="/forum/:id" element={<PostPage />} />
          <Route path="/goals" element={<GoalsPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/admin" element={<ProtectedRoute roles={['ADMIN']}><AdminPage /></ProtectedRoute>} />
          <Route path="/search" element={<SearchPage />} />
        </Route>

        {/* Default fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

