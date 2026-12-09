# MentorLink

> **Real-time college mentorship platform connecting junior students, senior peers, and alumni.**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?logo=typescript)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19.x-61dafb?logo=react)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-18+-green?logo=node.js)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-5.x-lightgrey?logo=express)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?logo=mongodb)](https://www.mongodb.com/)
[![Socket.IO](https://img.shields.io/badge/Socket.IO-4.8-black?logo=socket.io)](https://socket.io/)
[![Tailwind CSS](https://img.shields.io/badge/TailwindCSS-4.x-38bdf8?logo=tailwindcss)](https://tailwindcss.com/)
[![Tests](https://img.shields.io/badge/Automated%20Tests-147%20Passed-brightgreen)](TESTING_GUIDE.md)

**GitHub Repository:** [https://github.com/royalvamsi/mentorlink](https://github.com/royalvamsi/mentorlink)

---

## Why I Built MentorLink

Students often have access to talented seniors and alumni within their college community, but there is no cohesive way to discover the right mentor, request mentorship, communicate in real time, schedule sessions, and maintain academic relationships in one place.

I built MentorLink to unify these interactions into a single campus ecosystem. The platform supports both directions of mentorship: students find experienced mentors, while seniors and alumni can mentor others and simultaneously seek guidance from industry veterans.

---

## What I Built

I designed and implemented the full-stack platform across:
- **React 19 + TypeScript SPA:** Type-safe components, responsive UI, and custom contexts for auth & sockets.
- **Node.js + Express 5 Backend:** Modular service layer with RESTful endpoints and error handling.
- **MongoDB Atlas Persistence:** Flexible schemas for profiles, mentorship pairs, chats, and audit reports.
- **Real-Time WebSockets:** Low-latency 1-on-1 chat and online presence powered by Socket.IO.
- **Defense-in-Depth Security:** RBAC permission matrix, dual-mode JWT (`HttpOnly` cookie + `Bearer` fallback) with `tokenVersion` revocation, CSRF validation, bidirectional user blocking, magic-byte file signature checks, and IDOR isolation.
- **Comprehensive Testing:** 127 isolated backend unit/integration tests, 20 frontend Vitest tests, controlled load benchmark, and 4-role headless Chrome E2E verification.

---

## Screenshots

| Landing Experience | Peer & Alumni Discovery |
| :---: | :---: |
| ![Landing Experience](docs/screenshots/01_landing_page.png) | ![Peer & Alumni Discovery](docs/screenshots/02_mentor_discovery.png) |

| 1-on-1 Mentorship Hub | Campus Forum & Discussions |
| :---: | :---: |
| ![Mentorship Hub](docs/screenshots/03_mentorship_hub.png) | ![Campus Forum](docs/screenshots/04_campus_forum.png) |

| Administrative Governance Console |
| :---: |
| ![Admin Console](docs/screenshots/05_admin_console.png) |

---

## Key Features

- **Multi-Persona Role-Based Access Control (RBAC):** First-class support for `JUNIOR` (mentees), `SENIOR` (peer mentors), `ALUMNI` (industry coaches & dual-role participants), and `ADMIN` (campus oversight).
- **Mentorship Request Lifecycle:** Structured matching pipeline: Search $\rightarrow$ Profile Exploration $\rightarrow$ Request Submission with Notes $\rightarrow$ Acceptance/Rejection $\rightarrow$ Active Pairing.
- **Real-Time Communication:** Persistent Socket.IO messaging engine with active room scoping, typing indicators, read receipts, and graceful disconnection recovery.
- **Calendar Scheduling & Slot Reservation:** Mentors configure availability windows; students book 1-on-1 consultation sessions with automated status transitions.
- **Access-Controlled Academic Vault:** Centralized resource library for notes, interview guides, and project templates with strict tenancy-based download isolation.
- **Campus Forum & Content Moderation:** Community discussions with comment threading, vote tracking, and a dedicated admin moderation queue for reported content.
- **Administrative Governance Console:** Member directory lookup, dynamic role elevation/demotion, moderation resolution audits, and live campus health metrics.

---

## Tech Stack

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Frontend Framework** | React 19 + TypeScript + Vite 8 | Ultra-fast HMR, strict type safety, and optimized rolldown chunking. |
| **Styling & Design** | Tailwind CSS v4 + Lucide Icons | Utility-first responsive design, modern dark/light contrast, curated color tokens. |
| **Backend Runtime** | Node.js + Express 5 (TypeScript via `tsx`) | Non-blocking I/O, native async error handling, and end-to-end type sharing. |
| **Database & ODM** | MongoDB Atlas + Mongoose 9 | Flexible document modeling for nested profiles, conversations, and mentorship graphs. |
| **Real-Time Protocol** | Socket.IO 4.8 | Low-latency WebSockets with HTTP long-polling fallbacks and targeted room broadcasts. |
| **Security & Auth** | JWT + bcryptjs (12 rounds) + Helmet | Stateless token verification, salted credential hashing, and secure HTTP response headers. |
| **Testing Suite** | Node Native Runner (`tsx --test`) + Vitest | Zero-dependency, high-speed test execution across unit, integration, and E2E suites. |

---

## Architecture

```mermaid
flowchart TD
    subgraph Client ["Client Layer (React 19 SPA)"]
        UI["Vite SPA (React 19)"]
        AuthCtx["Auth Context (JWT State)"]
        SockCtx["Socket Context (Presence & Chat)"]
        UI --> AuthCtx
        UI --> SockCtx
    end

    subgraph Gateway ["API & Real-Time Gateway (Port 5000)"]
        CORS["Dynamic CORS Validator"]
        Helmet["Helmet Security Middleware"]
        RateLimit["Rate Limiters (Auth & API)"]
        AuthMiddleware["verifyToken (JWT) & authorizeRoles"]
        SocketEngine["Socket.IO Server (Rooms & Events)"]
    end

    subgraph Services ["Backend Service Layer"]
        AuthSvc["Auth & Password Reset Service"]
        MentorSvc["Mentor Discovery & Search Service"]
        MentorshipSvc["Mentorship Pairing Service"]
        ChatSvc["Chat & Conversation Service"]
        ScheduleSvc["Scheduling & Booking Service"]
        FileSvc["Secure File Vault Service"]
        ForumSvc["Forum & Discussion Service"]
        AdminSvc["Admin Governance & Moderation Service"]
    end

    subgraph Data ["Persistence & Integration Tier"]
        Mongo[("MongoDB Atlas Replica Set")]
        Storage[("S3 / Cloudflare R2 Private Bucket")]
        Email[("Resend / Nodemailer SMTP")]
    end

    Client -->|HTTPS REST| CORS --> Helmet --> RateLimit --> AuthMiddleware
    Client -->|WSS Socket| SocketEngine

    AuthMiddleware --> AuthSvc
    AuthMiddleware --> MentorSvc
    AuthMiddleware --> MentorshipSvc
    AuthMiddleware --> ChatSvc
    AuthMiddleware --> ScheduleSvc
    AuthMiddleware --> FileSvc
    AuthMiddleware --> ForumSvc
    AuthMiddleware --> AdminSvc

    SocketEngine <--> ChatSvc

    Services --> Mongo
    FileSvc --> Storage
    Services --> Email
```

---

## Security & Authorization

MentorLink employs a defense-in-depth security model across the entire application:

1. **Role-Based Access Control (RBAC):**
   - Role enforcement is validated on every sensitive route via `authorizeRoles(...)` and `requireAdmin(...)`.
   - `ADMIN` cannot be self-selected during public registration (`auth.service.ts` rejects any client-supplied admin role).
2. **Insecure Direct Object Reference (IDOR) Prevention:**
   - Mentorship files are strictly partitioned: users can only download files if they are the direct uploader, part of the active mentorship pairing, or if the file is explicitly marked public by the owner.
3. **Regex Injection (ReDoS) Sanitization:**
   - All directory and user search queries pass through an `escapeRegex()` utility prior to hitting MongoDB, neutralizing regular expression denial-of-service vectors.
4. **Token Security & Expiration:**
   - Stateless JWT tokens signed with high-entropy 256-bit secrets.
   - Password reset tokens are generated using `crypto.randomBytes(32)`, stored solely as SHA-256 hashes in MongoDB, and strictly expire in 15 minutes.
5. **Brute-Force & Rate Limiting:**
   - Public authentication endpoints are throttled using windowed IP rate limiting to mitigate credential stuffing attacks.

---

## Testing

The platform uses isolated local MongoDB 8.x replica-set testing (explicitly guarding against `mongodb+srv://` test mutation) alongside Vitest and real-browser Chrome E2E checks. See [TESTING_GUIDE.md](./TESTING_GUIDE.md) for full commands and CI details.

```bash
# Backend deterministic unit + isolated replica-set integration suite (127 tests)
cd backend && npm test

# Frontend TypeScript, lint, Vitest (20 tests), and production build
cd frontend && npx tsc -b --noEmit && npm run lint && npm test && npm run build
```

---

## Operations & Pilot Documentation

- [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md) — Vercel + Render/Railway + Atlas + R2 + Resend architecture and rollout
- [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md) — Required backend and frontend environment variables
- [DATABASE_MIGRATION_GUIDE.md](./DATABASE_MIGRATION_GUIDE.md) — Idempotent dry-run-first migrations (`001`–`003`), backups, and rollback
- [SECURITY.md](./SECURITY.md) — Auth model, CSRF/CORS, blocking, upload quarantine, and residual pilot risks
- [OPERATIONS_RUNBOOK.md](./OPERATIONS_RUNBOOK.md) — Health probes (`/api/health/ready`), outbox replay, and disaster recovery
- [RELEASE_CHECKLIST.md](./RELEASE_CHECKLIST.md) — Separate Staging verification and Public Launch approval gates
- [TESTING_GUIDE.md](./TESTING_GUIDE.md) — Local isolated testing and GitHub Actions CI pipeline
- [PRODUCTION_READINESS_TRACKER.md](./PRODUCTION_READINESS_TRACKER.md) — Audit remediation status (`F-001`–`F-017`)

---

## Remaining Pilot Roadmap & Infrastructure Enhancements

- [ ] **Automated Malware Scanning:** Integrate ClamAV daemon / cloud AV webhook before setting `MALWARE_SCANNER_VERIFIED=true` for public library uploads.
- [ ] **Horizontal Scaling:** Add `@socket.io/redis-adapter`, shared revocation store, and distributed outbox lock before scaling beyond 1 backend instance.
- [ ] **Multi-College & Verification Enhancements (Phase 6):** Student `.edu` domain verification, alumni credential vetting, and outcome analytics after pilot stabilization.

---

## License

This project is licensed under the [ISC License](LICENSE).
