/**
 * Smart Mentor Matching Service
 *
 * Deterministic, factor-weighted matching with transparent score breakdown:
 *   - Skills overlap (Jaccard):              35%
 *   - Academic interests overlap (Jaccard):  25%
 *   - Career interests overlap (Jaccard):    25%
 *   - Mentorship goals keyword overlap:      10%
 *   - Upcoming open availability presence:    5%
 */

import Profile from '../models/Profile'
import User from '../models/User'
import Availability from '../models/Availability'
import Feedback from '../models/Feedback'
import { Types } from 'mongoose'
import { AppError } from '../utils/AppError'
import { getBlockedUserIds } from './block.service'

export interface MatchFactor {
  name: string
  score: number // 0–100
  label: string // human-readable explanation
}

export interface MentorMatch {
  mentorId: string
  name: string
  role: string
  score: number // 0–100 overall
  factors: MatchFactor[]
  averageRating?: number | null
  reviewCount?: number
  openSlotsCount?: number
  profile: {
    department?: string
    year?: string
    bio?: string
    skills: string[]
    academicInterests: string[]
    careerInterests: string[]
    avatarUrl?: string
  }
}

// Jaccard similarity between two string arrays (case-insensitive)
function jaccard(a: string[], b: string[]): number {
  if (!a.length && !b.length) return 0
  const setA = new Set(a.map((s) => s.toLowerCase()))
  const setB = new Set(b.map((s) => s.toLowerCase()))
  const intersection = [...setA].filter((x) => setB.has(x)).length
  const union = new Set([...setA, ...setB]).size
  return union === 0 ? 0 : intersection / union
}

// Keyword overlap for free-text fields
function textOverlap(a = '', b = ''): number {
  const words = (s: string) => new Set(s.toLowerCase().split(/\W+/).filter((w) => w.length > 3))
  const wa = words(a),
    wb = words(b)
  if (!wa.size && !wb.size) return 0
  const intersection = [...wa].filter((w) => wb.has(w)).length
  return Math.min(1, intersection / Math.max(wa.size, wb.size))
}

const WEIGHTS = {
  skills: 0.35,
  academicInterests: 0.25,
  careerInterests: 0.25,
  goals: 0.10,
  availability: 0.05,
}

// Bounded in-memory LRU recommendation cache (1 minute TTL per mentee, max 500 entries)
interface CacheEntry {
  matches: MentorMatch[]
  expiresAt: number
}
const matchingCache = new Map<string, CacheEntry>()
const MATCH_CACHE_TTL_MS = 60_000
const MAX_MATCH_CACHE_ENTRIES = 500

export function getMatchingCacheSize(): number {
  return matchingCache.size
}

export function evictMatchingCache(menteeId?: string): void {
  if (menteeId) {
    matchingCache.delete(menteeId)
  } else {
    matchingCache.clear()
  }
}

function setBoundedMatchingCache(menteeId: string, entry: CacheEntry): void {
  const now = Date.now()
  if (matchingCache.size >= MAX_MATCH_CACHE_ENTRIES) {
    for (const [k, v] of matchingCache.entries()) {
      if (v.expiresAt <= now) matchingCache.delete(k)
    }
    while (matchingCache.size >= MAX_MATCH_CACHE_ENTRIES) {
      const oldestKey = matchingCache.keys().next().value
      if (!oldestKey) break
      matchingCache.delete(oldestKey)
    }
  }
  matchingCache.delete(menteeId)
  matchingCache.set(menteeId, entry)
}

