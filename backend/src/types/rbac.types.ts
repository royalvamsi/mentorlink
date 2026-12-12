import { UserRole } from './auth.types'

/**
 * Granular application permissions for MentorLink.
 * Enables permission-based authorization alongside role-based checks.
 */
export const PERMISSIONS = [
  // Scheduling & Availability
  'AVAILABILITY_MANAGE',
  'BOOKING_CREATE',
  'BOOKING_MANAGE_OWN',
  'BOOKING_OVERRIDE',

  // Mentorship Network
  'MENTORSHIP_RECEIVE_REQUEST',
  'MENTORSHIP_SEND_REQUEST',
  'MENTORSHIP_ACCEPT_REJECT',
  'MENTORSHIP_INCOMING_VIEW',
  'MENTORSHIP_END_ANY',

  // Content Moderation
  'FORUM_POST_CREATE',
  'FORUM_MODERATE',
  'FILE_DELETE_ANY',
  'FILE_AUDIT_VIEW',

  // Platform Administration
  'ADMIN_ACCESS',
  'USER_ROLE_MANAGE',
  'VIEW_SYSTEM_METRICS',
] as const

export type Permission = (typeof PERMISSIONS)[number]

/**
 * Role to Permissions Matrix defining access rights per role.
 */
export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  JUNIOR: [
    'BOOKING_CREATE',
    'BOOKING_MANAGE_OWN',
    'MENTORSHIP_SEND_REQUEST',
    'FORUM_POST_CREATE',
  ],

  SENIOR: [
    'AVAILABILITY_MANAGE',
    'BOOKING_CREATE',
    'BOOKING_MANAGE_OWN',
    'MENTORSHIP_RECEIVE_REQUEST',
    'MENTORSHIP_SEND_REQUEST',
    'MENTORSHIP_ACCEPT_REJECT',
    'MENTORSHIP_INCOMING_VIEW',
    'FORUM_POST_CREATE',
  ],

  ALUMNI: [
    'AVAILABILITY_MANAGE',
    'BOOKING_CREATE',
    'BOOKING_MANAGE_OWN',
    'MENTORSHIP_RECEIVE_REQUEST',
    'MENTORSHIP_SEND_REQUEST',
    'MENTORSHIP_ACCEPT_REJECT',
    'MENTORSHIP_INCOMING_VIEW',
    'FORUM_POST_CREATE',
  ],

  /**
   * ADMIN holds platform governance and moderation capabilities.
   * Admin privileges intentionally do NOT imply mentor or mentee eligibility.
   */
  ADMIN: [
    'BOOKING_OVERRIDE',
    'MENTORSHIP_END_ANY',
    'FORUM_POST_CREATE',
    'FORUM_MODERATE',
    'FILE_DELETE_ANY',
    'FILE_AUDIT_VIEW',
    'ADMIN_ACCESS',
    'USER_ROLE_MANAGE',
    'VIEW_SYSTEM_METRICS',
  ],
}

/**
 * Checks whether a given role possesses a specific permission.
 */
export function hasPermission(role: UserRole, permission: Permission): boolean {
  const permissions = ROLE_PERMISSIONS[role]
  return permissions ? permissions.includes(permission) : false
}
