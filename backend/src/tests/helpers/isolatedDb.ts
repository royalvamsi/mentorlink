import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import mongoose from 'mongoose'
import { runPhase3IndexesMigration } from '../../scripts/migrations/003_phase2_and_3_indexes_and_backfill'

export function assertLocalTestDatabaseUri(uri: string): void {
  if (!uri || uri.startsWith('mongodb+srv://') || !/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(uri)) {
    throw new Error(
      `[TestGuard] Refusing non-local database URI in automated tests: ${uri}`
    )
  }
}

export function findMongodBinary(): string | null {
  const candidates = [
    process.env['MONGOD_PATH'],
    'C:\\Program Files\\MongoDB\\Server\\8.3\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe',
    '/usr/bin/mongod',
    '/usr/local/bin/mongod',
  ].filter(Boolean) as string[]

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  return null
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      srv.close(() => {
        if (addr && typeof addr === 'object') resolve(addr.port)
        else reject(new Error('Failed to resolve free TCP port'))
      })
    })
  })
}

async function waitForPort(port: number, host = '127.0.0.1', timeoutMs = 15000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      await new Promise<void>((resolve, reject) => {
        const socket = net.connect({ port, host }, () => {
          socket.destroy()
          resolve()
        })
        socket.on('error', reject)
      })
      return
    } catch {
      await new Promise((r) => setTimeout(r, 150))
    }
  }
  throw new Error(`Timed out waiting for MongoDB port ${host}:${port}`)
}

export interface IsolatedReplicaSetHandle {
  uri: string
  port: number
  dbPath: string
  stop: () => Promise<void>
}

export async function startIsolatedReplicaSet(dbName = 'mentorlink_test_isolated'): Promise<IsolatedReplicaSetHandle> {
  const mongod = findMongodBinary()
  if (!mongod) {
    throw new Error('mongod binary not found. Install MongoDB Community Server or set MONGOD_PATH.')
  }

  const port = await getFreePort()
  const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), 'ml-isolated-rs-'))
  const proc: ChildProcess = spawn(
    mongod,
    ['--dbpath', dbPath, '--port', String(port), '--bind_ip', '127.0.0.1', '--replSet', 'rs0', '--noauth', '--quiet'],
    { stdio: 'ignore' }
  )

  const cleanupProc = async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {})
    }
    if (!proc.killed) {
      proc.kill()
      await new Promise((r) => setTimeout(r, 400))
    }
    fs.rmSync(dbPath, { recursive: true, force: true })
  }

  try {
    await waitForPort(port)

    const adminConn = await mongoose
      .createConnection(`mongodb://127.0.0.1:${port}/admin`, { directConnection: true })
      .asPromise()
    try {
      await adminConn.db!.command({
        replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: `127.0.0.1:${port}` }] },
      })
    } catch {
      // Ignore if already initiated
    }

    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      const hello = await adminConn.db!.command({ hello: 1 })
      if (hello.isWritablePrimary || hello.ismaster) break
      await new Promise((r) => setTimeout(r, 200))
    }
    await adminConn.close()

    const uri = `mongodb://127.0.0.1:${port}/${dbName}?replicaSet=rs0`
    assertLocalTestDatabaseUri(uri)

    await mongoose.connect(uri, { autoIndex: false })
    await mongoose.syncIndexes()
    await runPhase3IndexesMigration({ apply: true })

    return {
      uri,
      port,
      dbPath,
      stop: cleanupProc,
    }
  } catch (err) {
    await cleanupProc()
    throw err
  }
}
