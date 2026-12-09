# MentorLink — Security Architecture & Residual Risk Disclosure

## Implemented Security Controls

1. **Authentication & Session Revocation**
   - Passwords hashed with `bcryptjs`; reset tokens stored hashed (`sha256`) with 15-minute expiry and atomic one-time consumption (`findOneAndUpdate`).
   - JWTs validated against `env.JWT_SECRET` (`>= 32` chars enforced in production) and live DB account status (`isActive !== false`) + monotonic `tokenVersion` (`verifyToken.ts`, `socketHandler.ts`).
   - Logout, password reset, role modification, and account suspension increment `tokenVersion`, clear the 30-second user cache (`evictUserCache`), and terminate active Socket.IO connections (`disconnectUserSockets`).
   - **Dual-Mode Auth (`Bearer` + `HttpOnly` Cookie + CSRF Guard):** Login and registration issue an `HttpOnly`, `Secure` (prod) `ml_session` cookie alongside the JSON JWT payload. Cookie-authenticated mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) without a `Bearer` header enforce either `X-Requested-With` or verified `Origin` (`CORS`).

2. **Role-Based Access Control (RBAC) & Ownership**
   - Backend middleware (`verifyToken`, `authorizeRoles`, `requireAdmin`) enforces permissions independently of UI visibility.
   - `ADMIN` promotion is disallowed on public `/api/auth/register`; first admin setup uses CLI `npm run bootstrap:admin` (`bootstrapAdmin.ts`).
   - Last-active-administrator protection is enforced atomically against concurrent demotions/suspensions.
   - Sensitive governance mutations (`USER_ROLE_CHANGE`, `USER_STATUS_CHANGE`, `REPORT_RESOLVED`, `MENTORSHIP_ENDED` by admin, `USER_BLOCKED`, `ACCOUNT_DELETION_REQUESTED`, `OUTBOX_REPLAY`) persist tamper-traceable `AuditLog` entries with correlation IDs and automated credential key redaction.

3. **User Safety & Data Privacy**
   - Bidirectional user blocking (`UserBlock`, `/api/blocks`) cancels pending mentorship requests and enforces `403` blocks across mentor discovery, matching, mentorship requests/accepts, conversation creation, REST/Socket.IO messaging, typing events, and presence broadcasts.
   - Peer endpoints (`getMentors`, `getIncomingRequests`, `getSentRequests`, `getActiveMentorships`, `getMyConversations`, `getBookings`) omit private `email` fields; directory search queries `name` rather than `email` to prevent email enumeration.
   - External links (`linkedIn`, `github`, `avatarUrl`) validate strict `http:` / `https:` URLs rejecting credentials, `javascript:`, and `data:` payloads; HTML emails escape user-controlled strings (`escapeHtml`).

4. **File Upload Validation & Pilot Quarantine**
   - Uploads enforce a 10 MB limit, MIME + extension allowlist, and server-side magic-byte signature validation (`fileValidator.ts`) rejecting Windows PE (`MZ`), Linux ELF, Mach-O, shebang scripts, and disguised HTML/SVG markup before writing to persistent S3/R2 storage.
   - Downloads require authentication or single-use 60-second download tickets (`createDownloadTicket`), re-verify ownership and suspension/tokenVersion status, enforce `X-Content-Type-Options: nosniff` + `Content-Disposition: attachment`, and reject `QUARANTINED` records (`403`).

---

## Explicitly Documented Residual Risks & Limitations

- **`localStorage` Token Fallback in Cross-Origin Deployments:** When Frontend (`*.vercel.app`) and Backend (`*.onrender.com`) run on separate Public Suffix List domains, modern browsers may block third-party `SameSite=None` cookies; therefore frontend auth retains `ml_token` in `localStorage` as fallback alongside `ml_session` cookies. Once custom same-site subdomains (e.g., `app.college.edu` + `api.college.edu` with `COOKIE_DOMAIN=.college.edu`) are configured, frontend `localStorage` fallback can be retired completely for full `HttpOnly`-only storage.
- **No Built-in Malware Daemon (ClamAV):** Signature checking validates magic bytes and extension pairing—it does **not** detect zero-day malware inside valid PDF/DOCX/ZIP payloads. Consequently, campus-wide public uploads are blocked in production (`MALWARE_SCANNER_VERIFIED=false` by default) until external AV scanning is connected.
- **In-Memory Single-Instance State:** The 30s user-status cache, LRU matching cache, download tickets, rate limiters, and Socket.IO presence map run in single-process memory. Horizontal multi-instance backend scaling requires sticky sessions + Redis adapter/store (documented for post-pilot scaling).
- **Legal Review:** Draft Privacy Policy, Terms of Use, and Community Guidelines (`/legal`) accurately mirror technical behavior and require campus legal review prior to public launch.
