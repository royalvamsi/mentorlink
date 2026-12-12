import 'dotenv/config'
import mongoose from 'mongoose'
import { env } from '../config/env'
import { emailService } from '../services/email.service'
import { fileStorage } from '../services/storage.service'
import { redactMongoUri } from '../utils/migrationGuard'

/**
 * Controlled external-provider smoke check.
 * NEVER runs inside automated `npm test`. Requires explicit `--confirm-smoke` flag.
 */
async function main() {
  const args = process.argv.slice(2)
  if (!args.includes('--confirm-smoke')) {
    console.error(
      'Refusing to run external provider smoke test without --confirm-smoke flag.\n' +
        'Usage: npx tsx src/scripts/smokeProviders.ts --confirm-smoke [--email-to=ops@example.com]'
    )
    process.exit(1)
  }

  console.log('=== MentorLink Provider Smoke Check ===')
  console.log(`Environment: ${env.NODE_ENV}`)
  console.log(`Mongo target: ${redactMongoUri(env.MONGO_URI)}`)

  await mongoose.connect(env.MONGO_URI, { autoIndex: false })
  const ping = await mongoose.connection.db!.admin().command({ ping: 1 })
  console.log(`MongoDB ping: ${ping.ok === 1 ? 'OK' : 'FAIL'}`)
  await mongoose.disconnect()

  console.log(`Email adapter active: ${emailService.getAdapterName()}`)
  const emailArg = args.find((a) => a.startsWith('--email-to='))
  const emailTo = emailArg?.split('=')[1]?.trim()
  if (emailTo) {
    const res = await emailService.sendEmail({
      to: emailTo,
      subject: '[MentorLink Smoke Test] Provider Connectivity Check',
      html: '<p>MentorLink SMTP/Resend provider smoke verification succeeded.</p>',
      idempotencyKey: `smoke:${Date.now()}`,
    })
    console.log('Email smoke dispatch:', res.success ? `PASS (${res.messageId})` : `FAIL (${res.error})`)
  } else {
    console.log('Email dispatch skipped (pass --email-to=you@domain.edu to send a controlled single test email)')
  }

  console.log(`Storage provider active: ${fileStorage.getProviderName()}`)
  console.log('Smoke check finished.')
}

main().catch((err) => {
  console.error('Smoke check failed:', err)
  process.exit(1)
})
