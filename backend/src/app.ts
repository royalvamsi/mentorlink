import express, { Application, Request, Response, NextFunction } from 'express'
import cors from 'cors'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import multer from 'multer'
import { env } from './config/env'
import { isOriginAllowed } from './config/cors'
import healthRoutes from './routes/healthRoutes'
import authRoutes from './routes/authRoutes'
import profileRoutes from './routes/profileRoutes'
import mentorRoutes from './routes/mentorRoutes'
import mentorshipRoutes from './routes/mentorshipRoutes'
import chatRoutes from './routes/chatRoutes'
import schedulingRoutes from './routes/schedulingRoutes'
import feedbackRoutes from './routes/feedbackRoutes'
import fileRoutes from './routes/fileRoutes'
import forumRoutes from './routes/forumRoutes'
import goalRoutes from './routes/goalRoutes'
import notificationRoutes from './routes/notificationRoutes'
import adminRoutes from './routes/adminRoutes'
import matchingRoutes from './routes/matchingRoutes'
import searchRoutes from './routes/searchRoutes'
import blockRoutes from './routes/blockRoutes'
import { AppError } from './utils/AppError'
import { logger } from './utils/logger'
import { recordHttpMetric } from './utils/telemetry'
import { requestIdMiddleware } from './middleware/requestId'
import { docsRouter } from './docs/openapi'

const app: Application = express()

// ─── Reverse Proxy Trust ──────────────────────────────────────────────────────
app.set('trust proxy', env.TRUST_PROXY)

// ─── Request Tracing (Correlation ID & Latency Telemetry) ─────────────────────
app.use(requestIdMiddleware)
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now()
  res.on('finish', () => {
    recordHttpMetric(res.statusCode, Date.now() - start)
  })
  next()
})

// ─── Security Headers (Helmet) ────────────────────────────────────────────────
app.use(
  helmet({
    crossOriginEmbedderPolicy: false, // Allow Socket.io
    contentSecurityPolicy: env.NODE_ENV === 'production' ? undefined : false,
  })
)

// ─── CORS ─────────────────────────────────────────────────────────────────────
app.use(
  cors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) {
        callback(null, true)
      } else {
        callback(null, false)
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'X-Requested-With', 'X-CSRF-Token'],
  })
)

// ─── Body Parsers ─────────────────────────────────────────────────────────────
// JSON limit is 2mb (file uploads go through multipart, not JSON)
app.use(express.json({ limit: '2mb' }))
app.use(express.urlencoded({ extended: true, limit: '2mb' }))

// ─── Unthrottled Liveness Health Probe ────────────────────────────────────────
app.use('/api/health', healthRoutes)

// ─── Rate Limiting ────────────────────────────────────────────────────────────

/** Strict limiter for credential & recovery endpoints — prevent brute-force */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  max: env.NODE_ENV === 'production' ? 20 : 500,
  standardHeaders: true,
  legacyHeaders: false,
  message: { status: 'error', message: 'Too many requests, please try again later' },
})

/** General API limiter */
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { status: 'error', message: 'Too many requests, please try again later' },
})

app.use('/api/auth/login', authLimiter)
app.use('/api/auth/register', authLimiter)
app.use('/api/auth/forgot-password', authLimiter)
app.use('/api/auth/reset-password', authLimiter)
app.use('/api/', apiLimiter)

