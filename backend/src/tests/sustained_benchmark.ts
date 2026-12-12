import assert from 'node:assert/strict'
import http from 'node:http'
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client'
import { startIsolatedReplicaSet, type IsolatedReplicaSetHandle } from './helpers/isolatedDb'

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return Number(sorted[idx]!.toFixed(2))
}

interface BenchResult {
  workload: string
  concurrency: number
  totalOps: number
  okCount: number
  errCount: number
  errorRatePct: number
  statusBreakdown: Record<string, number>
  p50Ms: number
  p95Ms: number
  p99Ms: number
  throughputOpsPerSec: number
  wallTimeMs: number
}

async function measureBatch(
  workload: string,
  concurrency: number,
  tasks: Array<() => Promise<{ ok: boolean; status: string | number }>>
): Promise<BenchResult> {
  const latencies: number[] = []
  const statusBreakdown: Record<string, number> = {}
  let okCount = 0
  let errCount = 0

  const startWall = performance.now()
  let cursor = 0
  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
    while (true) {
      const idx = cursor++
      if (idx >= tasks.length) break
      const t0 = performance.now()
      try {
        const res = await tasks[idx]!()
        latencies.push(performance.now() - t0)
        const key = String(res.status)
        statusBreakdown[key] = (statusBreakdown[key] ?? 0) + 1
        if (res.ok) okCount++
        else errCount++
      } catch {
        latencies.push(performance.now() - t0)
        statusBreakdown['EXCEPTION'] = (statusBreakdown['EXCEPTION'] ?? 0) + 1
        errCount++
      }
    }
  })

  await Promise.all(workers)
  const wallTimeMs = Number((performance.now() - startWall).toFixed(2))
  const sorted = [...latencies].sort((a, b) => a - b)
  const errorRatePct = Number(((errCount / Math.max(tasks.length, 1)) * 100).toFixed(2))

  return {
    workload,
    concurrency,
    totalOps: tasks.length,
    okCount,
    errCount,
    errorRatePct,
    statusBreakdown,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    throughputOpsPerSec: Number(((tasks.length / Math.max(wallTimeMs, 1)) * 1000).toFixed(1)),
    wallTimeMs,
  }
}

