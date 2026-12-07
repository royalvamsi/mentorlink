import 'dotenv/config'
import { createServer } from 'http'
import mongoose from 'mongoose'
import { env, validateProductionIntegrations } from './config/env'
import { connectDB } from './config/db'
import app from './app'
import { initSocket } from './socket/socketHandler'

async function main(): Promise<void> {
  validateProductionIntegrations(env)
  await connectDB()

  const httpServer = createServer(app)
  initSocket(httpServer)

  const server = httpServer.listen(env.PORT, () => {
    console.log(
      `[Server] MentorLink API running in ${env.NODE_ENV} mode on port ${env.PORT}`
    )
  })

  // ─── Graceful Shutdown ──────────────────────────────────────────────────────
  let isShuttingDown = false

  const gracefulShutdown = (signal: string) => {
    if (isShuttingDown) return
    isShuttingDown = true
    console.log(`[Server] ${signal} signal received: closing HTTP server gracefully...`)

    // Force close if clean teardown takes longer than 10 seconds
    const forceTimeout = setTimeout(() => {
      console.error('[Server] Graceful shutdown timed out (10s). Forcing termination.')
      process.exit(1)
    }, 10_000)
    forceTimeout.unref()

    server.close(async () => {
      console.log('[Server] HTTP and WebSocket server closed.')
      try {
        await mongoose.connection.close(false)
        console.log('[Server] MongoDB connection closed cleanly.')
        process.exit(0)
      } catch (err) {
        console.error('[Server] Error closing database connection:', err)
        process.exit(1)
      }
    })
  }

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
  process.on('SIGINT', () => gracefulShutdown('SIGINT'))
}

main().catch((err) => {
  console.error('[Server] Fatal startup error:', err)
  process.exit(1)
})
