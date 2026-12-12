import mongoose from 'mongoose'

/**
 * Verifies the connected database target explicitly before executing any `--apply` migration
 * or privileged database mutation (such as `bootstrap:admin`).
 * Prevents modifying unintended databases or mismatched targets.
 */
export function verifyMigrationTarget(
  args: string[],
  expectedEnvKey = 'MONGO_URI',
  options: { requireConfirm?: boolean } = {}
): { apply: boolean; confirmDb: string | undefined; connectedDb: string } {
  const apply = Boolean(options.requireConfirm) || args.includes('--apply')
  const confirmArg = args.find((a) => a.startsWith('--confirm-db='))
  const confirmDb = confirmArg?.split('=')[1]?.trim()

  const connectedDb = mongoose.connection.db?.databaseName || ''
  if (!connectedDb) {
    throw new Error(`[MigrationGuard] MongoDB connection is not active (${expectedEnvKey})`)
  }

  if (apply) {
    if (!confirmDb) {
      throw new Error(
        `[MigrationGuard] Refusing database mutation without explicit --confirm-db=<dbName> (connected to '${connectedDb}')`
      )
    }
    if (confirmDb !== connectedDb) {
      throw new Error(
        `[MigrationGuard] Target database mismatch: --confirm-db='${confirmDb}' does not match connected DB '${connectedDb}'`
      )
    }
  }

  return { apply, confirmDb, connectedDb }
}

/**
 * Masks credentials in MongoDB connection strings before printing logs.
 */
export function redactMongoUri(uri: string): string {
  return uri.replace(/(mongodb(?:\+srv)?:\/\/)([^@/]+)@/i, '$1<redacted>@')
}
