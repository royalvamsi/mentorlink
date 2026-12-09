import Profile from '../models/Profile'
import User from '../models/User'
import Feedback from '../models/Feedback'
import Availability from '../models/Availability'
import { Types } from 'mongoose'
import { AppError } from '../utils/AppError'
import { getBlockedUserIds, isBlockedBetween } from './block.service'

export interface MentorFilter {
  search?: string
  skills?: string[]
  department?: string
  role?: string
  page?: number
  limit?: number
  viewerId?: string
}

export interface MentorListing {
  userId: string
  name: string
  role: string
  averageRating: number | null
  reviewCount: number
  openSlotsCount: number
  profile: {
    avatarUrl?: string
    department?: string
    year?: string
    bio?: string
    skills: string[]
    academicInterests: string[]
    careerInterests: string[]
    availabilityNote?: string
    linkedIn?: string
    github?: string
  }
}

/** Escape all regex special chars to prevent ReDoS injection */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function getMentorStatsMap(mentorObjectIds: Types.ObjectId[]) {
  if (!mentorObjectIds.length) {
    return {
      ratingsMap: new Map<string, { avg: number; count: number }>(),
      slotsMap: new Map<string, number>(),
    }
  }

  const now = new Date()
  const [ratingRows, slotRows] = await Promise.all([
    Feedback.aggregate<{ _id: Types.ObjectId; avg: number; count: number }>([
      { $match: { revieweeId: { $in: mentorObjectIds }, isPublic: { $ne: false } } },
      {
        $group: {
          _id: '$revieweeId',
          avg: { $avg: '$rating' },
          count: { $sum: 1 },
        },
      },
    ]),
    Availability.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { mentorId: { $in: mentorObjectIds }, isBooked: false, startTime: { $gte: now } } },
      { $group: { _id: '$mentorId', count: { $sum: 1 } } },
    ]),
  ])

  const ratingsMap = new Map(
    ratingRows.map((r) => [r._id.toString(), { avg: Math.round(r.avg * 10) / 10, count: r.count }])
  )
  const slotsMap = new Map(slotRows.map((s) => [s._id.toString(), s.count]))
  return { ratingsMap, slotsMap }
}

