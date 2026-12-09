import { Router, Request, Response } from 'express'
import mongoose from 'mongoose'
import { supportsTransactions } from '../utils/dbTransaction'

const router = Router()

/**
 * GET /api/health
 * Lightweight liveness probe without internal configuration or secrets.
 */
router.get('/', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    service: 'MentorLink API',
    timestamp: new Date().toISOString(),
  })
})

/**
 * GET /api/health/ready
 * Readiness probe checking MongoDB connectivity without leaking connection URIs/hostnames.
 */
router.get('/ready', (_req: Request, res: Response) => {
  const dbReady = mongoose.connection.readyState === 1
  const txCapable = dbReady && supportsTransactions()
  const isProd = process.env['NODE_ENV'] === 'production'
  const ready = dbReady && (!isProd || txCapable)

  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    database: dbReady ? 'connected' : 'disconnected',
    transactions: txCapable ? 'supported' : 'unsupported',
    timestamp: new Date().toISOString(),
  })
})

export default router
