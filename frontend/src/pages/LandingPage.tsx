import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import {
  Sparkles,
  ArrowUpRight,
  Search,
  Compass,
  Users,
  ChevronRight,
  ShieldCheck,
  Calendar,
  CheckCircle2,
  TrendingUp,
  MessageSquare,
  Target,
  Award,
  GraduationCap,
  Briefcase,
  FolderOpen
} from 'lucide-react'

const ROLE_TRACKS = [
  {
    role: 'JUNIOR',
    title: 'Junior Students',
    subtitle: 'Discover seniors & alumni aligned with your goals',
    points: [
      'Explore compatibility-ranked mentor recommendations',
      'Book available 1-on-1 calendar slots',
      'Track learning milestones with mentor visibility',
    ],
    ctaLabel: 'Join as a Junior',
    ctaTo: '/register',
    icon: GraduationCap,
    accent: 'from-indigo-600 to-blue-600',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-100',
  },
  {
    role: 'SENIOR',
    title: 'Senior Students',
    subtitle: 'Guide peers through courses, projects, and placements',
    points: [
      'Publish open office hours & session slots',
      'Accept mentorship requests & chat in real time',
      'Share campus notes and interview resources',
    ],
    ctaLabel: 'Mentor Peers as Senior',
    ctaTo: '/register',
    icon: Award,
    accent: 'from-teal-600 to-emerald-600',
    badgeClass: 'bg-teal-50 text-teal-700 border-teal-100',
  },
  {
    role: 'ALUMNI',
    title: 'Alumni Mentors',
    subtitle: 'Give back with industry perspective & career reviews',
    points: [
      'Host structured 1-on-1 career coaching around your calendar',
      'Participate in campus forums & Q&A discussions',
      'Build verified review credibility from completed sessions',
    ],
    ctaLabel: 'Join the Alumni Network',
    ctaTo: '/register',
    icon: Briefcase,
    accent: 'from-amber-500 to-orange-600',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-100',
  },
]

const CAPABILITIES = [
  {
    icon: Compass,
    title: 'Smart Compatibility Matching',
    desc: 'Weighted ranking across shared academic branch, target career track, technical skills, and live open slots.',
    to: '/mentors',
  },
  {
    icon: MessageSquare,
    title: 'Real-Time Messaging & File Sharing',
    desc: 'Instant direct conversations with read receipts, typing indicators, offline recovery, and shared resource links.',
    to: '/chat',
  },
  {
    icon: Calendar,
    title: 'Timezone-Aware 1-on-1 Scheduling',
    desc: 'Conflict-checked booking slots, upcoming session agenda, completion status updates, and verified post-session reviews.',
    to: '/scheduling',
  },
  {
    icon: FolderOpen,
    title: 'Campus Resource Repository',
    desc: 'Organize and download shared interview sheets, resume guides, and study material uploaded by verified peers.',
    to: '/files',
  },
]