// ─── Routes ──────────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes)
app.use('/api/profile', profileRoutes)
app.use('/api/mentors', mentorRoutes)
app.use('/api/mentorships', mentorshipRoutes)
app.use('/api/chat', chatRoutes)
app.use('/api/scheduling', schedulingRoutes)
app.use('/api/feedback', feedbackRoutes)
app.use('/api/files', fileRoutes)
app.use('/api/forum', forumRoutes)
app.use('/api/goals', goalRoutes)
app.use('/api/notifications', notificationRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/matching', matchingRoutes)
app.use('/api/search', searchRoutes)
app.use('/api/blocks', blockRoutes)

if (env.ENABLE_API_DOCS) {
  app.use('/api/docs', docsRouter)
}

function defaultErrorCode(statusCode: number): string {
  switch (statusCode) {
    case 400:
      return 'BAD_REQUEST'
    case 401:
      return 'UNAUTHORIZED'
    case 403:
      return 'FORBIDDEN'
    case 404:
      return 'NOT_FOUND'
    case 409:
      return 'CONFLICT'
    case 413:
      return 'PAYLOAD_TOO_LARGE'
    case 429:
      return 'RATE_LIMITED'
    case 502:
      return 'BAD_GATEWAY'
    case 503:
      return 'SERVICE_UNAVAILABLE'
    default:
      return 'REQUEST_ERROR'
  }
}

// ─── 404 Handler ─────────────────────────────────────────────────────────────
app.use((req: Request, res: Response) => {
  res.status(404).json({
    status: 'error',
    code: 'NOT_FOUND',
    message: 'Route not found',
    requestId: req.id,
  })
})

// ─── Global Error Handler ────────────────────────────────────────────────────
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  const requestId = req.id

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      status: 'error',
      code: err.code || defaultErrorCode(err.statusCode),
      message: err.message,
      requestId,
    })
    return
  }

  // Handle malformed JSON request bodies
  if (
    err instanceof SyntaxError &&
    'status' in err &&
    (err as { status?: number }).status === 400
  ) {
    res.status(400).json({
      status: 'error',
      code: 'INVALID_JSON',
      message: 'Malformed JSON request body',
      requestId,
    })
    return
  }

  // Handle Mongoose cast errors (invalid ObjectId)
  if (err && typeof err === 'object' && 'name' in err && err.name === 'CastError') {
    res.status(400).json({
      status: 'error',
      code: 'INVALID_ID',
      message: 'Invalid identifier format',
      requestId,
    })
    return
  }

  // Handle Mongoose validation errors
  if (err && typeof err === 'object' && 'name' in err && err.name === 'ValidationError') {
    const firstMsg =
      'message' in err && typeof err.message === 'string'
        ? err.message
        : 'Validation failed'
    res.status(400).json({
      status: 'error',
      code: 'VALIDATION_ERROR',
      message: env.NODE_ENV === 'production' ? 'Invalid request data' : firstMsg,
      requestId,
    })
    return
  }

  // Handle MongoDB duplicate key errors
  if (err && typeof err === 'object' && 'code' in err && (err as { code?: number }).code === 11000) {
    res.status(409).json({
      status: 'error',
      code: 'DUPLICATE_RESOURCE',
      message: 'Resource already exists',
      requestId,
    })
    return
  }

  // Handle Multer upload errors
  if (err instanceof multer.MulterError) {
    const statusCode = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400
    res.status(statusCode).json({
      status: 'error',
      code: err.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR',
      message: err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds maximum allowed size (10 MB)' : err.message,
      requestId,
    })
    return
  }

  // Handle upload fileFilter rejections
  if (err instanceof Error && err.message.startsWith("File type '")) {
    res.status(400).json({
      status: 'error',
      code: 'UNSUPPORTED_FILE_TYPE',
      message: err.message,
      requestId,
    })
    return
  }

  // Handle transient MongoDB/external service availability failures
  const errName = err && typeof err === 'object' && 'name' in err ? String(err.name) : ''
  if (
    errName === 'MongoNetworkError' ||
    errName === 'MongoServerSelectionError' ||
    errName === 'MongoTimeoutError'
  ) {
    logger.error('Database availability error', {
      requestId,
      method: req.method,
      path: req.path,
      errorName: errName,
    })
    res.status(503).json({
      status: 'error',
      code: 'SERVICE_UNAVAILABLE',
      message: 'Database service temporarily unavailable. Please retry shortly.',
      requestId,
    })
    return
  }

  logger.error('Unhandled request error', {
    requestId,
    method: req.method,
    path: req.path,
    error: err,
  })
  res.status(500).json({
    status: 'error',
    code: 'INTERNAL_ERROR',
    message:
      env.NODE_ENV === 'production'
        ? 'Internal server error'
        : err instanceof Error
          ? err.message
          : 'Unknown error',
    requestId,
  })
})

export default app
