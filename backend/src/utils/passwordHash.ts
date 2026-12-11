import os from 'os'
import bcrypt from 'bcrypt'

export const BCRYPT_SALT_ROUNDS = 12

// Bound concurrent libuv bcrypt tasks so authentication spikes cannot starve DNS/file I/O
const MAX_CONCURRENT_HASH_OPS = Math.max(2, Math.min(8, os.cpus().length || 4))
let activeOps = 0
const waitQueue: Array<() => void> = []

async function withBoundedBcryptSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeOps >= MAX_CONCURRENT_HASH_OPS) {
    await new Promise<void>((resolve) => {
      waitQueue.push(resolve)
    })
  }
  activeOps += 1
  try {
    return await task()
  } finally {
    activeOps -= 1
    const next = waitQueue.shift()
    if (next) next()
  }
}

export function hashPassword(plainText: string, rounds = BCRYPT_SALT_ROUNDS): Promise<string> {
  return withBoundedBcryptSlot(() => bcrypt.hash(plainText, rounds))
}

export function comparePassword(plainText: string, hashed: string): Promise<boolean> {
  return withBoundedBcryptSlot(() => bcrypt.compare(plainText, hashed))
}

export function getBcryptPoolConfig() {
  return {
    engine: 'native-bcrypt-libuv',
    saltRounds: BCRYPT_SALT_ROUNDS,
    maxConcurrentOps: MAX_CONCURRENT_HASH_OPS,
    activeOps,
    queuedOps: waitQueue.length,
  }
}
