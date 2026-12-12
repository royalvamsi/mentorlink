export interface OperationalMetricsSnapshot {
  uptimeSeconds: number
  httpRequestsTotal: number
  httpServerErrorsTotal: number
  avgLatencyMs: number
  p95LatencyMs: number
  socketConnectionsTotal: number
  socketDisconnectsTotal: number
  emailFailuresTotal: number
  storageFailuresTotal: number
  outboxDispatchedTotal: number
  outboxFailuresTotal: number
}

const MAX_LATENCY_SAMPLES = 200
const latencySamples: number[] = []

const counters = {
  httpRequestsTotal: 0,
  httpServerErrorsTotal: 0,
  socketConnectionsTotal: 0,
  socketDisconnectsTotal: 0,
  emailFailuresTotal: 0,
  storageFailuresTotal: 0,
  outboxDispatchedTotal: 0,
  outboxFailuresTotal: 0,
}

export function recordHttpMetric(statusCode: number, durationMs: number): void {
  counters.httpRequestsTotal += 1
  if (statusCode >= 500) counters.httpServerErrorsTotal += 1
  latencySamples.push(Math.max(0, Math.round(durationMs)))
  if (latencySamples.length > MAX_LATENCY_SAMPLES) {
    latencySamples.shift()
  }
}

export function recordSocketMetric(event: 'connect' | 'disconnect'): void {
  if (event === 'connect') counters.socketConnectionsTotal += 1
  else counters.socketDisconnectsTotal += 1
}

export function recordIntegrationFailure(kind: 'email' | 'storage'): void {
  if (kind === 'email') counters.emailFailuresTotal += 1
  else counters.storageFailuresTotal += 1
}

export function recordOutboxMetric(sent: number, failed: number): void {
  counters.outboxDispatchedTotal += sent
  counters.outboxFailuresTotal += failed
}

export function getOperationalMetricsSnapshot(): OperationalMetricsSnapshot {
  const sorted = [...latencySamples].sort((a, b) => a - b)
  const avg = sorted.length
    ? Math.round(sorted.reduce((sum, n) => sum + n, 0) / sorted.length)
    : 0
  const p95 = sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!
    : 0

  return {
    uptimeSeconds: Math.round(process.uptime()),
    ...counters,
    avgLatencyMs: avg,
    p95LatencyMs: p95,
  }
}
