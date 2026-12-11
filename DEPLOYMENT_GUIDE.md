# MentorLink Deployment Guide

This guide documents the recommended production and staging deployment architecture for MentorLink (Phase 5 hardened release).

---

## 1. Recommended Pilot Architecture

| Layer | Recommended Provider | Alternatives | Notes |
| --- | --- | --- | --- |
| **Frontend SPA** | Vercel | Cloudflare Pages, Netlify | Serves static React 19 + Vite bundle with SPA rewrite rules (`frontend/vercel.json`). |
| **Backend API & Socket.IO** | Render (Web Service) or Railway | Fly.io, DigitalOcean App Platform | Must be a **persistent long-lived Node.js process** (Node 22 LTS). **Do NOT deploy to serverless functions** (AWS Lambda / Vercel Functions) because Socket.IO WebSockets and the 30s notification outbox poller require persistent state and connections. |
| **Database** | MongoDB Atlas (M0+ / M10+ recommended for pilot) | Self-hosted MongoDB 8.x Replica Set | Must be a **replica set** (`rs0` / Atlas default) — production startup rejects standalone topology or transactions where booking/mentorship atomicity is required. |
| **Object Storage** | Cloudflare R2 (private bucket) | AWS S3, Backblaze B2, MinIO | S3-compatible private bucket; `ACL` headers are omitted by default in `storage.service.ts`. |
| **Transactional Email** | Resend (SMTP or API) | Postmark, AWS SES, Institutional SMTP | Production startup (`validateProductionIntegrations`) blocks simulated/fake adapters. |

---

## 2. Why Single-Instance Deployment Initially?

MentorLink Phase 5 uses:
- An in-memory 30-second user-status/revocation cache (`verifyToken.ts`).
- An in-process `isProcessingOutbox` mutex and 30-second polling interval (`server.ts`, `notification.service.ts`).
- An in-memory Socket.IO server without `@socket.io/redis-adapter`.
- In-memory HTTP rate limiters and bounded matching cache (`matching.service.ts`).

**Operational rule:** Run **1 backend instance** for the initial college pilot. Horizontal scaling across multiple backend instances requires introducing Redis (`@socket.io/redis-adapter`, shared revocation store, distributed rate limiting, and a distributed outbox lock).

---

## 3. Environment Separation

Maintain three completely isolated environments:
1. **Development (`local`)**: Local `.env`, `http://localhost:5173`, isolated local MongoDB or dedicated dev DB, optional local Mailpit (`localhost:1025`), local uploads allowed for dev testing.
2. **Staging (`staging`)**: Dedicated MongoDB database (NEVER production Atlas DB), dedicated staging R2/S3 bucket, Resend test/sandbox domain, preview Vercel URL + staging Render URL.
3. **Production (`production`)**: Production MongoDB Atlas cluster with automated snapshots, private production R2/S3 bucket, verified custom email domain (`noreply@<campus-domain>`), custom HTTPS domain, `NODE_ENV=production`.

---

## 4. Database Setup & Migrations (Before Backend Launch)

1. Provision a MongoDB Atlas replica set cluster.
2. Create a least-privilege database user (`readWrite` on the MentorLink database only).
3. Restrict Network Access to static egress IPs (where supported) or TLS-encrypted connections with strong credentials.
4. Before starting a new version in staging/production, verify existing data and run migrations in **dry-run first** (`--env-file=...`), then initialize schema indexes and apply migrations with explicit `--confirm-db=<dbName>`. See [DATABASE_MIGRATION_GUIDE.md](./DATABASE_MIGRATION_GUIDE.md) and [STAGING_RELEASE_GUIDE.md](./STAGING_RELEASE_GUIDE.md).
5. Run the index verification check after migration (expects all **19** models and **79** declared indexes):
   ```powershell
   cd backend
   npm run check:indexes -- --env-file=.env.staging
   ```
6. Bootstrap the first administrator account securely (no default password exists in code; prompts interactively without CLI `--password=` args):
   ```powershell
   cd backend
   npm run bootstrap:admin -- --env-file=.env.staging --confirm-db=mentorlink_staging --name="Platform Admin" --email="admin@yourdomain.edu"
   ```

---

## 5. Backend Deployment (Render Blueprint)

`render.yaml` defines the backend service:
- **Root directory:** `backend`
- **Node version:** `22` (configure `NODE_VERSION=22` or use Render Node 22 runtime)
- **Build command:** `npm ci && npm run build`
- **Start command:** `npm start`
- **Health check path:** `/api/health/ready`

### Proxy, CORS, HTTPS, and WebSocket Requirements
- Set `TRUST_PROXY=1` on Render/Railway so Express `req.ip`, rate limiters, and secure cookie flags honor `X-Forwarded-For` / `X-Forwarded-Proto`.
- Set `CLIENT_ORIGIN` to a comma-separated list of exact HTTPS origins (e.g., `https://mentorlink.example.edu`). Do **not** use wildcard `*` with credentials enabled.
- Ensure TLS termination supports WebSockets (`wss://`). Render and Railway support `wss://` upgrade headers automatically.
- **Same-Site Custom Domain Requirement (`COOKIE_ONLY_AUTH=true`):** Production enforces `HttpOnly` `ml_session` + `ml_csrf` cookies with **zero `localStorage` JWT storage**. Because browsers restrict third-party cookies across Public Suffix List domains (`*.vercel.app` -> `*.onrender.com`), serve the frontend on `app.yourdomain.edu` and backend on `api.yourdomain.edu` with `COOKIE_DOMAIN=.yourdomain.edu` and `COOKIE_SAME_SITE=lax` (for ephemeral staging tests on Render/Vercel PSL domains, verify cookie acceptance cleanly in target browsers).

See [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md) for the complete list of required variables.

---

## 6. Frontend Deployment (Vercel)

1. Connect repository to Vercel with Root Directory set to `frontend`.
2. Build Command: `npm run build` | Output Directory: `dist`.
3. Set Environment Variables:
   - `VITE_API_URL=https://api.yourdomain.edu` (no trailing slash — used by both Axios REST requests and Socket.IO connections)
4. `frontend/vercel.json` configures:
   - Client-side SPA fallback (`/(.*) -> /index.html`).
   - Immutable caching on `/assets/(.*)`.
   - Security headers (`X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`).

---

## 7. Smoke Verification After Deployment

1. Run provider smoke tests (requires explicit opt-in flag when testing real credentials):
   ```bash
   cd backend
   npm run smoke:providers -- --confirm-smoke --email-to=ops@yourdomain.edu
   ```
2. Verify readiness endpoint:
   ```bash
   curl -fsS https://api.yourdomain.edu/api/health/ready
   ```
   Expected HTTP `200` with `"database": "connected"`.
3. Log in as bootstrapped `ADMIN` and confirm `/admin` dashboard displays live metrics and empty/valid audit logs.

---

## 8. Rollback Procedure

1. **Application Rollback (Render / Vercel):** Re-deploy the previous verified immutable build/deployment artifact in Render & Vercel dashboards.
2. **Graceful Shutdown:** Render sends `SIGTERM`; `server.ts` stops the outbox poller, drains active HTTP/Socket connections (up to 10 seconds), and cleanly closes Mongoose before process exit.
3. **Database Rollback:** Do **not** blindly drop Phase 1/3 uniqueness indexes while traffic is live; follow the restoration and index-safety rules in [DATABASE_MIGRATION_GUIDE.md](./DATABASE_MIGRATION_GUIDE.md) and [OPERATIONS_RUNBOOK.md](./OPERATIONS_RUNBOOK.md).
