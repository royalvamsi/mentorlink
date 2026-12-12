import { useEffect, useState, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { RecommendedMentors } from '../components/RecommendedMentors'
import { ErrorAlert } from '../components/ui/StatusStates'
import { mentorshipService, type ActiveMentorship, type MentorshipRequest } from '../services/mentorshipService'
import { schedulingService, type AvailabilitySlot, type Booking } from '../services/schedulingService'
import { goalService, type Goal } from '../services/goalService'
import { feedbackService, type FeedbackStats } from '../services/feedbackService'
import { profileService, type UserProfile } from '../services/profileService'
import { adminService, type AdminStats, type Report } from '../services/adminService'
import {
  Search,
  Users,
  Target,
  MessagesSquare,
  Calendar,
  Sparkles,
  ArrowUpRight,
  ShieldCheck,
  ChevronRight,
  FileText,
  Clock,
  Star,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react'

const ROLE_CONFIG = {
  JUNIOR: {
    greeting: 'Welcome back',
    subtitle: 'Find verified seniors and alumni to guide your academic and career goals.',
    badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    cards: [
      { title: 'Find a Mentor', desc: 'Search senior students and alumni in your branch or target field.', to: '/mentors', icon: Search, color: 'bg-blue-50 text-blue-600' },
      { title: 'My Mentorships', desc: 'Manage your active 1-on-1 connections and pending requests.', to: '/mentorships', icon: Users, color: 'bg-teal-50 text-teal-600' },
      { title: 'My Goals & Milestones', desc: 'Track academic, internship, and project progress.', to: '/goals', icon: Target, color: 'bg-amber-50 text-amber-600' },
      { title: 'Sessions & Reviews', desc: 'Manage scheduled sessions and leave feedback after completing calls.', to: '/feedback', icon: Star, color: 'bg-purple-50 text-purple-600' },
    ],
  },
  SENIOR: {
    greeting: 'Welcome back, Senior Mentor',
    subtitle: 'Share your knowledge, review resumes, and guide the next generation of peers.',
    badgeColor: 'bg-teal-50 text-teal-700 border-teal-200',
    cards: [
      { title: 'Mentorship Requests', desc: 'Review and accept incoming guidance requests from juniors.', to: '/mentorships', icon: Users, color: 'bg-teal-50 text-teal-600' },
      { title: 'Set Availability', desc: 'Configure your open calendar slots for 1-on-1 sessions.', to: '/scheduling', icon: Calendar, color: 'bg-blue-50 text-blue-600' },
      { title: 'My Goals & Notes', desc: 'Track goals and collaborative milestones.', to: '/goals', icon: Target, color: 'bg-amber-50 text-amber-600' },
      { title: 'Campus Forum', desc: 'Answer student questions and share opportunities.', to: '/forum', icon: MessagesSquare, color: 'bg-purple-50 text-purple-600' },
    ],
  },
  ALUMNI: {
    greeting: 'Welcome back, Alumni Mentor',
    subtitle: 'Empower students with real-world industry insights, career prep, and structured reviews.',
    badgeColor: 'bg-amber-50 text-amber-800 border-amber-200',
    cards: [
      { title: 'Mentorship Requests', desc: 'Review incoming requests from ambitious students.', to: '/mentorships', icon: Users, color: 'bg-amber-50 text-amber-600' },
      { title: 'Calendar & Slots', desc: 'Manage your session slots around your professional schedule.', to: '/scheduling', icon: Calendar, color: 'bg-blue-50 text-blue-600' },
      { title: 'Share Resources', desc: 'Upload interview sheets, guides, and learning templates.', to: '/files', icon: FileText, color: 'bg-teal-50 text-teal-600' },
      { title: 'Alumni Network', desc: 'Engage with students and fellow alumni on campus.', to: '/forum', icon: MessagesSquare, color: 'bg-purple-50 text-purple-600' },
    ],
  },
  ADMIN: {
    greeting: 'Welcome back, Administrator',
    subtitle: 'Oversee campus mentorship, review safety reports, manage user roles, and monitor audit logs.',
    badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
    cards: [
      { title: 'User Roles & Access', desc: 'Audit registered students, assign roles, and suspend accounts.', to: '/admin', icon: Users, color: 'bg-rose-50 text-rose-600' },
      { title: 'Content Moderation', desc: 'Inspect reported users, forum posts, and comments.', to: '/admin', icon: ShieldCheck, color: 'bg-amber-50 text-amber-600' },
      { title: 'Campus Community', desc: 'Supervise discussion threads, pin announcements, and lock topics.', to: '/forum', icon: MessagesSquare, color: 'bg-purple-50 text-purple-600' },
      { title: 'Resource Repository', desc: 'Inspect shared documents and campus study materials.', to: '/files', icon: FileText, color: 'bg-blue-50 text-blue-600' },
    ],
  },
}

interface DashboardData {
  activeMentorships: ActiveMentorship[]
  sentRequests: MentorshipRequest[]
  incomingRequests: MentorshipRequest[]
  upcomingBookings: Booking[]
  completedAwaitingReview: Booking[]
  openSlots: AvailabilitySlot[]
  goals: Goal[]
  feedbackStats: FeedbackStats | null
  profile: UserProfile | null
  adminStats: AdminStats | null
  pendingReports: Report[]
}

const EMPTY_DATA: DashboardData = {
  activeMentorships: [],
  sentRequests: [],
  incomingRequests: [],
  upcomingBookings: [],
  completedAwaitingReview: [],
  openSlots: [],
  goals: [],
  feedbackStats: null,
  profile: null,
  adminStats: null,
  pendingReports: [],
}

export default function DashboardPage() {
  const { user } = useAuth()
  const [data, setData] = useState<DashboardData>(EMPTY_DATA)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadDashboard = useCallback(async () => {
    if (!user) return
    setLoading(true)
    setError('')
    try {
      const profilePromise = profileService.getMyProfile().catch(() => null)

      if (user.role === 'ADMIN') {
        const [profile, adminStats, pendingReportsData] = await Promise.all([
          profilePromise,
          adminService.getStats(),
          adminService.getReports('PENDING', 1),
        ])
        setData({
          ...EMPTY_DATA,
          profile,
          adminStats,
          pendingReports: pendingReportsData.reports,
        })
      } else if (user.role === 'SENIOR' || user.role === 'ALUMNI') {
        const [profile, activeMentorships, incomingRequests, bookings, slots, fb, goals] =
          await Promise.all([
            profilePromise,
            mentorshipService.getActive(),
            mentorshipService.getIncoming(),
            schedulingService.getBookings('mentor'),
            schedulingService.getMentorSlots(user.id),
            feedbackService.getUserFeedback(user.id),
            goalService.getGoals(),
          ])
        const now = Date.now()
        setData({
          ...EMPTY_DATA,
          profile,
          activeMentorships,
          incomingRequests: incomingRequests.filter((r) => r.status === 'PENDING'),
          upcomingBookings: bookings.filter(
            (b) => ['PENDING', 'CONFIRMED'].includes(b.status) && new Date(b.startTime).getTime() >= now
          ),
          openSlots: slots.filter((s) => !s.isBooked && new Date(s.endTime).getTime() > now),
          feedbackStats: fb.stats,
          goals,
        })
      } else {
        const [profile, activeMentorships, sentRequests, bookings, goals, givenFb] =
          await Promise.all([
            profilePromise,
            mentorshipService.getActive(),
            mentorshipService.getSent(),
            schedulingService.getBookings('mentee'),
            goalService.getGoals(),
            feedbackService.getSubmitted(),
          ])
        const now = Date.now()
        const reviewedIds = new Set(
          givenFb
            .map((f) => (typeof f.bookingId === 'string' ? f.bookingId : f.bookingId?._id))
            .filter((id): id is string => Boolean(id))
        )
        setData({
          ...EMPTY_DATA,
          profile,
          activeMentorships,
          sentRequests: sentRequests.filter((r) => r.status === 'PENDING'),
          upcomingBookings: bookings.filter(
            (b) => ['PENDING', 'CONFIRMED'].includes(b.status) && new Date(b.startTime).getTime() >= now
          ),
          completedAwaitingReview: bookings.filter(
            (b) => b.status === 'COMPLETED' && !reviewedIds.has(b._id)
          ),
          goals,
        })
      }
    } catch {
      setError('Unable to refresh live dashboard metrics. Please try again.')
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => {
    void loadDashboard()
  }, [loadDashboard])

  if (!user) return null

  const config = ROLE_CONFIG[user.role as keyof typeof ROLE_CONFIG] ?? ROLE_CONFIG.JUNIOR
  const isMentor = user.role === 'SENIOR' || user.role === 'ALUMNI'
  const isProfileIncomplete =
    data.profile &&
    (!data.profile.profile?.bio?.trim() || (data.profile.profile?.skills?.length ?? 0) === 0)
  const completedGoalsCount = data.goals.filter((g) => g.status === 'COMPLETED').length

  return (
    <div className="flex flex-col selection:bg-indigo-500 selection:text-white">
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 w-full">
        {/* Hero Greeting Banner */}
        <div className="relative overflow-hidden rounded-3xl bg-white border border-slate-200/80 p-6 sm:p-8 shadow-xs mb-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border uppercase tracking-wider ${config.badgeColor}`}>
                  {user.role}
                </span>
                <span className="text-xs font-semibold text-slate-400">Campus Ecosystem</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                {config.greeting}, <span className="text-indigo-600">{user.name}</span>
              </h1>
              <p className="text-slate-500 text-xs sm:text-sm mt-1 max-w-xl">
                {config.subtitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {user.role === 'JUNIOR' && (
                <Link
                  to="/mentors"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition"
                >
                  <span>Find Mentors</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              )}
              {isMentor && (
                <Link
                  to="/scheduling"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition"
                >
                  <span>Manage Slots</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              )}
              {user.role === 'ADMIN' && (
                <Link
                  to="/admin"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs transition"
                >
                  <span>Admin Portal</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              )}
              <Link
                to="/profile/edit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition"
              >
                <span>Edit Profile</span>
              </Link>
            </div>
          </div>
        </div>

        <ErrorAlert message={error} onRetry={() => void loadDashboard()} />

        {/* Real Live Role-Specific Summary Metrics */}
        {loading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-24 rounded-2xl bg-white border border-slate-200/80 animate-pulse p-4" />
            ))}
          </div>
        ) : user.role === 'ADMIN' ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <Link to="/admin" className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-indigo-300 shadow-xs transition">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Users</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{data.adminStats?.totalUsers ?? 0}</div>
              <div className="text-[11px] text-slate-500 mt-1">Registered accounts</div>
            </Link>
            <Link to="/admin" className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-rose-300 shadow-xs transition">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Pending Reports</div>
              <div className={`text-2xl font-black mt-1 ${(data.adminStats?.pendingReports ?? 0) > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                {data.adminStats?.pendingReports ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Awaiting moderation</div>
            </Link>
            <Link to="/admin" className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-indigo-300 shadow-xs transition">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Reports</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{data.adminStats?.totalReports ?? 0}</div>
              <div className="text-[11px] text-slate-500 mt-1">All moderation cases</div>
            </Link>
            <Link to="/forum" className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-indigo-300 shadow-xs transition">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Forum Posts</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{data.adminStats?.totalPosts ?? 0}</div>
              <div className="text-[11px] text-slate-500 mt-1">Active discussions</div>
            </Link>
          </div>
        ) : isMentor ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <Link to="/mentorships" className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-amber-300 shadow-xs transition">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Incoming Requests</div>
              <div className={`text-2xl font-black mt-1 ${data.incomingRequests.length > 0 ? 'text-amber-600' : 'text-slate-900'}`}>
                {data.incomingRequests.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Pending review</div>
            </Link>
            <Link to="/mentorships" className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-teal-300 shadow-xs transition">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Active Mentees</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{data.activeMentorships.length}</div>
              <div className="text-[11px] text-slate-500 mt-1">Ongoing connections</div>
            </Link>
            <Link to="/scheduling" className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-blue-300 shadow-xs transition">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Open / Upcoming</div>
              <div className="text-2xl font-black text-slate-900 mt-1">
                {data.openSlots.length} <span className="text-sm font-semibold text-slate-400">/ {data.upcomingBookings.length} booked</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Calendar slots</div>
            </Link>
            <Link to="/feedback" className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-indigo-300 shadow-xs transition">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Verified Rating</div>
              <div className="text-2xl font-black text-slate-900 mt-1">
                {data.feedbackStats?.avgRating != null ? `${data.feedbackStats.avgRating.toFixed(1)} / 5` : '—'}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {data.feedbackStats?.count
                  ? `${data.feedbackStats.count} review${data.feedbackStats.count !== 1 ? 's' : ''}`
                  : 'No reviews yet'}
              </div>
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <Link to="/mentorships" className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-teal-300 shadow-xs transition">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Active Mentorships</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{data.activeMentorships.length}</div>
              <div className="text-[11px] text-slate-500 mt-1">
                {data.sentRequests.length > 0 ? `${data.sentRequests.length} request pending` : 'Connected mentors'}
              </div>
            </Link>
            <Link to="/scheduling" className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-indigo-300 shadow-xs transition">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Upcoming Sessions</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{data.upcomingBookings.length}</div>
              <div className="text-[11px] text-slate-500 mt-1">Scheduled 1-on-1 calls</div>
            </Link>
            <Link to="/goals" className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-amber-300 shadow-xs transition">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Goals Tracked</div>
              <div className="text-2xl font-black text-slate-900 mt-1">
                {completedGoalsCount} <span className="text-sm font-semibold text-slate-400">/ {data.goals.length}</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Completed milestones</div>
            </Link>
            <Link to="/feedback" className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-purple-300 shadow-xs transition">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Pending Reviews</div>
              <div className={`text-2xl font-black mt-1 ${data.completedAwaitingReview.length > 0 ? 'text-indigo-600' : 'text-slate-900'}`}>
                {data.completedAwaitingReview.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Completed sessions to rate</div>
            </Link>
          </div>
        )}

        {/* Contextual Action Alerts based on live state */}
        {!loading && user.role === 'JUNIOR' && data.completedAwaitingReview.length > 0 && (
          <div className="mb-6 p-4 rounded-2xl bg-indigo-50 border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Star className="w-5 h-5 text-indigo-600 shrink-0" />
              <div>
                <p className="text-xs font-bold text-indigo-950">
                  You have {data.completedAwaitingReview.length} completed session{data.completedAwaitingReview.length !== 1 ? 's' : ''} awaiting feedback
                </p>
                <p className="text-[11px] text-indigo-700">Share your rating to help fellow students discover responsive mentors.</p>
              </div>
            </div>
            <Link
              to={`/feedback?bookingId=${data.completedAwaitingReview[0]._id}`}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition shrink-0 text-center"
            >
              Leave Review
            </Link>
          </div>
        )}

        {!loading && isMentor && data.incomingRequests.length > 0 && (
          <div className="mb-6 p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Clock className="w-5 h-5 text-amber-600 shrink-0" />
              <div>
                <p className="text-xs font-bold text-amber-950">
                  {data.incomingRequests.length} mentorship request{data.incomingRequests.length !== 1 ? 's' : ''} waiting for your response
                </p>
                <p className="text-[11px] text-amber-800">Review student introductions and open a direct conversation.</p>
              </div>
            </div>
            <Link
              to="/mentorships"
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs transition shrink-0 text-center"
            >
              Review Requests
            </Link>
          </div>
        )}

        {!loading && user.role === 'ADMIN' && data.pendingReports.length > 0 && (
          <div className="mb-6 p-4 rounded-2xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
              <div>
                <p className="text-xs font-bold text-rose-950">
                  {data.adminStats?.pendingReports ?? data.pendingReports.length} pending safety report{(data.adminStats?.pendingReports ?? data.pendingReports.length) !== 1 ? 's' : ''} in queue
                </p>
                <p className="text-[11px] text-rose-800">Inspect reported items and record moderation outcomes.</p>
              </div>
            </div>
            <Link
              to="/admin"
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs transition shrink-0 text-center"
            >
              Open Moderation Queue
            </Link>
          </div>
        )}

        {/* Next Scheduled Session Strip for non-admins */}
        {!loading && user.role !== 'ADMIN' && data.upcomingBookings.length > 0 && (
          <div className="mb-8 bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center shrink-0">
                <Calendar className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-teal-700">Next Scheduled Session</span>
                  <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
                </div>
                <p className="text-sm font-bold text-slate-900 mt-0.5">
                  With {(isMentor ? data.upcomingBookings[0].menteeId : data.upcomingBookings[0].mentorId)?.name ?? 'Participant'}
                </p>
                <p className="text-xs text-slate-500">
                  {new Date(data.upcomingBookings[0].startTime).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                </p>
              </div>
            </div>
            <Link
              to="/scheduling"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition shrink-0"
            >
              <span>View Calendar</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        )}

        {/* Quick Actions Grid */}
        <div className="mb-10">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Quick Navigation & Tools
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {config.cards.map((card) => {
              const IconComp = card.icon
              return (
                <Link
                  key={card.to + card.title}
                  to={card.to}
                  className="p-5 rounded-2xl bg-white border border-slate-200/80 hover:border-indigo-300 hover:shadow-md transition-all group flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <div className={`w-10 h-10 rounded-xl ${card.color} flex items-center justify-center`}>
                        <IconComp className="w-5 h-5" />
                      </div>
                      <ArrowUpRight className="w-4 h-4 text-slate-300 group-hover:text-indigo-600 transition-colors" />
                    </div>
                    <h3 className="font-bold text-slate-900 text-sm mb-1 group-hover:text-indigo-600 transition-colors">
                      {card.title}
                    </h3>
                    <p className="text-slate-500 text-xs leading-relaxed">
                      {card.desc}
                    </p>
                  </div>
                </Link>
              )
            })}
          </div>
        </div>

        {/* Honest Profile Completion Callout (shown when bio or skills are missing) */}
        {isProfileIncomplete && (
          <div className="mb-10 p-6 rounded-2xl bg-gradient-to-r from-indigo-50 via-purple-50 to-blue-50 border border-indigo-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-white shadow-xs flex items-center justify-center text-indigo-600 shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Complete Your Profile Details</h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Add your bio, department, and technical skills to unlock better mentor matching and credibility.
                </p>
              </div>
            </div>
            <Link
              to="/profile/edit"
              className="shrink-0 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-indigo-600 text-xs font-bold border border-indigo-200 shadow-xs transition"
            >
              Update Profile
            </Link>
          </div>
        )}

        {/* Smart Recommendations Section for Juniors */}
        {user.role === 'JUNIOR' && (
          <div className="mb-10">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Recommended Mentors for You</h2>
                <p className="text-xs text-slate-500">Ranked by academic department, career interests, skills, and open slots.</p>
              </div>
              <Link to="/mentors" className="text-xs font-bold text-indigo-600 hover:text-indigo-700 flex items-center gap-1">
                <span>View all</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <RecommendedMentors />
          </div>
        )}
      </main>
    </div>
  )
}