export async function getMatchedMentors(menteeId: string, limit = 10): Promise<MentorMatch[]> {
  if (!Types.ObjectId.isValid(menteeId)) {
    throw new AppError(400, 'Invalid user ID', true, 'INVALID_ID')
  }
  const safeLimit =
    Number.isFinite(limit) && limit >= 1 ? Math.min(20, Math.floor(limit)) : 10

  const nowMs = Date.now()
  const cached = matchingCache.get(menteeId)
  if (cached && cached.expiresAt > nowMs) {
    // Refresh LRU position on hit
    matchingCache.delete(menteeId)
    matchingCache.set(menteeId, cached)
    return cached.matches.slice(0, safeLimit)
  }

  const menteeProfile = await Profile.findOne({ userId: new Types.ObjectId(menteeId) }).lean()
  const blockedIds = await getBlockedUserIds(menteeId)
  const excludedObjectIds = [
    new Types.ObjectId(menteeId),
    ...Array.from(blockedIds)
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id)),
  ]

  // Strictly SENIOR/ALUMNI active mentors (ADMIN & blocked users excluded)
  const mentorUsers = await User.find({
    _id: { $nin: excludedObjectIds },
    role: { $in: ['SENIOR', 'ALUMNI'] },
    isActive: { $ne: false },
  })
    .select('name role')
    .sort({ createdAt: -1, _id: 1 })
    .limit(100)
    .lean()

  if (!mentorUsers.length) return []

  const mentorIds = mentorUsers.map((m) => m._id as Types.ObjectId)
  const now = new Date()
  const [mentorProfiles, slotRows, ratingRows] = await Promise.all([
    Profile.find({ userId: { $in: mentorIds } }).lean(),
    Availability.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { mentorId: { $in: mentorIds }, startTime: { $gte: now }, isBooked: false } },
      { $group: { _id: '$mentorId', count: { $sum: 1 } } },
    ]),
    Feedback.aggregate<{ _id: Types.ObjectId; avg: number; count: number }>([
      { $match: { revieweeId: { $in: mentorIds }, isPublic: { $ne: false } } },
      { $group: { _id: '$revieweeId', avg: { $avg: '$rating' }, count: { $sum: 1 } } },
    ]),
  ])

  const profileMap = new Map(mentorProfiles.map((p) => [p.userId.toString(), p]))
  const slotCountMap = new Map(slotRows.map((s) => [s._id.toString(), s.count]))
  const ratingMap = new Map(
    ratingRows.map((r) => [r._id.toString(), { avg: Math.round(r.avg * 10) / 10, count: r.count }])
  )

  const menteeSkills = menteeProfile?.skills ?? []
  const menteeAcademic = menteeProfile?.academicInterests ?? []
  const menteeCareer = menteeProfile?.careerInterests ?? []
  const menteeGoals = menteeProfile?.mentorshipGoals ?? ''

  const matches: MentorMatch[] = []

  for (const mentor of mentorUsers) {
    const mid = (mentor._id as Types.ObjectId).toString()
    const mp = profileMap.get(mid)
    const openSlotsCount = slotCountMap.get(mid) ?? 0
    const ratingInfo = ratingMap.get(mid)

    const skillScore = Math.round(jaccard(menteeSkills, mp?.skills ?? []) * 100)
    const academicScore = Math.round(jaccard(menteeAcademic, mp?.academicInterests ?? []) * 100)
    const careerScore = Math.round(jaccard(menteeCareer, mp?.careerInterests ?? []) * 100)
    const goalsScore = Math.round(textOverlap(menteeGoals, mp?.mentorshipGoals ?? '') * 100)
    const availScore = openSlotsCount > 0 ? 100 : 0

    const overall = Math.round(
      skillScore * WEIGHTS.skills +
        academicScore * WEIGHTS.academicInterests +
        careerScore * WEIGHTS.careerInterests +
        goalsScore * WEIGHTS.goals +
        availScore * WEIGHTS.availability
    )

    const factors: MatchFactor[] = [
      {
        name: 'skills',
        score: skillScore,
        label:
          skillScore >= 60
            ? 'Strong skill match'
            : skillScore >= 30
              ? 'Partial skill match'
              : 'Low skill overlap',
      },
      {
        name: 'academicInterests',
        score: academicScore,
        label: academicScore >= 50 ? 'Shared academic interests' : 'Different academic focus',
      },
      {
        name: 'careerInterests',
        score: careerScore,
        label: careerScore >= 50 ? 'Aligned career goals' : 'Different career trajectory',
      },
      {
        name: 'goals',
        score: goalsScore,
        label: goalsScore >= 40 ? 'Compatible mentorship goals' : 'Varied mentorship goals',
      },
      {
        name: 'availability',
        score: availScore,
        label: availScore > 0 ? 'Available for sessions' : 'No upcoming availability',
      },
    ]

    matches.push({
      mentorId: mid,
      name: mentor.name,
      role: mentor.role,
      score: overall,
      factors,
      averageRating: ratingInfo ? ratingInfo.avg : null,
      reviewCount: ratingInfo ? ratingInfo.count : 0,
      openSlotsCount,
      profile: {
        department: mp?.department,
        year: mp?.year,
        bio: mp?.bio,
        skills: mp?.skills ?? [],
        academicInterests: mp?.academicInterests ?? [],
        careerInterests: mp?.careerInterests ?? [],
        avatarUrl: mp?.avatarUrl,
      },
    })
  }

  // Deterministic ordering with stable alphabetical & ID tie-breakers
  const sorted = matches.sort(
    (a, b) =>
      b.score - a.score ||
      a.name.localeCompare(b.name) ||
      a.mentorId.localeCompare(b.mentorId)
  )
  setBoundedMatchingCache(menteeId, {
    matches: sorted,
    expiresAt: Date.now() + MATCH_CACHE_TTL_MS,
  })

  return sorted.slice(0, safeLimit)
}