export async function getMentors(
  filter: MentorFilter
): Promise<{ mentors: MentorListing[]; total: number; page: number; totalPages: number }> {
  const page = Number.isFinite(filter.page) && (filter.page ?? 0) >= 1 ? Math.floor(filter.page!) : 1
  const limit =
    Number.isFinite(filter.limit) && (filter.limit ?? 0) >= 1
      ? Math.min(20, Math.floor(filter.limit!))
      : 12
  const skip = (page - 1) * limit

  let allowedRoles: ('SENIOR' | 'ALUMNI')[] = ['SENIOR', 'ALUMNI']
  if (filter.role && filter.role !== 'ALL') {
    const upper = filter.role.trim().toUpperCase()
    if (upper !== 'SENIOR' && upper !== 'ALUMNI') {
      throw new AppError(400, 'Role filter must be SENIOR or ALUMNI')
    }
    allowedRoles = [upper]
  }

  const blockedIds = filter.viewerId ? await getBlockedUserIds(filter.viewerId) : new Set<string>()
  const excludedObjectIds = Array.from(blockedIds)
    .filter((id) => Types.ObjectId.isValid(id))
    .map((id) => new Types.ObjectId(id))

  const userQuery: Record<string, unknown> = {
    role: { $in: allowedRoles },
    isActive: { $ne: false },
    ...(excludedObjectIds.length > 0 ? { _id: { $nin: excludedObjectIds } } : {}),
  }
  if (filter.search && typeof filter.search === 'string' && filter.search.trim()) {
    const safeSearch = escapeRegex(filter.search.trim().slice(0, 100))
    const regex = new RegExp(safeSearch, 'i')
    userQuery['name'] = regex
  }

  const eligibleUsers = await User.find(userQuery)
    .select('_id name role createdAt')
    .sort({ createdAt: -1, _id: 1 })
    .lean()

  if (!eligibleUsers.length) {
    return { mentors: [], total: 0, page, totalPages: 1 }
  }

  const eligibleIds = eligibleUsers.map((u) => u._id as Types.ObjectId)
  const cleanSkills = (filter.skills ?? []).map((s) => s.trim()).filter(Boolean)
  const hasProfileFilters = Boolean(
    (filter.department && filter.department.trim()) || cleanSkills.length > 0
  )

  let selectedUsers: typeof eligibleUsers
  let total: number
  let profileMap: Map<string, Record<string, unknown>>

  if (hasProfileFilters) {
    const profileQuery: Record<string, unknown> = { userId: { $in: eligibleIds } }
    if (filter.department && filter.department.trim()) {
      profileQuery['department'] = new RegExp(`^${escapeRegex(filter.department.trim())}$`, 'i')
    }
    if (cleanSkills.length > 0) {
      profileQuery['skills'] = {
        $in: cleanSkills.map((s) => new RegExp(`^${escapeRegex(s)}$`, 'i')),
      }
    }

    const [matchingProfiles, count] = await Promise.all([
      Profile.find(profileQuery)
        .sort({ updatedAt: -1, userId: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Profile.countDocuments(profileQuery),
    ])
    total = count
    const userById = new Map(eligibleUsers.map((u) => [(u._id as Types.ObjectId).toString(), u]))
    selectedUsers = matchingProfiles
      .map((p) => userById.get(p.userId.toString()))
      .filter((u): u is (typeof eligibleUsers)[number] => Boolean(u))
    profileMap = new Map(
      matchingProfiles.map((p) => [p.userId.toString(), p as unknown as Record<string, unknown>])
    )
  } else {
    total = eligibleUsers.length
    selectedUsers = eligibleUsers.slice(skip, skip + limit)
    const selectedIds = selectedUsers.map((u) => u._id as Types.ObjectId)
    const profiles = await Profile.find({ userId: { $in: selectedIds } }).lean()
    profileMap = new Map(
      profiles.map((p) => [p.userId.toString(), p as unknown as Record<string, unknown>])
    )
  }

  const selectedObjectIds = selectedUsers.map((u) => u._id as Types.ObjectId)
  const { ratingsMap, slotsMap } = await getMentorStatsMap(selectedObjectIds)

  const mentors: MentorListing[] = selectedUsers.map((u) => {
    const uid = (u._id as Types.ObjectId).toString()
    const p = profileMap.get(uid)
    const ratingInfo = ratingsMap.get(uid)
    return {
      userId: uid,
      name: u.name,
      role: u.role,
      averageRating: ratingInfo ? ratingInfo.avg : null,
      reviewCount: ratingInfo ? ratingInfo.count : 0,
      openSlotsCount: slotsMap.get(uid) ?? 0,
      profile: {
        avatarUrl: p?.['avatarUrl'] as string | undefined,
        department: p?.['department'] as string | undefined,
        year: p?.['year'] as string | undefined,
        bio: p?.['bio'] as string | undefined,
        skills: (p?.['skills'] as string[] | undefined) ?? [],
        academicInterests: (p?.['academicInterests'] as string[] | undefined) ?? [],
        careerInterests: (p?.['careerInterests'] as string[] | undefined) ?? [],
        availabilityNote: p?.['availabilityNote'] as string | undefined,
        linkedIn: p?.['linkedIn'] as string | undefined,
        github: p?.['github'] as string | undefined,
      },
    }
  })

  return { mentors, total, page, totalPages: Math.max(1, Math.ceil(total / limit)) }
}

export async function getMentorById(userId: string, viewerId?: string): Promise<MentorListing> {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError(400, 'Invalid mentor ID', true, 'INVALID_ID')
  }
  if (viewerId && (await isBlockedBetween(viewerId, userId))) {
    throw new AppError(404, 'Mentor not found', true, 'NOT_FOUND')
  }
  const user = await User.findOne({
    _id: new Types.ObjectId(userId),
    role: { $in: ['SENIOR', 'ALUMNI'] },
    isActive: { $ne: false },
  })
    .select('_id name role')
    .lean()

  if (!user) {
    throw new AppError(404, 'Mentor not found', true, 'NOT_FOUND')
  }

  const [profile, stats] = await Promise.all([
    Profile.findOne({ userId: new Types.ObjectId(userId) }).lean(),
    getMentorStatsMap([new Types.ObjectId(userId)]),
  ])
  const ratingInfo = stats.ratingsMap.get(userId)

  return {
    userId,
    name: user.name,
    role: user.role,
    averageRating: ratingInfo ? ratingInfo.avg : null,
    reviewCount: ratingInfo ? ratingInfo.count : 0,
    openSlotsCount: stats.slotsMap.get(userId) ?? 0,
    profile: {
      avatarUrl: profile?.avatarUrl,
      department: profile?.department,
      year: profile?.year,
      bio: profile?.bio,
      skills: profile?.skills ?? [],
      academicInterests: profile?.academicInterests ?? [],
      careerInterests: profile?.careerInterests ?? [],
      availabilityNote: profile?.availabilityNote,
      linkedIn: profile?.linkedIn,
      github: profile?.github,
    },
  }
}
