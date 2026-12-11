# MentorLink — Environment Variables Inventory

Never commit `.env` files, credentials, API keys, or MongoDB connection strings to source control.

## Backend (`backend/.env`)

| Variable | Required in Prod | Default (Dev/Test) | Description & Validation Rules |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | Yes (`production`) | `development` | Enables strict secrets validation, fail-fast transaction enforcement, HTTPS cookies, and disabled `autoIndex`. |
| `PORT` | No | `5000` | HTTP + Socket.IO server listen port (`1`–`65535`). |
| `MONGO_URI` | **Yes** | `mongodb://127.0.0.1:27017/mentorlink_test` (test only) | MongoDB URI (`mongodb://` or `mongodb+srv://`). **Production requires a Replica Set or Sharded Cluster** supporting ACID transactions (`connectDB` fails fast otherwise). |
| `JWT_SECRET` | **Yes** | Test fallback only | Must be `>= 32` chars and must NOT match known placeholder values (`env.ts`). |
| `JWT_EXPIRES_IN` | No | `7d` | JWT lifetime passed to `jsonwebtoken`. |
| `CLIENT_ORIGIN` | **Yes** | `http://localhost:5173` | Comma-separated explicit frontend origins (`http://` or `https://`). Wildcard `*` is rejected in production. Used for Express CORS, Socket.IO CORS, and CSRF Origin checks. |
| `TRUST_PROXY` | Recommended | `1` in prod / `false` in dev | Reverse proxy hop count (`1` for Render/Railway/Nginx; `false` if direct). |
| `ENABLE_API_DOCS` | No | `false` in prod / `true` in dev | Controls mounting `/api/docs` Swagger UI. |
| `EMAIL_FROM` | Recommended | `MentorLink <noreply@mentorlink.edu>` | Sender header for transactional email. |
| `RESEND_API_KEY` | Conditional* | — | Resend HTTP API key (*either `RESEND_API_KEY` or `SMTP_HOST` is mandatory in production). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_REQUIRE_TLS`, `SMTP_USER`, `SMTP_PASS` | Conditional* | `587`, `false` | Nodemailer SMTP settings (*required if `RESEND_API_KEY` is unset). |
| `STORAGE_BUCKET` | **Yes** | — | Private S3-compatible bucket name (AWS S3, Cloudflare R2, MinIO). Also accepts `AWS_S3_BUCKET`. |
| `STORAGE_REGION` | No | `us-east-1` (`auto` for R2) | Object storage region. Also accepts `AWS_REGION`. |
| `STORAGE_ENDPOINT` | For R2/MinIO | — | Valid `http://` or `https://` S3 endpoint (e.g., `https://<account>.r2.cloudflarestorage.com`). |
| `STORAGE_FORCE_PATH_STYLE` | No | `true` when `STORAGE_ENDPOINT` set | Forces path-style addressing when required (MinIO). |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | **Yes** | — | S3/R2 access key credentials. |
| `STORAGE_REDIRECT_SIGNED_URLS` | No | `false` | When `false`, downloads stream authenticated through API; when `true`, redirects (`302`) to 180s presigned S3 URLs. |
| `MALWARE_SCANNER_VERIFIED` | Recommended (`false`) | `false` | When `false` in production, campus-wide public uploads are rejected (`403`), and **downloads of any `PENDING_SCAN` / unscanned or `QUARANTINED` files are strictly blocked (`403`)** until external AV scanning marks files `CLEAN`. |
| `ALLOW_UNSCANNED_PUBLIC_UPLOADS` | No | `false` | Emergency override to allow unscanned public upload writes (downloads still enforce `scanStatus === 'CLEAN'`; keep `false` for pilot). |
| `COOKIE_ONLY_AUTH` | **Yes (`true`)** | `true` in prod / `false` in test | Production enforces `COOKIE_ONLY_AUTH=true` (`HttpOnly` `ml_session` + `ml_csrf` double-submit cookies; raw JWTs omitted from JSON & rejected in `Bearer` headers). |
| `COOKIE_SAME_SITE` | **Yes** | `none` in prod / `lax` in dev | Controls `ml_session` & `ml_csrf` `SameSite` attribute (`lax` with first-party custom subdomains via `COOKIE_DOMAIN`, or `none` over HTTPS cross-site). |
| `COOKIE_DOMAIN` | Recommended | — | Shared parent cookie domain (e.g. `.college-domain.edu` when hosting `app.` + `api.` subdomains so `HttpOnly` cookies work natively across Safari/Chrome without PSL blocking). |
| `UV_THREADPOOL_SIZE` | Recommended (`8`) | `4` | Libuv threadpool size used by async native C++ `bcrypt` (`SALT_ROUNDS=12`). Set to `8` on persistent backend hosts to avoid I/O starvation under login bursts. |
| `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` | One-time setup | — | Consumed when invoking `npm run bootstrap:admin -- --env-file=... --confirm-db=<dbName>`. Interactive hidden prompt and `--password-stdin` are also supported (`--password=` CLI args are rejected). Never stored automatically on HTTP startup. |

## Frontend (`frontend/.env`)

| Variable | Required in Prod | Default | Description |
| :--- | :--- | :--- | :--- |
| `VITE_API_URL` | **Yes** | `http://localhost:5000` | Public HTTPS origin of the persistent Express + Socket.IO backend (no trailing slash). |