export async function runSustainedBenchmark(): Promise<void> {
  let dbHandle: IsolatedReplicaSetHandle | null = null
  let httpServer: (http.Server & { closeAllConnections?: () => void }) | null = null

  try {
    process.env['NODE_ENV'] = 'test'
    process.env['JWT_SECRET'] = 'phase51-sustained-bench-secret-min-32!'
    process.env['CLIENT_ORIGIN'] = 'http://localhost:4173'
    process.env['EMAIL_PROVIDER'] = 'console'
    process.env['STORAGE_PROVIDER'] = 'local'

    dbHandle = await startIsolatedReplicaSet('mentorlink_sustained_bench')

    const app = (await import('../app')).default
    const { initSocket } = await import('../socket/socketHandler')
    const { enqueueTransactionalNotification, processPendingNotificationOutbox } = await import(
      '../services/notification.service'
    )
    const Availability = (await import('../models/Availability')).default
    const Mentorship = (await import('../models/Mentorship')).default
    const MentorshipRequest = (await import('../models/MentorshipRequest')).default
    const Conversation = (await import('../models/Conversation')).default

    httpServer = http.createServer(app)
    initSocket(httpServer)
    await new Promise<void>((resolve) => httpServer!.listen(0, '127.0.0.1', resolve))
    const addr = httpServer.address()
    const apiPort = typeof addr === 'object' && addr ? addr.port : 5055

    const BASE_API = `http://127.0.0.1:${apiPort}/api`
    const SOCKET_URL = `http://127.0.0.1:${apiPort}`
    const PASSWORD = 'Password123!'

    const registerUser = async (name: string, email: string, role: 'JUNIOR' | 'SENIOR' | 'ALUMNI') => {
      const res = await fetch(`${BASE_API}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password: PASSWORD, role }),
      })
      const json = (await res.json()) as { data: { user: { id: string }; token: string } }
      assert.equal(res.status, 201)
      return { id: json.data.user.id, token: json.data.token, email }
    }

    const mentors: Array<{ id: string; token: string; email: string }> = []
    for (let i = 0; i < 10; i++) {
      mentors.push(await registerUser(`Mentor Bench ${i}`, `mentor.b${i}@college.edu`, i % 2 === 0 ? 'SENIOR' : 'ALUMNI'))
    }
    const mentees: Array<{ id: string; token: string; email: string }> = []
    for (let i = 0; i < 25; i++) {
      mentees.push(await registerUser(`Junior Bench ${i}`, `junior.b${i}@college.edu`, 'JUNIOR'))
    }

    const reqDoc = await MentorshipRequest.create({
      menteeId: mentees[0]!.id,
      mentorId: mentors[0]!.id,
      message: 'Bench mentorship',
      status: 'ACCEPTED',
    })
    await Mentorship.create({
      requestId: reqDoc._id,
      menteeId: mentees[0]!.id,
      mentorId: mentors[0]!.id,
      status: 'ACTIVE',
    })
    const conv = await Conversation.create({
      participants: [mentees[0]!.id, mentors[0]!.id],
      participantKey: [mentees[0]!.id, mentors[0]!.id].sort().join(':'),
    })
    const startTime = new Date(Date.now() + 48 * 3600 * 1000)
    const endTime = new Date(startTime.getTime() + 3600 * 1000)
    const slot = await Availability.create({
      mentorId: mentors[0]!.id,
      startTime,
      endTime,
      isBooked: false,
    })

    const rssStartMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2))
    let peakRssMb = rssStartMb
    const sampleMem = () => {
      const cur = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2))
      if (cur > peakRssMb) peakRssMb = cur
    }
    const cpuStart = process.cpuUsage()

    const results: BenchResult[] = []

    // 1. Async Native Bcrypt Concurrent & Sustained Logins (10, 25, then sustained 60 logins across c=25)
    for (const [label, c, total] of [
      ['Auth Login (native bcrypt, c=10)', 10, 10],
      ['Auth Login (native bcrypt, c=25)', 25, 25],
      ['Auth Login Sustained (native bcrypt, c=25, 60 ops)', 25, 60],
    ] as const) {
      results.push(
        await measureBatch(
          label,
          c,
          Array.from({ length: total }, (_, idx) => async () => {
            const m = mentees[idx % mentees.length]!
            const res = await fetch(`${BASE_API}/auth/login`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: m.email, password: PASSWORD }),
            })
            return { ok: res.status === 200, status: res.status }
          })
        )
      )
      sampleMem()
    }

    // 2. Sustained Mentor Discovery (50 calls at c=25 & 60 calls at c=50, within single-IP 300/15m apiLimiter budget)
    for (const [c, total] of [
      [25, 50],
      [50, 60],
    ] as const) {
      results.push(
        await measureBatch(
          `Mentor Discovery Sustained (c=${c}, ${total} ops)`,
          c,
          Array.from({ length: total }, (_, idx) => async () => {
            const token = mentees[idx % mentees.length]!.token
            const res = await fetch(`${BASE_API}/mentors?limit=12&page=1`, {
              headers: { Authorization: `Bearer ${token}` },
            })
            return { ok: res.status === 200, status: res.status }
          })
        )
      )
      sampleMem()
    }

    // 3. Sustained Booking Contention (20 parallel racers -> strictly 1 winner + 19 conflicts)
    const bookingBench = await measureBatch(
      'Booking Contention Race (20 parallel -> 1 winner)',
      20,
      Array.from({ length: 20 }, (_, idx) => async () => {
        const token = mentees[idx % mentees.length]!.token
        const res = await fetch(`${BASE_API}/scheduling/bookings`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ availabilityId: slot._id.toString(), notes: `Race ${idx}` }),
        })
        return { ok: res.status === 201 || res.status === 409, status: res.status }
      })
    )
    assert.equal(bookingBench.statusBreakdown['201'], 1, `Expected 1 booking 201, got ${JSON.stringify(bookingBench.statusBreakdown)}`)
    assert.equal(bookingBench.statusBreakdown['409'], 19, `Expected 19 booking 409s, got ${JSON.stringify(bookingBench.statusBreakdown)}`)
    results.push(bookingBench)
    sampleMem()

    // 4. Socket.IO 25 Simultaneous Clients & Sustained Messages
    const sockets: ClientSocket[] = []
    results.push(
      await measureBatch(
        'Socket.IO Handshakes (25 simultaneous)',
        25,
        mentees.map((m) => async () => {
          return new Promise<{ ok: boolean; status: string }>((resolve) => {
            const client = ioClient(SOCKET_URL, {
              auth: { token: m.token },
              transports: ['websocket'],
              reconnection: false,
              timeout: 8000,
            })
            sockets.push(client)
            client.on('connect', () => resolve({ ok: true, status: 'CONNECTED' }))
            client.on('connect_error', () => resolve({ ok: false, status: 'CONNECT_ERR' }))
          })
        })
      )
    )

    const mentorSocket = ioClient(SOCKET_URL, {
      auth: { token: mentors[0]!.token },
      transports: ['websocket'],
      reconnection: false,
    })
    await new Promise<void>((resolve) => mentorSocket.on('connect', () => resolve()))
    await new Promise<void>((resolve) => sockets[0]!.emit('join_conversation', conv._id.toString(), () => resolve()))
    await new Promise<void>((resolve) => mentorSocket.emit('join_conversation', conv._id.toString(), () => resolve()))

    results.push(
      await measureBatch(
        'Socket.IO Messages + ACK (10 within rate limit)',
        5,
        Array.from({ length: 10 }, (_, i) => async () => {
          return new Promise<{ ok: boolean; status: string }>((resolve) => {
            sockets[0]!.emit(
              'send_message',
              {
                conversationId: conv._id.toString(),
                content: `Sustained msg #${i}`,
                clientMessageId: `bench-msg-${Date.now()}-${i}`,
              },
              (ack: { ok?: boolean; code?: string }) =>
                resolve({ ok: Boolean(ack?.ok), status: ack?.ok ? 'ACK_OK' : ack?.code || 'ACK_ERR' })
            )
          })
        })
      )
    )
    sockets.forEach((s) => s.disconnect())
    mentorSocket.disconnect()
    sampleMem()

    // 5. Notification Outbox Sustained Burst (60 events)
    for (let i = 0; i < 60; i++) {
      await enqueueTransactionalNotification(
        mentees[i % mentees.length]!.id,
        'SYSTEM',
        `Bench Alert #${i}`,
        'Sustained outbox processing benchmark.',
        undefined,
        undefined,
        { dedupeKey: `bench-outbox-${Date.now()}-${i}` }
      )
    }
    const tOutbox0 = performance.now()
    const outboxStats = await processPendingNotificationOutbox(100)
    const outboxWallMs = Number((performance.now() - tOutbox0).toFixed(2))
    results.push({
      workload: 'Notification Outbox Batch Dispatch (60 events)',
      concurrency: 1,
      totalOps: 60,
      okCount: outboxStats.sent,
      errCount: outboxStats.failed,
      errorRatePct: Number(((outboxStats.failed / 60) * 100).toFixed(2)),
      statusBreakdown: { SENT: outboxStats.sent, FAILED: outboxStats.failed },
      p50Ms: outboxWallMs,
      p95Ms: outboxWallMs,
      p99Ms: outboxWallMs,
      throughputOpsPerSec: Number(((outboxStats.sent / Math.max(outboxWallMs, 1)) * 1000).toFixed(1)),
      wallTimeMs: outboxWallMs,
    })
    sampleMem()

    const rssEndMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2))
    const cpuDelta = process.cpuUsage(cpuStart)
    const cpuTotalMs = Number(((cpuDelta.user + cpuDelta.system) / 1000).toFixed(1))

    console.log('\n=== PHASE 5.1 SUSTAINED PERFORMANCE BENCHMARK RESULTS ===')
    console.table(
      results.map((r) => ({
        Workload: r.workload,
        Conc: r.concurrency,
        Ops: r.totalOps,
        'Err%': r.errorRatePct,
        'p50 (ms)': r.p50Ms,
        'p95 (ms)': r.p95Ms,
        'p99 (ms)': r.p99Ms,
        'Ops/s': r.throughputOpsPerSec,
        Statuses: JSON.stringify(r.statusBreakdown),
      }))
    )
    console.log(`Memory RSS: start=${rssStartMb} MB, peak=${peakRssMb} MB, end=${rssEndMb} MB`)
    console.log(`Process CPU time (Node + libuv native bcrypt pool): ${cpuTotalMs} ms`)
  } finally {
    if (httpServer) {
      httpServer.closeAllConnections?.()
      await Promise.race([
        new Promise<void>((r) => httpServer!.close(() => r())),
        new Promise<void>((r) => setTimeout(r, 2000)),
      ])
    }
    if (dbHandle) await dbHandle.stop()
  }
}

if (require.main === module) {
  runSustainedBenchmark().catch((err) => {
    console.error('❌ PHASE 5.1 BENCHMARK FAILED:', err)
    process.exit(1)
  })
}
