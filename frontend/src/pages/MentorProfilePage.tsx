import { useState, useEffect } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { mentorService, type MentorProfile } from '../services/mentorService'
import { feedbackService, type FeedbackItem } from '../services/feedbackService'
import { useAuth } from '../hooks/useAuth'
import { getSafeExternalUrl } from '../utils/safeUrl'
import { blockService } from '../services/blockService'
import { getApiErrorMessage } from '../utils/errors'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { ReportModal } from '../components/ui/ReportModal'
import {
  ShieldCheck,
  Star,
  MessageSquare,
  Calendar,
  Sparkles,
  ChevronLeft,
  ArrowUpRight,
  ExternalLink,
  Flag,
  Ban,
} from 'lucide-react'

const ROLE_COLORS: Record<string, string> = {
  SENIOR: 'bg-teal-50 text-teal-700 border-teal-200/80',
  ALUMNI: 'bg-amber-50 text-amber-800 border-amber-200/80',
}

export default function MentorProfilePage() {
  const { id } = useParams<{ id: string }>()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [mentor, setMentor] = useState<MentorProfile | null>(null)
  const [reviews, setReviews] = useState<FeedbackItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reportOpen, setReportOpen] = useState(false)
  const [blockConfirmOpen, setBlockConfirmOpen] = useState(false)
  const [blocking, setBlocking] = useState(false)

  async function handleConfirmBlock() {
    if (!id) return
    setBlocking(true)
    try {
      await blockService.block(id)
      navigate('/mentors', { replace: true })
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to block user'))
      setBlockConfirmOpen(false)
    } finally {
      setBlocking(false)
    }
  }

  useEffect(() => {
    if (!id) return
    let mounted = true
    setLoading(true)
    Promise.all([
      mentorService.getMentorById(id),
      feedbackService.getUserFeedback(id).catch(() => ({ feedback: [], stats: { avgRating: null, count: 0 } })),
    ])
      .then(([m, fb]) => {
        if (!mounted) return
        setMentor(m)
        setReviews(fb.feedback)
        setLoading(false)
      })
      .catch(() => {
        if (!mounted) return
        setError('Mentor profile could not be found.')
        setLoading(false)
      })
    return () => {
      mounted = false
    }
  }, [id])

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center bg-slate-50" role="status" aria-label="Loading mentor profile">
        <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (error || !mentor) {
    return (
      <div className="min-h-[60vh] bg-slate-50 flex flex-col">
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="text-center bg-white border border-slate-200 rounded-3xl p-8 max-w-sm w-full shadow-xs">
            <p className="text-slate-600 mb-4 text-sm">{error || 'Mentor not found.'}</p>
            <button
              type="button"
              onClick={() => navigate('/mentors')}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition"
            >
              Browse Mentors
            </button>
          </div>
        </div>
      </div>
    )
  }

  const { name, role, profile, averageRating, reviewCount = 0, openSlotsCount = 0 } = mentor
  const safeLinkedIn = getSafeExternalUrl(profile?.linkedIn)
  const safeGithub = getSafeExternalUrl(profile?.github)
  const canInteract = user && user.id !== id
  const canMentorActions = canInteract && user.role !== 'ADMIN'

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col selection:bg-indigo-500 selection:text-white">
      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 w-full">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 transition mb-6"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>Back to directory</span>
        </button>

        {/* Profile Card Header */}
        <div className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 shadow-xs mb-6 overflow-hidden relative">
          <div className="flex flex-col sm:flex-row items-start justify-between gap-6">
            <div className="flex flex-col sm:flex-row items-start gap-6 flex-1 min-w-0">
              <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-purple-600 flex items-center justify-center text-3xl font-extrabold text-white shadow-md shrink-0">
                {name[0]?.toUpperCase() ?? '?'}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight break-words">{name}</h1>
                  <ShieldCheck className="w-5 h-5 text-teal-600 shrink-0" />
                  <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border uppercase tracking-wider ${ROLE_COLORS[role] ?? 'bg-slate-100 text-slate-700'}`}>
                    {role}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
                  {profile?.department && <span className="font-semibold text-slate-700">{profile.department}</span>}
                  {profile?.year && <span>· {profile.year} Year</span>}
                  <span>· Campus Mentor</span>
                </div>

                {/* Real Verified Metrics */}
                <div className="flex items-center gap-4 mt-4 pt-4 border-t border-slate-100 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    <Star className={`w-4 h-4 ${averageRating != null ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`} />
                    {averageRating != null && reviewCount > 0 ? (
                      <>
                        <span className="text-xs font-bold text-slate-900">{averageRating.toFixed(1)}</span>
                        <span className="text-xs text-slate-500">
                          ({reviewCount} review{reviewCount !== 1 ? 's' : ''})
                        </span>
                      </>
                    ) : (
                      <span className="text-xs text-slate-500">No reviews yet</span>
                    )}
                  </div>

                  <div className={`flex items-center gap-1 text-xs font-semibold ${openSlotsCount > 0 ? 'text-emerald-600' : 'text-slate-500'}`}>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {openSlotsCount > 0
                        ? `${openSlotsCount} open slot${openSlotsCount !== 1 ? 's' : ''} available`
                        : 'No open slots currently'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {canInteract && id && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setReportOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-slate-500 text-xs font-semibold transition"
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span>Report</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBlockConfirmOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-900 hover:border-slate-900 hover:text-white text-slate-500 text-xs font-semibold transition"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>Block</span>
                </button>
              </div>
            )}
          </div>

          {profile?.bio && (
            <div className="mt-6 pt-6 border-t border-slate-100">
              <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">About & Background</h2>
              <p className="text-slate-700 text-sm leading-relaxed whitespace-pre-wrap break-words">{profile.bio}</p>
            </div>
          )}

          {profile?.availabilityNote && (
            <div className="mt-4 p-3 rounded-xl bg-slate-50 border border-slate-200/60 flex items-center gap-2 text-xs text-slate-600">
              <Calendar className="w-4 h-4 text-indigo-500 shrink-0" />
              <span>Availability: <strong className="text-slate-800">{profile.availabilityNote}</strong></span>
            </div>
          )}

          {/* Action CTAs */}
          {canInteract && (
            <div className="mt-6 pt-6 border-t border-slate-100 flex flex-wrap gap-3">
              {canMentorActions && (
                <>
                  <Link
                    to={`/book/${id}`}
                    className="flex-1 min-w-[180px] py-3 px-5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold text-center shadow-xs transition flex items-center justify-center gap-1.5"
                  >
                    <Calendar className="w-4 h-4" />
                    <span>Book 1-on-1 Session</span>
                  </Link>
                  <Link
                    to={`/mentorships/request/${id}`}
                    className="flex-1 min-w-[180px] py-3 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold text-center shadow-xs transition flex items-center justify-center gap-1.5"
                  >
                    <span>Request Mentorship</span>
                    <ArrowUpRight className="w-4 h-4" />
                  </Link>
                </>
              )}
              <Link
                to={`/chat?userId=${id}`}
                className="py-3 px-5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold text-center transition flex items-center justify-center gap-1.5"
              >
                <MessageSquare className="w-4 h-4" />
                <span>Message</span>
              </Link>
            </div>
          )}
        </div>

        {/* Skills & Expertise */}
        {(profile?.skills?.length ?? 0) > 0 && (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs mb-6">
            <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Skills & Expertise</h2>
            <div className="flex flex-wrap gap-2">
              {profile.skills.map((s) => (
                <span key={s} className="px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 text-xs font-semibold border border-indigo-100">
                  {s}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Academic Interests */}
        {(profile?.academicInterests?.length ?? 0) > 0 && (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs mb-6">
            <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Academic & Research Interests</h2>
            <div className="flex flex-wrap gap-2">
              {profile.academicInterests.map((i) => (
                <span key={i} className="px-3 py-1.5 rounded-xl bg-teal-50 text-teal-700 text-xs font-semibold border border-teal-100">
                  {i}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Social & Portfolio Links */}
        {(safeLinkedIn || safeGithub) && (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs mb-6">
            <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Social & Portfolio Links</h2>
            <div className="flex flex-wrap gap-4">
              {safeLinkedIn && (
                <a
                  href={safeLinkedIn}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-700 transition"
                >
                  <span>LinkedIn Profile</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {safeGithub && (
                <a
                  href={safeGithub}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-700 transition"
                >
                  <span>GitHub Profile</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        )}

        {/* Public Verified Reviews */}
        <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs">
          <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">
            Verified Session Reviews ({reviews.length})
          </h2>
          {reviews.length === 0 ? (
            <p className="text-xs text-slate-500">
              No public reviews submitted yet for this mentor.
            </p>
          ) : (
            <div className="space-y-3">
              {reviews.map((rev) => (
                <div key={rev._id} className="p-4 rounded-2xl bg-slate-50 border border-slate-100">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-bold text-slate-800">{rev.reviewerId?.name ?? 'Student'}</span>
                    <div className="flex items-center gap-1 text-xs font-bold text-amber-700">
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                      <span>{rev.rating.toFixed(1)}</span>
                    </div>
                  </div>
                  {rev.comment && <p className="text-xs text-slate-600 italic">"{rev.comment}"</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      </main>

      {id && (
        <>
          <ReportModal
            open={reportOpen}
            onClose={() => setReportOpen(false)}
            targetType="USER"
            targetId={id}
            targetLabel={name}
          />
          <ConfirmDialog
            open={blockConfirmOpen}
            title={`Block ${name}?`}
            message="Blocking cancels any pending mentorship requests, hides this profile from your mentor recommendations, and prevents new direct messages."
            confirmLabel="Block User"
            variant="danger"
            loading={blocking}
            onConfirm={() => void handleConfirmBlock()}
            onCancel={() => setBlockConfirmOpen(false)}
          />
        </>
      )}
    </div>
  )
}
