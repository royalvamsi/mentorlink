import Profile, { IProfile } from '../models/Profile'
import User from '../models/User'
import { ProfileData, PublicProfile } from '../types/profile.types'
import { Types } from 'mongoose'
import { AppError } from '../utils/AppError'
import { normalizeSafeHttpUrl } from '../utils/urlValidator'
import { evictMatchingCache } from './matching.service'

export class ProfileServiceError extends AppError {
  constructor(statusCode: number, message: string) {
    super(statusCode, message)
    this.name = 'ProfileServiceError'
  }
}

function assertOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') {
    throw new ProfileServiceError(400, `${field} must be a string`)
  }
  return value.trim()
}

function assertOptionalStringArray(
  value: unknown,
  field: string,
  maxItems: number
): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    throw new ProfileServiceError(400, `${field} must be an array of strings`)
  }
  const cleaned: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new ProfileServiceError(400, `${field} entries must be strings`)
    }
    const trimmed = item.trim()
    if (trimmed) cleaned.push(trimmed)
    if (cleaned.length >= maxItems) break
  }
  return cleaned
}

function assertOptionalSafeUrl(value: unknown, field: string): string | undefined {
  const str = assertOptionalString(value, field)
  if (str === undefined) return undefined
  try {
    return normalizeSafeHttpUrl(str, field)
  } catch (err) {
    throw new ProfileServiceError(400, err instanceof Error ? err.message : `Invalid ${field}`)
  }
}

function sanitize(data: ProfileData): Partial<IProfile> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ProfileServiceError(400, 'Invalid profile payload')
  }

  const cleaned: Partial<IProfile> = {}
  const avatarUrl = assertOptionalSafeUrl(data.avatarUrl, 'avatarUrl')
  if (avatarUrl !== undefined) cleaned.avatarUrl = avatarUrl

  const department = assertOptionalString(data.department, 'department')
  if (department !== undefined) cleaned.department = department

  const year = assertOptionalString(data.year, 'year')
  if (year !== undefined) cleaned.year = year

  const bio = assertOptionalString(data.bio, 'bio')
  if (bio !== undefined) cleaned.bio = bio

  const skills = assertOptionalStringArray(data.skills, 'skills', 20)
  if (skills !== undefined) cleaned.skills = skills

  const academicInterests = assertOptionalStringArray(data.academicInterests, 'academicInterests', 15)
  if (academicInterests !== undefined) cleaned.academicInterests = academicInterests

  const careerInterests = assertOptionalStringArray(data.careerInterests, 'careerInterests', 15)
  if (careerInterests !== undefined) cleaned.careerInterests = careerInterests

  const mentorshipGoals = assertOptionalString(data.mentorshipGoals, 'mentorshipGoals')
  if (mentorshipGoals !== undefined) cleaned.mentorshipGoals = mentorshipGoals

  const availabilityNote = assertOptionalString(data.availabilityNote, 'availabilityNote')
  if (availabilityNote !== undefined) cleaned.availabilityNote = availabilityNote

  const linkedIn = assertOptionalSafeUrl(data.linkedIn, 'linkedIn')
  if (linkedIn !== undefined) cleaned.linkedIn = linkedIn

  const github = assertOptionalSafeUrl(data.github, 'github')
  if (github !== undefined) cleaned.github = github

  return cleaned
}

export async function getMyProfile(userId: string): Promise<PublicProfile> {
  if (!Types.ObjectId.isValid(userId)) {
    throw new ProfileServiceError(400, 'Invalid user ID')
  }
  const user = await User.findById(userId)
  if (!user) throw new ProfileServiceError(404, 'User not found')

  let profile = await Profile.findOne({ userId: new Types.ObjectId(userId) })
  if (!profile) {
    profile = await Profile.create({
      userId: new Types.ObjectId(userId),
      skills: [],
      academicInterests: [],
      careerInterests: [],
    })
  }

  return {
    userId,
    name: user.name,
    email: user.email,
    role: user.role,
    profile: profile.toObject(),
  }
}

export async function updateMyProfile(userId: string, data: ProfileData): Promise<PublicProfile> {
  if (!Types.ObjectId.isValid(userId)) {
    throw new ProfileServiceError(400, 'Invalid user ID')
  }
  const user = await User.findById(userId)
  if (!user) throw new ProfileServiceError(404, 'User not found')

  const cleaned = sanitize(data)
  const profile = await Profile.findOneAndUpdate(
    { userId: new Types.ObjectId(userId) },
    { $set: cleaned },
    { new: true, upsert: true, runValidators: true }
  )

  // Invalidate cached match recommendations (mentor skills/interests or mentee goals may have changed)
  evictMatchingCache()

  return {
    userId,
    name: user.name,
    email: user.email,
    role: user.role,
    profile: profile!.toObject(),
  }
}

export async function getPublicProfile(targetUserId: string): Promise<PublicProfile> {
  if (!Types.ObjectId.isValid(targetUserId)) {
    throw new ProfileServiceError(400, 'Invalid user ID')
  }
  const user = await User.findById(targetUserId)
  if (!user || user.isActive === false) {
    throw new ProfileServiceError(404, 'User not found')
  }

  const profile = await Profile.findOne({ userId: new Types.ObjectId(targetUserId) })

  return {
    userId: targetUserId,
    name: user.name,
    email: user.email,
    role: user.role,
    profile: profile ? profile.toObject() : { skills: [], academicInterests: [], careerInterests: [] },
  }
}
