import { useAuth } from '../context/AuthContext'
import type { UserRole } from '../types/auth'

// ─── RBAC Permissions Matrix (mirrors backend rbac.types.ts) ─────────────────

const ROLE_PERMISSIONS: Record<UserRole, readonly string[]> = {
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

  ADMIN: [
    'AVAILABILITY_MANAGE',
    'BOOKING_CREATE',
    'BOOKING_MANAGE_OWN',
    'BOOKING_OVERRIDE',
    'MENTORSHIP_RECEIVE_REQUEST',
    'MENTORSHIP_SEND_REQUEST',
    'MENTORSHIP_ACCEPT_REJECT',
    'MENTORSHIP_INCOMING_VIEW',
    'FORUM_POST_CREATE',
    'FORUM_MODERATE',
    'FILE_DELETE_ANY',
    'FILE_AUDIT_VIEW',
    'ADMIN_ACCESS',
    'USER_ROLE_MANAGE',
    'VIEW_SYSTEM_METRICS',
  ],
}

export type Permission = typeof ROLE_PERMISSIONS[UserRole][number]

/**
 * usePermission
 *
 * React hook that checks whether the currently logged-in user has a specific
 * permission. Mirrors the backend RBAC matrix so that UI elements can be
 * shown/hidden according to the same rules enforced on the server.
 *
 * Returns `false` if the user is not authenticated.
 *
 * @example
 * const canManageAvailability = usePermission('AVAILABILITY_MANAGE')
 * {canManageAvailability && <AddAvailabilityButton />}
 */
export function usePermission(permission: Permission): boolean {
  const { user } = useAuth()
  if (!user) return false
  return ROLE_PERMISSIONS[user.role]?.includes(permission) ?? false
}

/**
 * useHasAnyRole
 *
 * Returns true if the current user has at least one of the specified roles.
 * Useful for hiding nav items or sections from specific roles.
 *
 * @example
 * const isMentor = useHasAnyRole('SENIOR', 'ALUMNI', 'ADMIN')
 */
export function useHasAnyRole(...roles: UserRole[]): boolean {
  const { user } = useAuth()
  if (!user) return false
  return roles.includes(user.role)
}
