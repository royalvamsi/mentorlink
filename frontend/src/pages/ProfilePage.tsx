import { useState, useEffect, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { profileService, type UserProfile } from '../services/profileService'
import { blockService, type BlockedUserEntry } from '../services/blockService'
import { authService } from '../services/authService'
import { useAuth } from '../hooks/useAuth'
import { getSafeExternalUrl } from '../utils/safeUrl'
import { getApiErrorMessage } from '../utils/errors'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import {
  User,
  ShieldCheck,
  Edit3,
  Globe,
  ExternalLink,
  AlertCircle,
  Ban,
  Trash2,
} from 'lucide-react'

const ROLE_BADGES: Record<string, string> = {
  JUNIOR: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  SENIOR: 'bg-teal-50 text-teal-700 border-teal-200',
  ALUMNI: 'bg-amber-50 text-amber-800 border-amber-200',
  ADMIN: 'bg-purple-50 text-purple-700 border-purple-200',
}

export default function ProfilePage() {
  const { user } = useAuth()
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [blockedUsers, setBlockedUsers] = useState<BlockedUserEntry[]>([])
  const [deletionRequest, setDeletionRequest] = useState<{
    _id: string
    status: string
    reason?: string
    requestedAt: string
  } | null>(null)
  const [deletionConfirmOpen, setDeletionConfirmOpen] = useState(false)
  const [safetyMsg, setSafetyMsg] = useState('')
  const [loading, setLoading] = useState(true)

  const loadSafety = useCallback(async () => {
    const [blocks, del] = await Promise.all([
      blockService.list().catch(() => []),
      authService.getDeletionStatus().catch(() => null),
    ])
    setBlockedUsers(blocks)
    setDeletionRequest(del)
  }, [])

  useEffect(() => {
    Promise.all([profileService.getMyProfile().catch(() => null), loadSafety()])
      .then(([p]) => {
        setProfile(p)
      })
      .finally(() => setLoading(false))
  }, [loadSafety])

  async function handleUnblock(targetId: string) {
    try {
      await blockService.unblock(targetId)
      setSafetyMsg('User unblocked.')
      await loadSafety()
    } catch (err) {
      setSafetyMsg(getApiErrorMessage(err, 'Failed to unblock user'))
    }
  }

  async function handleRequestDeletion() {
    try {
      const req = await authService.requestDeletion('User-initiated account deletion request')
      setDeletionRequest(req)
      setSafetyMsg('Account deletion request recorded for administrative review.')
    } catch (err) {
      setSafetyMsg(getApiErrorMessage(err, 'Failed to submit deletion request'))
    } finally {
      setDeletionConfirmOpen(false)
    }
  }

  async function handleCancelDeletion() {
    try {
      await authService.cancelDeletion()
      await loadSafety()
      setSafetyMsg('Pending account deletion request cancelled.')
    } catch (err) {
      setSafetyMsg(getApiErrorMessage(err, 'Failed to cancel deletion request'))
    }
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center py-24">
        <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  const p = profile?.profile ?? {}
  const isEmpty = !p.bio && !(p.skills?.length) && !p.department
  const safeLinkedIn = getSafeExternalUrl(p.linkedIn)
  const safeGithub = getSafeExternalUrl(p.github)

  return (
    <div className="flex flex-col selection:bg-indigo-500 selection:text-white">
      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-8 w-full">
        <div className="flex items-center justify-between gap-4 mb-6">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600">
                <User className="w-4 h-4" />
              </span>
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-600">Account & Identity</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">My Profile</h1>
          </div>

          <Link
            to="/profile/edit"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition"
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>Edit Profile</span>
          </Link>
        </div>

        {/* Profile Card Header */}
        <div className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 shadow-xs mb-6">
          <div className="flex flex-col sm:flex-row items-start gap-5">
            <div className="w-20 h-20 rounded-2xl bg-gradient-to-tr from-indigo-600 to-purple-600 flex items-center justify-center text-3xl font-extrabold text-white shadow-md shadow-indigo-600/20 shrink-0">
              {user?.name?.[0]?.toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 truncate">{user?.name}</h2>
                <ShieldCheck className="w-5 h-5 text-teal-600 shrink-0" />
              </div>
              <p className="text-slate-500 text-xs sm:text-sm mt-0.5">{user?.email}</p>

              <div className="flex flex-wrap gap-2 mt-3.5">
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border uppercase tracking-wider ${ROLE_BADGES[user?.role ?? 'JUNIOR']}`}>
                  {user?.role}
                </span>
                {p.department && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                    {p.department}
                  </span>
                )}
                {p.year && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                    {p.year} Year
                  </span>
                )}
              </div>
            </div>
          </div>

          {p.bio && (
            <p className="mt-5 pt-5 border-t border-slate-100 text-slate-700 text-xs sm:text-sm leading-relaxed">
              {p.bio}
            </p>
          )}

          {isEmpty && (
            <div className="mt-5 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Your profile is incomplete</p>
                <p className="text-amber-700 mt-0.5">
                  Add your department, bio, and skills so students or mentors can discover your profile across campus.{' '}
                  <Link to="/profile/edit" className="font-bold underline text-amber-900">
                    Complete your profile now →
                  </Link>
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Skills */}
        {(p.skills?.length ?? 0) > 0 && (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs mb-4">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Skills & Expertise</h3>
            <div className="flex flex-wrap gap-2">
              {p.skills!.map((s) => (
                <span key={s} className="px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-100 text-indigo-700 text-xs font-bold">
                  {s}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Academic Interests */}
        {(p.academicInterests?.length ?? 0) > 0 && (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs mb-4">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Academic Interests</h3>
            <div className="flex flex-wrap gap-2">
              {p.academicInterests!.map((i) => (
                <span key={i} className="px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-100 text-teal-700 text-xs font-bold">
                  {i}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Career Interests */}
        {(p.careerInterests?.length ?? 0) > 0 && (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs mb-4">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Career Aspirations</h3>
            <div className="flex flex-wrap gap-2">
              {p.careerInterests!.map((i) => (
                <span key={i} className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
                  {i}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Mentorship Goals */}
        {p.mentorshipGoals && (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs mb-4">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Mentorship Goals</h3>
            <p className="text-slate-700 text-xs sm:text-sm leading-relaxed">{p.mentorshipGoals}</p>
          </div>
        )}

        {/* Links */}
        {(safeLinkedIn || safeGithub) && (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs mb-4">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Professional Profiles</h3>
            <div className="flex gap-4 flex-wrap">
              {safeLinkedIn && (
                <a
                  href={safeLinkedIn}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-bold transition"
                >
                  <Globe className="w-3.5 h-3.5 text-indigo-600" />
                  <span>LinkedIn Profile</span>
                  <ExternalLink className="w-3 h-3 text-slate-400" />
                </a>
              )}
              {safeGithub && (
                <a
                  href={safeGithub}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-bold transition"
                >
                  <Globe className="w-3.5 h-3.5 text-slate-800" />
                  <span>GitHub Profile</span>
                  <ExternalLink className="w-3 h-3 text-slate-400" />
                </a>
              )}
            </div>
          </div>
        )}

        {/* Privacy, Safety & Blocking Controls */}
        <section className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs space-y-5 mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">Privacy & Safety Controls</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Your email stays hidden from mentor listings, chat partners, and booking cards.
              </p>
            </div>
            <Link to="/legal" className="text-xs font-bold text-indigo-600 hover:underline">
              Privacy & Guidelines →
            </Link>
          </div>

          {safetyMsg && (
            <p className="text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-100 rounded-xl px-3.5 py-2">
              {safetyMsg}
            </p>
          )}

          <div>
            <h4 className="text-xs font-bold text-slate-700 mb-2 flex items-center gap-1.5">
              <Ban className="w-3.5 h-3.5 text-slate-500" />
              <span>Blocked Accounts ({blockedUsers.length})</span>
            </h4>
            {blockedUsers.length === 0 ? (
              <p className="text-xs text-slate-400">You have not blocked any accounts.</p>
            ) : (
              <div className="space-y-2">
                {blockedUsers.map((entry) =>
                  entry.blockedId ? (
                    <div
                      key={entry._id}
                      className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200/70"
                    >
                      <div>
                        <span className="text-xs font-bold text-slate-800">{entry.blockedId.name}</span>
                        <span className="ml-2 text-[10px] font-bold uppercase text-slate-400">
                          {entry.blockedId.role}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleUnblock(entry.blockedId!._id)}
                        className="px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition"
                      >
                        Unblock
                      </button>
                    </div>
                  ) : null
                )}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                <span>Account Deletion Request</span>
              </h4>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {deletionRequest?.status === 'PENDING'
                  ? `Pending administrative deletion review (submitted ${new Date(deletionRequest.requestedAt).toLocaleDateString()}).`
                  : 'Request account deactivation & deletion under our pilot data-retention policy.'}
              </p>
            </div>
            {deletionRequest?.status === 'PENDING' ? (
              <button
                type="button"
                onClick={() => void handleCancelDeletion()}
                className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 shrink-0 transition"
              >
                Cancel Deletion Request
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setDeletionConfirmOpen(true)}
                className="px-4 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-bold text-rose-700 shrink-0 transition"
              >
                Request Account Deletion
              </button>
            )}
          </div>
        </section>
      </main>

      <ConfirmDialog
        open={deletionConfirmOpen}
        title="Request Account Deletion?"
        message="This records an official account deletion request for platform administrators to process while preserving integrity-critical audit logs."
        confirmLabel="Submit Deletion Request"
        variant="danger"
        onConfirm={() => void handleRequestDeletion()}
        onCancel={() => setDeletionConfirmOpen(false)}
      />
    </div>
  )
}

