import { Request, Response, NextFunction } from 'express'
import { UserRole } from '../types/auth.types'
import { Permission, hasPermission } from '../types/rbac.types'

/**
 * authorizeRoles
 *
 * Role-based access control middleware factory.
 * Must be used AFTER verifyToken (which populates req.user).
 *
 * Usage:
 *   router.post('/availability', verifyToken, authorizeRoles('SENIOR', 'ALUMNI', 'ADMIN'), handler)
 *
 * @param roles - One or more roles permitted to access the route.
 */
export function authorizeRoles(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    // verifyToken must run first — req.user will be undefined if it didn't
    if (!req.user) {
      res
        .status(401)
        .json({ status: 'error', message: 'Authentication required' })
      return
    }

    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        status: 'error',
        message: 'You do not have permission to access this resource',
      })
      return
    }

    next()
  }
}

/**
 * requirePermission
 *
 * Permission-based access control middleware factory.
 * Evaluates the authenticated user's role against the permissions matrix.
 * Must be used AFTER verifyToken.
 *
 * Usage:
 *   router.post('/availability', verifyToken, requirePermission('AVAILABILITY_MANAGE'), handler)
 *
 * @param permission - Granular permission required for access.
 */
export function requirePermission(permission: Permission) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res
        .status(401)
        .json({ status: 'error', message: 'Authentication required' })
      return
    }

    if (!hasPermission(req.user.role, permission)) {
      res.status(403).json({
        status: 'error',
        message: 'You do not have permission to access this resource',
      })
      return
    }

    next()
  }
}

