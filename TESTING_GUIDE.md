# MentorLink — Testing Guide

## Architecture & Safety Guarantees

All automated unit, integration, security, and migration suites run **100% locally against an isolated ephemeral MongoDB Replica Set (`rs0`)** managed by [isolatedDb.ts](file:///d:/Projects/MentorLink/backend/src/tests/helpers/isolatedDb.ts).

- `assertLocalTestDatabaseUri` explicitly refuses `mongodb+srv://` or non-local hosts inside automated tests so `npm test` **never mutates staging or production Atlas data**.
- External providers (live SMTP/Resend/S3/R2) are **never** invoked during `npm test`; use explicit `npm run smoke:providers -- --confirm-smoke` only when intentionally verifying provider credentials.

---

## Prerequisites

1. **Node.js `>= 18`** (CI runs Node 22).
2. **MongoDB Community Server (`mongod`)** installed locally (`7.x`/`8.x`, auto-detected on Windows `C:\Program Files\MongoDB\Server\8.*\bin\mongod.exe`, Linux `/usr/bin/mongod`, or via `MONGOD_PATH` env var) for Replica Set transaction tests.
3. **Google Chrome / Chromium** (optional, for real-browser Puppeteer E2E verification).

---

## Test Commands

### Backend (`cd backend`)
```bash
npx tsc --noEmit          # TypeScript check
npm run lint              # ESLint (0 errors, 0 warnings expected)
npm run test:unit         # Fast pure unit & regression tests (no DB required)
npm run test:integration  # Isolated MongoDB Replica Set DB, Socket.IO, SMTP, S3 & Phase 5 security suites
npm test                  # Runs both test:unit and test:integration deterministically (128+ backend assertions)
npm run test:e2e:browser  # Full 4-role headless Chrome E2E under strict COOKIE_ONLY_AUTH=true
npm run benchmark:load    # Sustained load benchmark (p50/p95/p99, throughput, RSS, CPU, error rates)
npm run build             # Production TypeScript compile to dist/
```

### Frontend (`cd frontend`)
```bash
npx tsc -b --noEmit       # Strict TypeScript project build check
npm run lint              # oxlint static checks (0 errors, 0 warnings expected)
npm test                  # Vitest component & utility tests
npm run build             # Vite production bundle into dist/
```

### Controlled Provider Smoke Check (Manual Only)
```bash
cd backend
npm run smoke:providers -- --confirm-smoke --email-to=operator@college.edu
```