export default function LandingPage() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [quickSearch, setQuickSearch] = useState('')

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault()
    if (quickSearch.trim()) {
      navigate(`/mentors?search=${encodeURIComponent(quickSearch.trim())}`)
    } else {
      navigate('/mentors')
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col selection:bg-indigo-500 selection:text-white">
      {/* ─── Top Navbar ────────────────────────────────────────────── */}
      <header className="sticky top-0 z-40 bg-white/85 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 sm:h-20 flex items-center justify-between gap-2 sm:gap-4">
          <Link to="/" className="flex items-center gap-2 sm:gap-3 group focus:outline-none min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-blue-500 flex items-center justify-center shadow-md shadow-indigo-500/20 group-hover:scale-105 transition-transform shrink-0">
              <Users className="w-5 h-5 text-white" />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-bold text-lg sm:text-xl text-slate-900 tracking-tight leading-none">
                Mentor<span className="text-indigo-600">Link</span>
              </span>
              <span className="hidden sm:block text-[10px] uppercase font-semibold tracking-wider text-slate-400 mt-0.5">
                Campus Mentorship
              </span>
            </div>
          </Link>

          <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600">
            <Link to="/mentors" className="hover:text-indigo-600 transition-colors">Find Mentors</Link>
            <a href="#benefits" className="hover:text-indigo-600 transition-colors">Features</a>
            <a href="#tracks" className="hover:text-indigo-600 transition-colors">Who It's For</a>
            <a href="#how-it-works" className="hover:text-indigo-600 transition-colors">How It Works</a>
            <Link to="/forum" className="hover:text-indigo-600 transition-colors">Community</Link>
          </nav>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {user ? (
              <div className="flex items-center gap-2 sm:gap-3">
                <Link
                  to="/dashboard"
                  className="inline-flex items-center gap-1.5 px-3.5 sm:px-5 py-2 sm:py-2.5 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold shadow-md shadow-indigo-600/20 hover:shadow-lg transition-all"
                >
                  <span>Dashboard</span>
                  <ArrowUpRight className="w-4 h-4" />
                </Link>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="hidden sm:inline-block px-3 py-1.5 text-xs font-semibold text-slate-500 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors"
                >
                  Sign Out
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 sm:gap-3">
                <Link
                  to="/login"
                  className="px-2.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:text-indigo-600 transition-colors whitespace-nowrap"
                >
                  Sign in
                </Link>
                <Link
                  to="/register"
                  className="inline-flex items-center gap-1.5 px-3.5 sm:px-5 py-2 sm:py-2.5 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold shadow-md shadow-indigo-600/20 hover:shadow-lg transition-all whitespace-nowrap"
                >
                  <span>Register Free</span>
                  <ArrowUpRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* ─── Hero Section ─────────────────────────────────────────── */}
      <section className="relative pt-12 pb-20 overflow-hidden">
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[350px] bg-gradient-to-tr from-amber-100/60 via-indigo-100/40 to-teal-100/50 blur-3xl -z-10 pointer-events-none rounded-full" />

        <div className="max-w-5xl mx-auto px-4 sm:px-6 text-center">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-indigo-50 border border-indigo-100/80 text-indigo-700 text-xs font-semibold shadow-sm mb-6">
            <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
            <span>Your campus. Your mentors. Your future.</span>
          </div>

          <h1 className="text-3xl sm:text-6xl lg:text-7xl font-extrabold text-slate-900 tracking-tight leading-[1.15] mb-6">
            Kickstart Your Future with Structured{' '}
            <span className="font-handwriting text-amber-500 font-bold text-4xl sm:text-7xl lg:text-8xl italic pr-1.5 sm:pr-2">
              Mentorship
            </span>{' '}
            and{' '}
            <span className="font-handwriting text-teal-600 font-bold text-4xl sm:text-7xl lg:text-8xl italic">
              Guidance
            </span>
          </h1>

          <p className="max-w-2xl mx-auto text-base sm:text-lg text-slate-600 leading-relaxed mb-8">
            Connect college students with experienced seniors and alumni for 1-on-1 sessions, technical prep, goal tracking, and peer community Q&A.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3.5 mb-8">
            {user ? (
              <>
                <Link
                  to="/dashboard"
                  className="inline-flex items-center gap-2 px-7 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold shadow-lg shadow-indigo-600/25 hover:shadow-indigo-600/35 hover:-translate-y-0.5 transition-all"
                >
                  <span>Go to Dashboard</span>
                  <ArrowUpRight className="w-4 h-4" />
                </Link>
                <Link
                  to="/mentors"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-sm font-bold shadow-xs hover:-translate-y-0.5 transition-all"
                >
                  <span>Find Mentors</span>
                </Link>
              </>
            ) : (
              <>
                <Link
                  to="/register"
                  className="inline-flex items-center gap-2 px-7 py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold shadow-lg shadow-indigo-600/25 hover:shadow-indigo-600/35 hover:-translate-y-0.5 transition-all"
                >
                  <span>Create Free Account</span>
                  <ArrowUpRight className="w-4 h-4" />
                </Link>
                <Link
                  to="/login"
                  className="inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-sm font-bold shadow-xs hover:-translate-y-0.5 transition-all"
                >
                  <span>Sign In</span>
                </Link>
              </>
            )}
          </div>

          {/* Search */}
          <div className="max-w-xl mx-auto mb-6">
            <form onSubmit={handleQuickSearch} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-0 p-2 sm:p-1.5 rounded-2xl sm:rounded-full bg-white border border-slate-200 shadow-lg shadow-slate-200/50 hover:border-indigo-300 transition-colors">
              <div className="flex items-center flex-1 min-w-0">
                <div className="pl-2.5 sm:pl-4 text-slate-400 shrink-0">
                  <Search className="w-5 h-5" />
                </div>
                <input
                  type="text"
                  aria-label="Search mentors by skill, department, or name"
                  value={quickSearch}
                  onChange={(e) => setQuickSearch(e.target.value)}
                  placeholder="Search by skill (React, ML), branch, or mentor..."
                  className="w-full min-w-0 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 bg-transparent focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-6 py-2.5 rounded-xl sm:rounded-full bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold transition-colors shrink-0"
              >
                <span>Find a Mentor</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
            </form>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-6 text-sm font-medium text-slate-600">
            <Link
              to="/register"
              className="inline-flex items-center gap-1.5 text-slate-700 hover:text-indigo-600 transition"
            >
              <span>Senior or Alum? Join as a Mentor</span>
              <ChevronRight className="w-4 h-4" />
            </Link>
            {!user && (
              <>
                <span className="text-slate-300">·</span>
                <Link
                  to="/login"
                  className="inline-flex items-center gap-1.5 text-indigo-600 hover:underline font-bold transition"
                >
                  <span>Already registered? Sign In</span>
                </Link>
              </>
            )}
          </div>

          {/* Honest Platform Pillars Bar */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-16 pt-10 border-t border-slate-200/80">
            <div className="p-4 rounded-2xl bg-white/80 border border-slate-200/70">
              <div className="text-xl sm:text-2xl font-extrabold text-slate-900">1:1 Sessions</div>
              <div className="text-xs font-medium text-slate-500 mt-0.5">Live Slot Scheduling</div>
            </div>
            <div className="p-4 rounded-2xl bg-white/80 border border-slate-200/70">
              <div className="text-xl sm:text-2xl font-extrabold text-slate-900">Goal Tracking</div>
              <div className="text-xs font-medium text-slate-500 mt-0.5">Milestones & Progress</div>
            </div>
            <div className="p-4 rounded-2xl bg-white/80 border border-slate-200/70">
              <div className="text-xl sm:text-2xl font-extrabold text-slate-900">Real-Time Chat</div>
              <div className="text-xs font-medium text-slate-500 mt-0.5">Socket.IO Messaging</div>
            </div>
            <div className="p-4 rounded-2xl bg-white/80 border border-slate-200/70">
              <div className="text-xl sm:text-2xl font-extrabold text-slate-900">Role-Based</div>
              <div className="text-xs font-medium text-slate-500 mt-0.5">Junior · Senior · Alumni</div>
            </div>
          </div>
        </div>
      </section>

      {/* ─── Highlight Benefits ─── */}
      <section id="benefits" className="py-16 bg-white border-y border-slate-200/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-12">
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900">
              Built for Real <span className="font-handwriting text-amber-500 text-4xl sm:text-5xl italic font-bold">Mentorship</span>
            </h2>
            <p className="text-slate-500 text-sm sm:text-base mt-2 max-w-xl mx-auto">
              Every tool students and mentors need to find compatibility, meet reliably, and measure progress.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="relative p-8 rounded-3xl bg-[#BFDBFE]/60 border border-blue-200 hover:shadow-xl hover:-translate-y-1 transition-all duration-300 flex flex-col justify-between group">
              <div className="flex items-start justify-between mb-8">
                <div className="w-14 h-14 rounded-2xl bg-white/90 shadow-sm flex items-center justify-center text-blue-700">
                  <Compass className="w-7 h-7" />
                </div>
                <Link
                  to={user ? '/mentors' : '/register'}
                  className="w-10 h-10 rounded-full bg-white/80 hover:bg-white shadow-sm flex items-center justify-center text-blue-700 group-hover:scale-110 transition-transform"
                  aria-label="Explore mentor matching"
                >
                  <ArrowUpRight className="w-5 h-5" />
                </Link>
              </div>
              <div>
                <h3 className="text-xl font-bold text-slate-900 mb-2">Personalized Matching</h3>
                <p className="text-slate-700 text-sm leading-relaxed">
                  Connect with seniors and alumni aligned with your academic branch, target career track, and specific skills.
                </p>
              </div>
              <div className="mt-6 pt-4 border-t border-blue-200/60 flex items-center gap-2 text-xs font-semibold text-blue-900">
                <span>Compatibility Factor Breakdown</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </div>
            </div>

            <div className="relative p-8 rounded-3xl bg-[#FEF08A]/60 border border-amber-200 hover:shadow-xl hover:-translate-y-1 transition-all duration-300 flex flex-col justify-between group">
              <div className="flex items-start justify-between mb-8">
                <div className="w-14 h-14 rounded-2xl bg-white/90 shadow-sm flex items-center justify-center text-amber-700">
                  <TrendingUp className="w-7 h-7" />
                </div>
                <Link
                  to={user ? '/forum' : '/register'}
                  className="w-10 h-10 rounded-full bg-white/80 hover:bg-white shadow-sm flex items-center justify-center text-amber-700 group-hover:scale-110 transition-transform"
                  aria-label="Explore campus forum"
                >
                  <ArrowUpRight className="w-5 h-5" />
                </Link>
              </div>
              <div>
                <h3 className="text-xl font-bold text-slate-900 mb-2">Skill & Career Prep</h3>
                <p className="text-slate-700 text-sm leading-relaxed">
                  Prepare for technical interviews, resume reviews, internship applications, and academic projects with ongoing feedback.
                </p>
              </div>
              <div className="mt-6 pt-4 border-t border-amber-200/60 flex items-center gap-2 text-xs font-semibold text-amber-900">
                <span>1-on-1 Sessions & Community Q&A</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </div>
            </div>

            <div className="relative p-8 rounded-3xl bg-[#059669] text-white hover:shadow-xl hover:-translate-y-1 transition-all duration-300 flex flex-col justify-between group">
              <div className="flex items-start justify-between mb-8">
                <div className="w-14 h-14 rounded-2xl bg-white/20 backdrop-blur-sm shadow-sm flex items-center justify-center text-white">
                  <Target className="w-7 h-7" />
                </div>
                <Link
                  to={user ? '/goals' : '/register'}
                  className="w-10 h-10 rounded-full bg-white/20 hover:bg-white hover:text-emerald-800 shadow-sm flex items-center justify-center text-white group-hover:scale-110 transition-all"
                  aria-label="Explore goal tracking"
                >
                  <ArrowUpRight className="w-5 h-5" />
                </Link>
              </div>
              <div>
                <h3 className="text-xl font-bold text-white mb-2">Goal Setting & Progress</h3>
                <p className="text-emerald-50 text-sm leading-relaxed">
                  Break ambitious semester and career targets into trackable milestones shared within your active mentorships.
                </p>
              </div>
              <div className="mt-6 pt-4 border-t border-white/20 flex items-center gap-2 text-xs font-semibold text-emerald-100">
                <span>Track Milestones & Verified Reviews</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ─── Mentorship Role Tracks ─── */}
      <section id="tracks" className="py-20 bg-gradient-to-b from-blue-600 to-indigo-700 text-white relative overflow-hidden">
        <div className="absolute top-4 left-4 w-32 h-32 bg-dot-pattern opacity-30 pointer-events-none" />
        <div className="absolute bottom-4 right-4 w-32 h-32 bg-dot-pattern opacity-30 pointer-events-none" />

        <div className="max-w-6xl mx-auto px-4 sm:px-6 relative z-10">
          <div className="text-center mb-14">
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
              Designed for Every Stage of Campus Life
            </h2>
            <p className="text-blue-100 font-handwriting text-2xl sm:text-3xl italic mt-1 font-semibold">
              Tailored workflows for juniors, seniors, and alumni
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {ROLE_TRACKS.map((track) => {
              const IconComp = track.icon
              return (
                <div
                  key={track.role}
                  className="bg-white rounded-3xl p-6 text-slate-900 shadow-xl flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3 mb-4">
                      <div className={`w-12 h-12 rounded-2xl bg-gradient-to-tr ${track.accent} text-white flex items-center justify-center shadow-md`}>
                        <IconComp className="w-6 h-6" />
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border uppercase tracking-wider ${track.badgeClass}`}>
                        {track.role}
                      </span>
                    </div>

                    <h3 className="font-bold text-slate-900 text-lg mb-1">{track.title}</h3>
                    <p className="text-xs text-slate-500 mb-4">{track.subtitle}</p>

                    <ul className="space-y-2.5 mb-6">
                      {track.points.map((pt) => (
                        <li key={pt} className="flex items-start gap-2 text-xs text-slate-700">
                          <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Link
                    to={user ? '/dashboard' : track.ctaTo}
                    className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-indigo-600 text-white text-xs font-semibold text-center transition-colors"
                  >
                    {user ? 'Open Dashboard' : track.ctaLabel}
                  </Link>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* ─── How It Works Roadmap ─────────────────────────────────── */}
      <section id="how-it-works" className="py-20 bg-slate-50">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-16">
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-600 bg-indigo-50 px-3 py-1 rounded-full border border-indigo-100">
              The Mentorship Journey
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 mt-3">
              How MentorLink Works
            </h2>
            <p className="text-slate-500 text-sm sm:text-base mt-2 max-w-xl mx-auto">
              A structured workflow built for academic and early-career development.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[
              { step: '01', title: 'Complete Your Profile', desc: 'List your branch, academic year, technical skills, and areas where you want mentorship or can guide others.', icon: ShieldCheck, color: 'text-blue-600 bg-blue-50' },
              { step: '02', title: 'Discover & Match', desc: 'Browse verified mentors filtered by role, department, or skills, ranked by profile compatibility.', icon: Compass, color: 'text-purple-600 bg-purple-50' },
              { step: '03', title: 'Connect & Message', desc: 'Send mentorship requests with an introduction and collaborate via real-time messaging once accepted.', icon: MessageSquare, color: 'text-indigo-600 bg-indigo-50' },
              { step: '04', title: 'Book Live Slots', desc: 'Pick conflict-free availability windows published by your mentor and track upcoming sessions.', icon: Calendar, color: 'text-teal-600 bg-teal-50' },
              { step: '05', title: 'Track Milestones', desc: 'Create structured goals with actionable checkboxes and celebrate completed targets.', icon: Target, color: 'text-amber-600 bg-amber-50' },
              { step: '06', title: 'Review Completed Sessions', desc: 'Leave verified feedback for completed sessions to build authentic mentor reputation.', icon: Award, color: 'text-rose-600 bg-rose-50' },
            ].map((item) => {
              const IconComp = item.icon
              return (
                <div key={item.step} className="p-6 rounded-2xl bg-white border border-slate-200/80 shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-4">
                      <span className="text-2xl font-black text-slate-300 font-display">{item.step}</span>
                      <div className={`w-10 h-10 rounded-xl ${item.color} flex items-center justify-center`}>
                        <IconComp className="w-5 h-5" />
                      </div>
                    </div>
                    <h3 className="font-bold text-slate-900 text-lg mb-2">{item.title}</h3>
                    <p className="text-slate-600 text-xs sm:text-sm leading-relaxed">{item.desc}</p>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* ─── Core Workspace Modules ───────────────────────────────── */}
      <section className="py-16 bg-white border-t border-slate-200/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-12">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900">Integrated Workspace Tools</h2>
            <p className="text-slate-500 text-sm mt-2">Everything stays connected in one authenticated campus workspace.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {CAPABILITIES.map((cap) => {
              const IconComp = cap.icon
              return (
                <Link
                  key={cap.title}
                  to={user ? cap.to : '/register'}
                  className="p-6 rounded-2xl bg-slate-50 border border-slate-200/80 hover:border-indigo-300 hover:bg-white hover:shadow-md transition flex items-start gap-4 group"
                >
                  <div className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                    <IconComp className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-bold text-slate-900 text-sm sm:text-base group-hover:text-indigo-600 transition">
                        {cap.title}
                      </h3>
                      <ArrowUpRight className="w-4 h-4 text-slate-300 group-hover:text-indigo-600 shrink-0" />
                    </div>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">{cap.desc}</p>
                  </div>
                </Link>
              )
            })}
          </div>
        </div>
      </section>

      {/* ─── Bottom CTA Banner ────────────────────────────────────── */}
      <section className="py-16 bg-slate-900 text-white">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 text-center">
          <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight mb-4">
            Ready to find a mentor or guide your campus peers?
          </h2>
          <p className="text-slate-400 max-w-xl mx-auto text-sm sm:text-base mb-8">
            Create an account to set up your profile, explore matching mentors, or open 1-on-1 office hours.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <Link
              to={user ? '/dashboard' : '/register'}
              className="inline-flex items-center gap-2 px-8 py-3.5 rounded-full bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-sm shadow-lg shadow-teal-500/20 hover:scale-105 transition-all"
            >
              <span>{user ? 'Open Dashboard' : 'Create Free Account'}</span>
              <ArrowUpRight className="w-4 h-4" />
            </Link>
            <Link
              to="/mentors"
              className="inline-flex items-center gap-2 px-8 py-3.5 rounded-full bg-slate-800 hover:bg-slate-700 text-white font-semibold text-sm border border-slate-700 transition-colors"
            >
              <span>Browse Directory</span>
            </Link>
          </div>
        </div>
      </section>

      {/* ─── Footer ────────────────────────────────────────────────── */}
      <footer className="bg-white border-t border-slate-200 py-12 text-slate-600 text-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-4 gap-8">
          <div>
            <div className="flex items-center gap-2 mb-3">
              <div className="w-7 h-7 rounded-xl bg-indigo-600 flex items-center justify-center text-white">
                <Users className="w-4 h-4" />
              </div>
              <span className="font-bold text-slate-900 text-base">Mentor<span className="text-indigo-600">Link</span></span>
            </div>
            <p className="text-slate-500 leading-relaxed">
              Campus mentorship network connecting junior students, senior peers, and alumni for structured academic and career guidance.
            </p>
          </div>

          <div>
            <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px] mb-3">Platform</h4>
            <ul className="space-y-2">
              <li><Link to="/mentors" className="hover:text-indigo-600 transition">Find a Mentor</Link></li>
              <li><Link to="/forum" className="hover:text-indigo-600 transition">Campus Forum</Link></li>
              <li><Link to="/goals" className="hover:text-indigo-600 transition">Goals Tracker</Link></li>
              <li><Link to="/scheduling" className="hover:text-indigo-600 transition">Schedule Sessions</Link></li>
            </ul>
          </div>

          <div>
            <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px] mb-3">Community</h4>
            <ul className="space-y-2">
              <li><Link to="/register" className="hover:text-indigo-600 transition">Junior Guidance</Link></li>
              <li><Link to="/register" className="hover:text-indigo-600 transition">Senior Mentors</Link></li>
              <li><Link to="/register" className="hover:text-indigo-600 transition">Alumni Network</Link></li>
              <li><Link to="/files" className="hover:text-indigo-600 transition">Shared Resources</Link></li>
            </ul>
          </div>

          <div>
            <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px] mb-3">Account & Policies</h4>
            <ul className="space-y-2">
              <li><Link to="/login" className="hover:text-indigo-600 transition">Sign In</Link></li>
              <li><Link to="/register" className="hover:text-indigo-600 transition">Create Account</Link></li>
              <li><Link to="/forgot-password" className="hover:text-indigo-600 transition">Reset Password</Link></li>
              <li><Link to="/legal" className="hover:text-indigo-600 transition">Privacy, Terms & Safety</Link></li>
            </ul>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-8 pt-6 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4 text-slate-400">
          <p>© {new Date().getFullYear()} MentorLink. Built for structured campus mentorship.</p>
          <p>Juniors · Seniors · Alumni · Administrators</p>
        </div>
      </footer>
    </div>
  )
}
