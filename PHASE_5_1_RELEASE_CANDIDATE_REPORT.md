# MentorLink — Phase 5.1 Release Candidate Report

**Date:** December 11, 2026  
**Branch:** `phase-2/hardening` (local only — not pushed or merged to `main`)  
**Status Summary:** **PASS** on all local builds, clean `npm ci` installations, unit/integration suites (`148/148`), dependency audits (`0` vulnerabilities), sustained load benchmarks, and strict cookie-only 4-role headless Chrome E2E verification; **BLOCKED / NOT RUN** only on external provider credentials, live MongoDB Atlas migrations, remote GitHub Actions execution, and external anti-malware daemon hookup.

---

## 1. Newly Implemented Changes (Phase 5.1)

| Task | Scope & Implementation Details | Status |
| :--- | :--- | :--- |
| **P0-1 & P0-2** | Resolved and committed `backend/package-lock.json` and `frontend/package-lock.json` (`ws@8.21.3` sync, `bcrypt@6.0.0` + `@types/bcrypt` added, unused `bcryptjs` / `@types/bcryptjs` removed, transitive `ws` advisory updated). Verified reproducible `npm ci` and `npm audit` (`0` vulnerabilities) in both packages. | **PASS** |
| **P0-3** | Eliminated pure-JS `bcryptjs` main-thread blocking via [passwordHash.ts](file:///d:/Projects/MentorLink/backend/src/utils/passwordHash.ts) wrapping async C++ native `bcrypt` (`SALT_ROUNDS = 12` preserved, `$2b$12$` & `$2a$` compatible) in a bounded libuv concurrency semaphore (`max(2, min(8, cpuCount))`) wired through [User.ts](file:///d:/Projects/MentorLink/backend/src/models/User.ts). | **PASS** |
| **P0-4 & P0-5** | Enforced strict production cookie-only authentication (`COOKIE_ONLY_AUTH=true` mandatory when `NODE_ENV=production` in [env.ts](file:///d:/Projects/MentorLink/backend/src/config/env.ts)): omitted raw JWTs from JSON payloads on `/register`, `/login`, `/me`, and `/session`; issued `HttpOnly` `ml_session` + readable `ml_csrf` cookies ([auth.controller.ts](file:///d:/Projects/MentorLink/backend/src/controllers/auth.controller.ts)); enforced Origin/Referer + constant-time `X-CSRF-Token === ml_csrf` on mutating cookie requests and rejected `Authorization: Bearer` headers in cookie-only mode ([verifyToken.ts](file:///d:/Projects/MentorLink/backend/src/middleware/verifyToken.ts)); added `GET /api/auth/session` for zero-`401` SPA hydration; restricted production Socket.IO handshakes to `HttpOnly` cookies + `isOriginAllowed` ([socketHandler.ts](file:///d:/Projects/MentorLink/backend/src/socket/socketHandler.ts)); retired `ml_token` `localStorage` persistence completely across [AuthContext.tsx](file:///d:/Projects/MentorLink/frontend/src/context/AuthContext.tsx), [authService.ts](file:///d:/Projects/MentorLink/frontend/src/services/authService.ts), and [SocketContext.tsx](file:///d:/Projects/MentorLink/frontend/src/context/SocketContext.tsx). | **PASS** |
| **P0-6** | Prevented downloading unscanned and quarantined files via `assertFileDownloadAllowed` ([file.service.ts](file:///d:/Projects/MentorLink/backend/src/services/file.service.ts), [file.controller.ts](file:///d:/Projects/MentorLink/backend/src/controllers/file.controller.ts)): both `PENDING_SCAN` (unscanned) and `QUARANTINED` records return `403` on ticket creation and direct downloads; updated [FilesPage.tsx](file:///d:/Projects/MentorLink/frontend/src/pages/FilesPage.tsx) to surface scan badges and disable unscanned/quarantined downloads. | **PASS** |
| **P0-7** | Completed audited non-destructive administrator account-deletion workflow: added `APPROVED_FOR_RETENTION_HOLD` & `REJECTED` statuses ([DeletionRequest.ts](file:///d:/Projects/MentorLink/backend/src/models/DeletionRequest.ts)), `DELETION_REQUEST_APPROVED` / `DELETION_REQUEST_REJECTED` audit actions ([AuditLog.ts](file:///d:/Projects/MentorLink/backend/src/models/AuditLog.ts)), transactional `listDeletionRequestsAdmin` & `reviewDeletionRequest` with last-admin lock and immediate account suspension/session revocation without destructive database purge ([admin.service.ts](file:///d:/Projects/MentorLink/backend/src/services/admin.service.ts), [admin.controller.ts](file:///d:/Projects/MentorLink/backend/src/controllers/admin.controller.ts), [adminRoutes.ts](file:///d:/Projects/MentorLink/backend/src/routes/adminRoutes.ts)), and the Admin `Deletion Requests` console tab ([AdminDeletionRequests.tsx](file:///d:/Projects/MentorLink/frontend/src/components/admin/AdminDeletionRequests.tsx), [AdminPage.tsx](file:///d:/Projects/MentorLink/frontend/src/pages/AdminPage.tsx), [adminService.ts](file:///d:/Projects/MentorLink/frontend/src/services/adminService.ts), [AdminAuditLogList.tsx](file:///d:/Projects/MentorLink/frontend/src/components/admin/AdminAuditLogList.tsx)). | **PASS** |
| **P0-8** | Enhanced [checkIndexes.ts](file:///d:/Projects/MentorLink/backend/src/scripts/checkIndexes.ts) to audit `unique: true` and exact `partialFilterExpression` options in addition to index keys and text `weights`; verified zero missing keys or option mismatches against isolated MongoDB 8.3.8 ReplicaSet (`auditDatabaseIndexes()` in [phase5_security_safety.test.ts](file:///d:/Projects/MentorLink/backend/src/tests/phase5_security_safety.test.ts)). Live Atlas dry-run/apply remains restricted by policy (**NOT RUN**). | **PASS** (Isolated) / **NOT RUN** (Atlas) |
| **P1-9 to P1-14** | Promoted [e2e_browser_4role.ts](file:///d:/Projects/MentorLink/backend/src/tests/e2e_browser_4role.ts) (`npm run test:e2e:browser`) & [sustained_benchmark.ts](file:///d:/Projects/MentorLink/backend/src/tests/sustained_benchmark.ts) (`npm run benchmark:load`) onto `startIsolatedReplicaSet`, integrated the `browser-e2e` job into [ci.yml](file:///d:/Projects/MentorLink/.github/workflows/ci.yml), executed sustained benchmarks and final verification against exact final builds, and updated [PRODUCTION_READINESS_TRACKER.md](file:///d:/Projects/MentorLink/PRODUCTION_READINESS_TRACKER.md), [ENVIRONMENT_VARIABLES.md](file:///d:/Projects/MentorLink/ENVIRONMENT_VARIABLES.md), [SECURITY.md](file:///d:/Projects/MentorLink/SECURITY.md), [DEPLOYMENT_GUIDE.md](file:///d:/Projects/MentorLink/DEPLOYMENT_GUIDE.md), [TESTING_GUIDE.md](file:///d:/Projects/MentorLink/TESTING_GUIDE.md), [RELEASE_CHECKLIST.md](file:///d:/Projects/MentorLink/RELEASE_CHECKLIST.md), [render.yaml](file:///d:/Projects/MentorLink/render.yaml), and [backend/.env.example](file:///d:/Projects/MentorLink/backend/.env.example). | **PASS** (Local) / **NOT RUN** (Remote CI) |

---

## 2. Git Commits and Changed Files

Executed on local branch `phase-2/hardening` (on top of Phase 5 commit `8482138`):

1. **`bbb2bcb`** — `perf(phase-5.1): resolve package-lockfiles, verify clean npm ci, and switch to bounded native async bcrypt` (`7` files)
   - `backend/package.json`, `backend/package-lock.json`, `frontend/package-lock.json`
   - `backend/src/utils/passwordHash.ts` (new), `backend/src/models/User.ts`
   - `backend/src/tests/auth.test.ts`, `backend/src/tests/phase1_db_integration.test.ts`
2. **`ebc7be5`** — `feat(phase-5.1): enforce strict production cookie-only auth, CSRF, scan-gated downloads, audited deletion holds & index checks` (`28` files)
   - `backend/src/config/env.ts`, `backend/src/app.ts`, `backend/src/middleware/verifyToken.ts`, `backend/src/controllers/auth.controller.ts`, `backend/src/routes/authRoutes.ts`, `backend/src/socket/socketHandler.ts`
   - `backend/src/services/file.service.ts`, `backend/src/controllers/file.controller.ts`, `backend/src/models/DeletionRequest.ts`, `backend/src/models/AuditLog.ts`, `backend/src/services/admin.service.ts`, `backend/src/controllers/admin.controller.ts`, `backend/src/routes/adminRoutes.ts`, `backend/src/controllers/mentor.controller.ts` (CRLF/BOM fix), `backend/src/scripts/checkIndexes.ts`
   - `backend/src/tests/phase1_regression.test.ts`, `backend/src/tests/phase2_integration.test.ts`, `backend/src/tests/phase5_security_safety.test.ts`
   - `frontend/src/types/auth.ts`, `frontend/src/services/authService.ts`, `frontend/src/context/AuthContext.tsx`, `frontend/src/context/SocketContext.tsx`, `frontend/src/tests/auth.test.ts`, `frontend/src/pages/FilesPage.tsx`, `frontend/src/services/adminService.ts`, `frontend/src/components/admin/AdminDeletionRequests.tsx` (new), `frontend/src/components/admin/AdminAuditLogList.tsx`, `frontend/src/pages/AdminPage.tsx`
3. **`a354255`** — `ci(phase-5.1): integrate maintained 4-role cookie E2E, sustained benchmark, CI job & updated tracker/docs` (`11` files)
   - `backend/src/tests/e2e_browser_4role.ts` (new), `backend/src/tests/sustained_benchmark.ts` (new), `.github/workflows/ci.yml`
   - `backend/.env.example`, `render.yaml`, `ENVIRONMENT_VARIABLES.md`, `SECURITY.md`, `DEPLOYMENT_GUIDE.md`, `TESTING_GUIDE.md`, `RELEASE_CHECKLIST.md`, `PRODUCTION_READINESS_TRACKER.md`
4. **Release Candidate Report Commit (`HEAD`)** — `docs(phase-5.1): add Phase 5.1 Release Candidate Report`
   - `PHASE_5_1_RELEASE_CANDIDATE_REPORT.md`

---

## 3. Login & Sustained Performance Before and After (`SALT_ROUNDS = 12`)

Measured locally against isolated MongoDB 8.3.8 ReplicaSet (`Phase 5` baseline vs `Phase 5.1` native `bcrypt@6.0.0` + bounded libuv semaphore, exact same cryptographic cost `SALT_ROUNDS = 12`):

| Workload | Phase 5 Before (`bcryptjs`) | Phase 5.1 After (`bcrypt` native libuv) | Improvement / Error Rate |
| :--- | :--- | :--- | :--- |
| **Auth Login (`c=10`, 10 ops)** | p50 `7552.31 ms` \| p95 `7553.11 ms` \| `1.3 ops/s` | p50 **`623.26 ms`** \| p95 **`917.85 ms`** \| p99 **`917.85 ms`** \| **`10.9 ops/s`** | **12.1x lower p50**, **8.4x throughput**, `0%` errors |
| **Auth Login (`c=25`, 25 ops)** | p50 `18547.10 ms` \| p95 `18626.05 ms` \| `1.3 ops/s` | p50 **`1120.08 ms`** \| p95 **`1692.30 ms`** \| p99 **`2059.64 ms`** \| **`12.1 ops/s`** | **16.6x lower p50**, **9.3x throughput**, `0%` errors |
| **Auth Login Sustained (`c=25`, 60 ops)** | Not run in Phase 5 | p50 **`1641.19 ms`** \| p95 **`1899.60 ms`** \| p99 **`1998.68 ms`** \| **`14.3 ops/s`** | `0%` errors |
| **Mentor Discovery Sustained (`c=25`, 50 ops)** | `240.96 ms` p50 (25 ops) | p50 **`114.91 ms`** \| p95 **`145.71 ms`** \| p99 **`178.66 ms`** \| **`206.2 ops/s`** | `0%` errors |
| **Mentor Discovery Sustained (`c=50`, 60 ops)** | `380.34 ms` p50 (50 ops) | p50 **`164.64 ms`** \| p95 **`186.12 ms`** \| p99 **`186.80 ms`** \| **`288.1 ops/s`** | `0%` errors |
| **Booking Contention (`20` racers -> 1 winner)** | p50 `435.68 ms` \| p95 `449.74 ms` (`1x201, 19x409`) | p50 **`104.91 ms`** \| p95 **`125.91 ms`** \| p99 **`126.10 ms`** \| **`157.4 ops/s`** (`1x201, 19x409`) | **4.2x faster**, `0%` unexpected errors |
| **Socket.IO Handshakes (`25` simultaneous)** | p50 `164.34 ms` \| p95 `166.90 ms` \| `131.8 ops/s` | p50 **`87.39 ms`** \| p95 **`88.19 ms`** \| p99 **`88.27 ms`** \| **`260.3 ops/s`** | `0%` errors |
| **Socket.IO Msg + ACK (`c=5`, 10 ops)** | — | p50 **`29.15 ms`** \| p95 **`34.61 ms`** \| p99 **`34.61 ms`** \| **`156.9 ops/s`** | `0%` errors |
| **Notification Outbox Dispatch (`60` events)** | `401.36 ms` (30 events) | p50 **`558.24 ms`** \| `60/60 SENT` \| **`107.5 ops/s`** | `0` failed (`0%` error) |

- **Sustained Benchmark Resource Profile:** Memory RSS started at `154.75 MB`, peaked and ended at `201.86 MB`; cumulative process CPU time `28313 ms` across seeding + 290 benchmark operations.
- **Note on Rate Limiting:** Global `apiLimiter` (`300 req / 15 min / IP` in [app.ts](file:///d:/Projects/MentorLink/backend/src/app.ts)) protects single-IP endpoints; when single-IP loopback load exceeded 300 calls (`120 + 100` discovery + login burst), subsequent booking calls correctly returned `429`.

---

## 4. Production Authentication Verification
- **Strict Production Cookie-Only Mode:** `NODE_ENV=production` refuses startup if `COOKIE_ONLY_AUTH=false` ([env.ts](file:///d:/Projects/MentorLink/backend/src/config/env.ts)). With `COOKIE_ONLY_AUTH=true`:
  - `POST /api/auth/register` & `POST /api/auth/login` omit `token` from JSON bodies (`token === undefined` verified in integration & E2E suites) and set `HttpOnly ml_session` + double-submit `ml_csrf` cookies.
  - `Authorization: Bearer` headers are rejected (`401`) on both REST (`verifyToken.ts`) and Socket.IO handshakes (`socketHandler.ts`).
  - Frontend stores zero JWTs in `localStorage` (`localStorage.getItem('ml_token') === null` verified across reload in Chrome E2E) and hydrates cleanly via `GET /api/auth/session` with zero `401` console spam.
- **CSRF, Socket.IO, Logout & Revocation:** Verified in [phase5_security_safety.test.ts](file:///d:/Projects/MentorLink/backend/src/tests/phase5_security_safety.test.ts) (`403 CSRF_VALIDATION_FAILED` on mismatched/missing `X-CSRF-Token`, valid cookie+`X-CSRF-Token` `201`, Socket.IO `ml_session` cookie handshake, `POST /api/auth/logout` `tokenVersion` bump + `auth_revoked` socket eviction + `401` post-logout rejection) and [auth.test.ts](file:///d:/Projects/MentorLink/frontend/src/tests/auth.test.ts).
- **Important Deployment Topology Requirement:** Because `localStorage` JWT fallback was removed cleanly, production hosting **must** place Frontend (`app.<domain>`) and Backend (`api.<domain>`) under the same apex domain (`COOKIE_DOMAIN=.<domain>`, `COOKIE_SAME_SITE=lax`) so browsers do not drop cookies as third-party Public Suffix List (`*.vercel.app` -> `*.onrender.com`) cookies.

---

## 5. File Safety Verification
- **Magic-Byte Signature & Malware Scanning Policy:** Uploads validate magic-byte headers before storage write (`fileValidator.ts` rejects disguised executables/HTML scripts with `400`), and public campus uploads remain blocked in production (`403`) while `MALWARE_SCANNER_VERIFIED=false`.
- **Unscanned & Quarantined Download Block (P0-6):** Both `POST /api/files/:id/ticket` and `GET /api/files/download/:id` call `assertFileDownloadAllowed` (`file.service.ts`), returning **`403 Forbidden`** for **both** `PENDING_SCAN` (unscanned) and `QUARANTINED` files (verified in `phase5_security_safety.test.ts` + UI badge/disabled button in `FilesPage.tsx`).
- **Remaining Blocker:** Automated malware scanning daemon (`ClamAV` / cloud AV) is **NOT CONFIGURED** (`MALWARE_SCANNER_VERIFIED=false`). Public library uploads must stay disabled (`ALLOW_UNSCANNED_PUBLIC_UPLOADS=false`) until an AV scanner marks uploaded objects `CLEAN`.

---

## 6. Account Deletion Workflow Status
- **Implemented & Verified (`PASS`):**
  - Users submit/view/cancel requests (`GET/POST/DELETE /api/auth/deletion-request`).
  - Administrators inspect and process `PENDING` requests via `GET /api/admin/deletion-requests` and `PATCH /api/admin/deletion-requests/:id` (`APPROVE_HOLD` or `REJECT`) backed by `AdminDeletionRequests` tab in [AdminPage.tsx](file:///d:/Projects/MentorLink/frontend/src/pages/AdminPage.tsx).
  - `APPROVE_HOLD` transitions requests to `APPROVED_FOR_RETENTION_HOLD` transactionally, acquires `AdminGovernanceLock` (protecting the last active `ADMIN`), immediately sets `isActive = false`, increments `tokenVersion`, clears `userCache`, disconnects active Socket.IO sessions, persists `DELETION_REQUEST_APPROVED` in `AuditLog`, and **retains all database records cleanly without irreversible destruction prior to institutional retention-policy sign-off**.
  - Verified in both isolated MongoDB integration tests (`phase5_security_safety.test.ts`: `APPROVE_HOLD`, session suspension, double-review `409`, `AuditLog` persistence) and real Chrome E2E (`e2e_browser_4role.ts`).
- **Remaining Blocker:** Institutional legal/retention-policy sign-off on `/legal` and purge cadence is required before any future permanent-purge step is authorized.

---

## 7. Actual Automated Test Results (Verified Against Final Commits/Builds)

| Check / Suite | Scope | Command | Result |
| :--- | :--- | :--- | :--- |
| Frontend Clean Install | Reproducible lockfile install | `cd frontend && npm ci` | **PASS** (`150` pkgs, `0` vulns) |
| Frontend TypeScript | Strict project build check | `cd frontend && npx tsc -b --noEmit` | **PASS** (`0` errors) |
| Frontend Lint | `oxlint` across `87` files (`114` rules) | `cd frontend && npm run lint` | **PASS** (`0` warnings, `0` errors) |
| Frontend Unit & UI Tests | `Vitest` (`5` files: `ui_logic`, `safeUrl`, `phase2_realtime_admin`, `phase4_ui_components`, cookie/CSRF `auth`) | `cd frontend && npm test` | **PASS** (`20/20` passed, `0` failed) |
| Frontend Production Build | `vite build` (`dist/`) | `cd frontend && npm run build` | **PASS** (`522ms`) |
| Frontend Dependency Audit | Dev + Production packages | `cd frontend && npm audit` | **PASS** (`0` vulnerabilities) |
| Backend Clean Install | Reproducible lockfile install (`bcrypt@6.0.0`) | `cd backend && npm ci` | **PASS** (`326` pkgs, `0` vulns) |
| Backend TypeScript | Strict compile check | `cd backend && npx tsc --noEmit` | **PASS** (`0` errors) |
| Backend Lint | `ESLint` across `src/` | `cd backend && npm run lint` | **PASS** (`0` warnings, `0` errors) |
| Backend Build | Production compile (`dist/`) | `cd backend && npm run build` | **PASS** (`0` errors) |
| Backend Unit & Regression Suites | `auth`, `domain_logic`, `improvements`, `matching_and_search`, `middleware`, `phase1_regression` | `cd backend && npm run test:unit` | **PASS** (`82/82` passed, `34` suites) |
| Backend Isolated DB Integration Suites | Isolated MongoDB 8.3.8 ReplicaSet (`phase1_db`, `phase2`, `phase3`, `phase5_security_safety`, `api_integration`) | `cd backend && npm run test:integration` | **PASS** (`46/46` passed, `10` suites) |
| Backend Dependency Audit | Dev + Production packages | `cd backend && npm audit` | **PASS** (`0` vulnerabilities) |
| Sustained Load Benchmark | Native `bcrypt` & API/Socket contention | `cd backend && npm run benchmark:load` | **PASS** (`0%` unexpected errors) |
| Live Atlas Migrations `001`–`003` | Staging / Production Atlas cluster | — | **NOT RUN** (restricted by policy) |
| External Provider Smoke Check | Live SMTP / Resend & S3 / R2 keys | `npm run smoke:providers -- --confirm-smoke` | **BLOCKED / NOT RUN** (no live provider keys locally) |
| Remote GitHub Actions CI | Remote `ubuntu-latest` runner | `.github/workflows/ci.yml` | **NOT RUN** (not pushed) |

**Combined Automated Unit + Integration Total:** **`148 / 148` PASS** (`82` backend unit + `46` backend isolated integration + `20` frontend Vitest) with **`0` failed, `0` skipped, and `0` vulnerabilities**.

---

## 8. Four-Role Browser E2E Results (Executed Against Exact Final Builds)

Ran `cd backend && npm run test:e2e:browser` (`e2e_browser_4role.ts`) in headless Chrome against `frontend/dist` (`vite preview`, `http://localhost:4173`) and `backend` (`http://localhost:5000`, `COOKIE_ONLY_AUTH=true`) backed by an isolated MongoDB 8.3.8 ReplicaSet:

- **Landing, Legal & Breakpoints (`360px`–`1440px`):** **PASS** (honest hero metrics, `/legal` sections present, `0` horizontal overflow).
- **JUNIOR Journey:** **PASS** (UI register, reload session persistence via `HttpOnly` `ml_session` cookie with `localStorage.getItem('ml_token') === null`, mobile drawer, profile edit, mentor discovery, mentorship request, booking cancel + rebook + completion + 5-star review, live dual-browser Socket.IO chat, mobile virtual-keyboard viewport `390x440`, chat file upload, goal creation, forum post, report, `Block` -> exclusion from `/mentors` -> `Unblock`, deletion request submission, and post-hold eviction to `/login`).
- **SENIOR Journey:** **PASS** (cookie login, zero `localStorage` JWT, profile edit, availability slot creation, mentorship acceptance, session completion, live chat/file receipt, and clean cookie logout verified).
- **ALUMNI Journey:** **PASS** (cookie login, dual-role dashboard stats, profile edit, slot creation, discovery with `ADMIN` excluded, deletion submit + cancel flow, forum thread reply, and clean cookie logout verified).
- **ADMIN Journey:** **PASS** (cookie login, role navbar isolation, forum pin, moderation report `Resolve`, `Deletion Requests` -> `Approve Retention Hold` on Junior account cleanly revoking Junior's session without deleting records, `Audit Logs` verification of `DELETION_REQUEST_APPROVED` / `REPORT_RESOLVED`, and clean cookie logout verified).
- **Runtime / Network Integrity:** **`0` `pageerror`s, `0` HTTP `5xx`s, `0` unexpected `console.error`s** (`1` expected post-suspension verification `403` probe intentionally caught and asserted).

---

## 9. Remaining External Blockers
1. **Live MongoDB Atlas Provisioning & Migrations:** Atlas staging and production clusters must have Migrations `001`–`003` inspected (dry-run), backed up via snapshot, applied with explicit `--confirm-db=<dbName>`, and verified via `npm run check:indexes`.
2. **Real Transactional Email & Private S3/R2 Storage:** Live `RESEND_API_KEY` (or `SMTP_*`) + verified domain SPF/DKIM/DMARC and live S3/Cloudflare R2 credentials + bucket versioning have not been verified externally yet.
3. **External Anti-Malware Scanner Integration (`MALWARE_SCANNER_VERIFIED=false`):** Unscanned/quarantined file downloads and public library uploads remain strictly blocked (`403`) until ClamAV/cloud AV verification is wired and tested.
4. **Custom Same-Site Subdomains (`COOKIE_DOMAIN`):** Mandatory for production `COOKIE_ONLY_AUTH=true` cross-browser reliability (single PSL domain for both `app.` and `api.`).
5. **Atlas Cloud Backup Drill & Institutional Legal Approval:** At least one snapshot-restore drill in staging, external uptime alerting on `/api/health/ready`, and legal counsel sign-off on `/legal` Privacy Policy, Terms, Community Guidelines, and retention timelines must be completed before opening to students.
6. **Single-Instance Operational Scope:** Process-local caches/outbox mutex/Socket.IO state limit initial deployment to **1 persistent backend Node instance**; horizontal scaling requires Redis later.

---

## 10. Exact Staging Deployment Instructions
1. **Provision Staging Infrastructure:**
   - Create an isolated MongoDB Atlas staging replica set (`M0`/`M10`), a private staging Cloudflare R2/AWS S3 bucket, and a staging Resend/SMTP sender.
2. **Run Staging Database Migrations & Index Audit (From Local Operator Terminal With Staging `MONGO_URI`):**
   ```bash
   cd backend
   npx tsx src/scripts/migrations/001_backfill_user_status_and_token_version.ts
   npx tsx src/scripts/migrations/002_booking_partial_unique_index.ts
   npx tsx src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts
   # Review dry-run output, then apply explicitly:
   npx tsx src/scripts/migrations/001_backfill_user_status_and_token_version.ts --apply --confirm-db=<stagingDb>
   npx tsx src/scripts/migrations/002_booking_partial_unique_index.ts --apply --confirm-db=<stagingDb>
   npx tsx src/scripts/migrations/003_phase2_and_3_indexes_and_backfill.ts --apply --confirm-db=<stagingDb>
   npm run check:indexes
   ```
3. **Bootstrap First Staging Admin:**
   ```bash
   cd backend
   npm run bootstrap:admin
   ```
4. **Deploy Persistent Backend (`render.yaml` Blueprint — 1 Instance Only):**
   - Connect branch `phase-2/hardening` (after pushing once approved), `rootDir: backend`, `buildCommand: npm ci && npm run build`, `startCommand: npm start`, `healthCheckPath: /api/health/ready`.
   - Set env vars: `NODE_ENV=production`, `COOKIE_ONLY_AUTH=true`, `COOKIE_SAME_SITE=lax` + `COOKIE_DOMAIN=.<staging-domain>` (or `none` if cross-domain staging), `TRUST_PROXY=1`, `UV_THREADPOOL_SIZE=8`, `MONGO_URI`, 32+ char `JWT_SECRET`, `CLIENT_ORIGIN`, `EMAIL_FROM`, `RESEND_API_KEY` (or `SMTP_*`), `STORAGE_BUCKET`, `STORAGE_REGION`, `STORAGE_ENDPOINT`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `MALWARE_SCANNER_VERIFIED=false`, `ALLOW_UNSCANNED_PUBLIC_UPLOADS=false`.
5. **Deploy Frontend SPA (`frontend/vercel.json`):**
   - Root Directory `frontend`, `npm run build`, `dist/`. Set `VITE_API_URL=https://<staging-api-domain>`.
6. **Verify Live Staging Integrations:**
   ```bash
   curl -fsS https://<staging-api-domain>/api/health/ready
   cd backend && npm run smoke:providers -- --confirm-smoke --email-to=ops@yourdomain.edu
   ```

---

## 11. Separate Staging and Public Production GO / NO-GO Decisions

- **Staging Deployment:** **CONDITIONAL GO**
  - All Phase 5.1 release blockers in application code, lockfiles, clean `npm ci` builds, `bcrypt` async login performance (`16.6x` speedup at `c=25`), strict `COOKIE_ONLY_AUTH=true` + double-submit CSRF, scan-gated `403` download blocking, audited non-destructive Admin Deletion Retention Hold workflow, `148/148` automated tests, sustained load benchmarks, and strict cookie-only 4-role Chrome E2E are **verified PASS**. Staging deployment may proceed cleanly once staging Atlas/SMTP/R2 credentials are provisioned and staging migrations/smoke tests are run by the operator.
- **Public Production Launch:** **NO-GO (Blocked on External Ops, Security & Legal Sign-Off)**
  - Public onboarding of real college students, seniors, and alumni remains strictly **BLOCKED** until the external items in Section 9 complete: live Production Atlas snapshot + Migrations `001`–`003` + `check:indexes`, external Resend/SMTP domain verification (`smoke:providers`), private S3/R2 verification, malware-scanning integration (`MALWARE_SCANNER_VERIFIED=true` or explicit pilot retention of disabled unscanned uploads), custom parent-domain subdomains (`COOKIE_DOMAIN`), staging Atlas restore drill, external uptime alerting, and institutional legal sign-off on `/legal`.
