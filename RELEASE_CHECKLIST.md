# MentorLink Release Checklists

This document strictly separates **Staging Deployment Verification** from **Public Production Launch Approval**. Do not equate staging verification with public production readiness.

---

## Part 1: Staging Deployment Checklist

Complete every item in order before deploying or opening Staging for internal testing:

### Code & Automated CI Verification
- [x] Branch `phase-2/hardening` clean with focused Phase 5 & Phase 5.1 release-candidate commits (lockfiles synced, zero `.env`/secrets/dumps).
- [x] Reproducible clean `npm ci` installations verified on both backend and frontend.
- [x] Backend TypeScript check (`npx tsc --noEmit`), ESLint (`npm run lint`), and build (`npm run build`) pass with 0 errors and 0 warnings.
- [x] Frontend TypeScript check (`npx tsc -b --noEmit`), Lint (`npm run lint`), Vitest (`npm test`), and Vite build (`npm run build`) pass with 0 errors and 0 warnings.
- [x] Isolated backend unit + MongoDB replica-set integration + security + migration tests (`npm test`) and 4-role Chrome cookie-only E2E (`npm run test:e2e:browser`) pass without touching Atlas.
- [x] Dependency audits (`npm audit` and `npm audit --omit=dev`) report 0 high/critical/total vulnerabilities on both backend and frontend.

### Staging Infrastructure & Data (Manual Operator Actions)
- [ ] **Staging MongoDB Atlas Cluster:** Provision dedicated staging M0/M10 replica set (isolated from production).
- [ ] **Migrations & Index Init (Staging):** Run `init:indexes` and migrations `001`, `002`, `003` in dry-run mode with `--env-file=.env.staging`, inspect counts, back up snapshot/`mongodump`, then `--apply --confirm-db=mentorlink_staging`.
- [ ] **Index Audit (Staging):** Run `npm run check:indexes -- --env-file=.env.staging` against staging DB and verify 19 models / 79 indexes (`0` missing, `0` mismatched).
- [ ] **Admin Bootstrap:** Execute `npm run bootstrap:admin -- --env-file=.env.staging --confirm-db=mentorlink_staging` using secure interactive/stdin password prompt for staging admin account.
- [ ] **Staging Providers Configured:** Supply staging SMTP/Resend credentials and private S3/R2 bucket env vars in Render/Railway.
- [ ] **Render Staging Backend Deployed:** Verify `GET /api/health/ready` returns `200 OK` with `"database": "connected"`.
- [ ] **Vercel Staging Frontend Deployed:** Set `VITE_API_URL` to staging backend URL; verify CORS + Socket.IO `wss://` handshake succeeds without console errors.
- [ ] **External Provider Smoke Test:** Run `npm run smoke:providers -- --confirm-smoke --email-to=ops@yourdomain.edu` against staging SMTP + S3/R2 and confirm real email delivery and private object write/read/delete.

---

## Part 2: Public Pilot Launch Checklist (Production Gate)

Every Staging check above **plus** all items below MUST be verified before opening MentorLink to real college students, seniors, and alumni:

### External Providers & Infrastructure Hardening
- [ ] **Production MongoDB Atlas M10+ (or verified backup tier):** Cloud Backups enabled, point-in-time recovery verified, and one full snapshot-restore drill executed on an isolated cluster.
- [ ] **Live Atlas Migrations Applied Safely:** Migrations `001`, `002`, `003` + `init:indexes` dry-run reviewed with `--env-file=.env.production`, pre-migration snapshot taken, and applied with `--confirm-db=<prodDb>` during a maintenance window, followed by `npm run check:indexes -- --env-file=.env.production`.
- [ ] **Verified Custom Email Domain:** SPF, DKIM, and DMARC configured in Resend/SMTP; password-reset email tested end-to-end to a real institutional inbox without landing in spam.
- [ ] **Verified Private Object Storage & Versioning:** Cloudflare R2 / AWS S3 bucket private (`Block Public Access` ON), versioning ON, and signed download authorization verified.
- [ ] **Malware Scanning Decision Executed:** Either integrate real malware scanning (ClamAV / cloud AV webhook) and set `MALWARE_SCANNER_VERIFIED=true`, **OR** keep public library uploads disabled (`ALLOW_UNSCANNED_PUBLIC_UPLOADS=false`) for initial pilot.
- [ ] **Custom Subdomain Cookie Topology (Mandatory for Production Cookie-Only Auth):** Serve frontend on `app.<domain>` and backend on `api.<domain>` with `COOKIE_DOMAIN=.<domain>` and `COOKIE_SAME_SITE=lax` so `HttpOnly` `ml_session` + `ml_csrf` cookies work across browsers (no `localStorage` fallback exists in Phase 5.1).
- [ ] **Secrets Hygiene:** High-entropy 256-bit `JWT_SECRET` generated exclusively for production; zero dev/staging secrets reused.
- [ ] **Sentry / Uptime Monitoring Configured:** External uptime monitor alerting on `GET /api/health/ready` downtime and admin runbook escalation contact designated.

### Governance, Legal & Campus Pilot Readiness
- [ ] **Institutional Legal Review Complete:** College/legal counsel has reviewed and approved `/legal` (Privacy Policy, Terms of Use, Community Guidelines) and account deletion retention policies.
- [ ] **Account Deletion SLA & Admin SOP:** Admin moderator designated to monitor `GET /api/admin/deletion-requests` and handle `/admin` abuse reports and suspension audits.
- [ ] **Production Admin Account Bootstrapped:** Production admin credentials stored in an encrypted team password vault (not plain text).
- [ ] **Final Post-Launch Smoke Verification:** Run controlled smoke check (`health/ready`, 1 synthetic registration/login, Socket.IO connect, admin metrics inspect, cleanup).
