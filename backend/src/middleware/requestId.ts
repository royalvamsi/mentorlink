import { Request, Response, NextFunction } from 'express'
import { randomUUID } from 'crypto'

declare global {
  namespace Express {
    interface Request {
      id?: string
    }
  }
}

/**
 * Injects a unique X-Request-Id correlation header onto every incoming request and outgoing response.
 */
export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const incomingId = req.header('x-request-id')
  const id = incomingId && incomingId.trim().length > 0 ? incomingId.trim() : randomUUID()

  req.id = id
  res.setHeader('X-Request-Id', id)
  next()
}
