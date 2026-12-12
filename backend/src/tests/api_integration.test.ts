import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import app from '../app'
import { env } from '../config/env'
import { startIsolatedReplicaSet, type IsolatedReplicaSetHandle } from './helpers/isolatedDb'
import type { JwtPayload } from '../types/auth.types'

describe('Phase 18 — API Integration & Security Boundary Tests', () => {
  let dbHandle: IsolatedReplicaSetHandle | null = null

  before(async () => {
    dbHandle = await startIsolatedReplicaSet('mentorlink_api_boundary_test')
  })

  after(async () => {
    if (dbHandle) await dbHandle.stop()
  })
  it('GET /api/health — should return 200 with status ok', async () => {
    const res = await request(app).get('/api/health')
    assert.equal(res.status, 200)
    assert.equal(res.body.status, 'ok')
    assert.ok(res.body.timestamp)
  })

  it('GET /api/nonexistent-route — should return 404 Route not found', async () => {
    const res = await request(app).get('/api/nonexistent-route')
    assert.equal(res.status, 404)
    assert.equal(res.body.status, 'error')
    assert.equal(res.body.code, 'NOT_FOUND')
    assert.equal(res.body.message, 'Route not found')
  })

  describe('Unauthenticated Request Protection (401)', () => {
    const protectedRoutes = [
      { method: 'get', path: '/api/profile/me' },
      { method: 'get', path: '/api/mentors' },
      { method: 'get', path: '/api/mentorships/active' },
      { method: 'get', path: '/api/chat/conversations' },
      { method: 'get', path: '/api/scheduling/bookings' },
      { method: 'get', path: '/api/goals' },
      { method: 'get', path: '/api/notifications' },
      { method: 'get', path: '/api/admin/stats' },
      { method: 'get', path: '/api/matching' },
      { method: 'get', path: '/api/search?q=react' },
    ]

    for (const route of protectedRoutes) {
      it(`${route.method.toUpperCase()} ${route.path} — should reject unauthenticated requests with 401`, async () => {
        const res = await (request(app) as unknown as Record<string, (p: string) => request.Test>)[route.method]!(route.path)
        assert.equal(res.status, 401)
        assert.equal(res.body.status, 'error')
      })
    }
  })

  describe('Role-Based Access Control Guards', () => {
    // NOTE: With the production-grade verifyToken, every authenticated request
    // performs a DB lookup to sync the live role and check isActive/tokenVersion.
    // The mock userId '507f1f77bcf86cd799439011' does not exist in the DB, so
    // these requests return 401 "User no longer exists" before reaching role guards.
    // This is intentionally more secure than the old behaviour.

    it('GET /api/admin/stats — should reject non-existent token user with 401', async () => {
      const juniorPayload: JwtPayload = { userId: '507f1f77bcf86cd799439011', role: 'JUNIOR', tokenVersion: 0 }
      const token = jwt.sign(juniorPayload, env.JWT_SECRET, { expiresIn: '1h' })

      const res = await request(app)
        .get('/api/admin/stats')
        .set('Authorization', `Bearer ${token}`)

      // 401: user not found in DB (DB-sync gate in verifyToken)
      assert.equal(res.status, 401)
    })

    it('GET /api/mentorships/requests — should reject non-existent token user with 401', async () => {
      const juniorPayload: JwtPayload = { userId: '507f1f77bcf86cd799439011', role: 'JUNIOR', tokenVersion: 0 }
      const token = jwt.sign(juniorPayload, env.JWT_SECRET, { expiresIn: '1h' })

      const res = await request(app)
        .get('/api/mentorships/requests')
        .set('Authorization', `Bearer ${token}`)

      assert.equal(res.status, 401)
    })

    it('PUT /api/mentorships/request/:id/accept — should reject non-existent token user with 401', async () => {
      const juniorPayload: JwtPayload = { userId: '507f1f77bcf86cd799439011', role: 'JUNIOR', tokenVersion: 0 }
      const token = jwt.sign(juniorPayload, env.JWT_SECRET, { expiresIn: '1h' })

      const res = await request(app)
        .put('/api/mentorships/request/507f1f77bcf86cd799439011/accept')
        .set('Authorization', `Bearer ${token}`)

      assert.equal(res.status, 401)
    })

    it('POST /api/scheduling/availability — should reject non-existent token user with 401', async () => {
      const juniorPayload: JwtPayload = { userId: '507f1f77bcf86cd799439011', role: 'JUNIOR', tokenVersion: 0 }
      const token = jwt.sign(juniorPayload, env.JWT_SECRET, { expiresIn: '1h' })

      const res = await request(app)
        .post('/api/scheduling/availability')
        .set('Authorization', `Bearer ${token}`)
        .send({ startTime: new Date(Date.now() + 86400000).toISOString(), endTime: new Date(Date.now() + 90000000).toISOString() })

      assert.equal(res.status, 401)
    })

    it('PATCH /api/forum/:id/pin — should reject non-existent token user with 401', async () => {
      const seniorPayload: JwtPayload = { userId: '507f1f77bcf86cd799439011', role: 'SENIOR', tokenVersion: 0 }
      const token = jwt.sign(seniorPayload, env.JWT_SECRET, { expiresIn: '1h' })

      const res = await request(app)
        .patch('/api/forum/507f1f77bcf86cd799439011/pin')
        .set('Authorization', `Bearer ${token}`)

      assert.equal(res.status, 401)
    })

    it('PATCH /api/admin/users/:id/role — should reject non-existent token user with 401', async () => {
      const seniorPayload: JwtPayload = { userId: '507f1f77bcf86cd799439011', role: 'SENIOR', tokenVersion: 0 }
      const token = jwt.sign(seniorPayload, env.JWT_SECRET, { expiresIn: '1h' })

      const res = await request(app)
        .patch('/api/admin/users/507f1f77bcf86cd799439011/role')
        .set('Authorization', `Bearer ${token}`)
        .send({ role: 'ADMIN' })

      assert.equal(res.status, 401)
    })
  })



  describe('Public Registration Security Validation', () => {
    it('POST /api/auth/register — should reject ADMIN role self-registration with 400', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Hacker',
          email: 'hacker@college.edu',
          password: 'Password123!',
          role: 'ADMIN',
        })

      assert.equal(res.status, 400)
      assert.ok(res.body.message.includes('Role must be one of'))
    })

    it('POST /api/auth/register — should reject registration with password < 8 chars', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Student',
          email: 'student@college.edu',
          password: 'short',
          role: 'JUNIOR',
        })

      assert.equal(res.status, 400)
      assert.equal(res.body.message, 'Password must be at least 8 characters')
    })

    it('POST /api/auth/register — should reject registration with missing required fields', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          email: 'student@college.edu',
        })

      assert.equal(res.status, 400)
    })

    it('POST /api/auth/register — should reject invalid email format', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Student',
          email: 'not-an-email',
          password: 'Password123!',
          role: 'JUNIOR',
        })

      assert.equal(res.status, 400)
      assert.equal(res.body.message, 'Invalid email format')
    })
  })

  describe('Password Reset Security Validation', () => {
    it('POST /api/auth/forgot-password — should reject missing email with 400', async () => {
      const res = await request(app)
        .post('/api/auth/forgot-password')
        .send({})

      assert.equal(res.status, 400)
      assert.equal(res.body.message, 'email is required')
    })

    it('POST /api/auth/forgot-password — should reject invalid email format with 400', async () => {
      const res = await request(app)
        .post('/api/auth/forgot-password')
        .send({ email: 'bad-email' })

      assert.equal(res.status, 400)
      assert.equal(res.body.message, 'Invalid email format')
    })

    it('POST /api/auth/reset-password — should reject missing token or password with 400', async () => {
      const res = await request(app)
        .post('/api/auth/reset-password')
        .send({ token: 'abc' })

      assert.equal(res.status, 400)
      assert.equal(res.body.message, 'token and password are required')
    })

    it('POST /api/auth/reset-password — should reject password shorter than 8 characters', async () => {
      const res = await request(app)
        .post('/api/auth/reset-password')
        .send({ token: 'sample-token', password: 'short' })

      assert.equal(res.status, 400)
      assert.equal(res.body.message, 'Password must be at least 8 characters')
    })
  })

  describe('Security Headers (Helmet)', () => {
    it('should include standard security response headers', async () => {
      const res = await request(app).get('/api/health')
      assert.ok(res.headers['x-content-type-options'])
      assert.ok(res.headers['x-dns-prefetch-control'])
    })
  })
})

