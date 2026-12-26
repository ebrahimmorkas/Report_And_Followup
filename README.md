# Report & Follow-up

MERN app for recording activities conducted in each Jamaat (**Report**) and activities planned for the future (**Follow-up**).

- **server/** – Express 5, Mongoose (MongoDB Atlas), JWT in an HttpOnly cookie
- **client/** – React 19 + Vite + Tailwind CSS

## Roles

| Role | Can do |
|---|---|
| **Super Admin** | Manage users (JC or Super Admin), assign Jamiats; manage Activities (Report / Follow-up / both); manage Jamiat & Jamaat masters; view all Report and Follow-up entries; export to Excel |
| **JC** (default) | Add / edit / delete Report and Follow-up entries for the Jamaats of their assigned Jamiats only |

Everyone can change their own password. Changing a password logs out the account's other sessions.

Mobile numbers are stored as 10 digits: `+91`, `91`, a leading `0`, spaces and dashes are removed.

## Setup

Requirements: Node.js 20+ and a MongoDB Atlas cluster.

```bash
# 1. Server
cd server
npm install
cp .env.example .env      # then fill in MONGODB_URI, JWT_SECRET, SUPERADMIN_MOBILE, SUPERADMIN_PASSWORD
npm run seed              # imports Jamiats/Jamaats from Excel, adds default activities, creates the super admin

# 2. Client
cd ../client
npm install
```

### Seeding

`npm run seed` reads the Excel file at `MASTER_XLSX_PATH` (or `npm run seed -- "path\to\file.xlsx"`):

- every sheet is a Jamiat, except **All Missing**, **Structure Not Formed**, **Structure Formed** and **Committee Members**
- Jamaat names are read from column A, starting at row 3

It also adds the activities **World Diabetes Day** and **ITNC** (enabled for both Report and Follow-up) and creates the super admin from `.env`. It only ever adds missing records, so it is safe to run again, and it never overwrites an existing user's password.

## Running

Development (two terminals):

```bash
cd server && npm run dev     # http://localhost:5000
cd client && npm run dev     # http://localhost:5173  (proxies /api to the server)
```

Production (single process):

```bash
cd client && npm run build
cd ../server && NODE_ENV=production npm start   # serves the API and client/dist
```

In production the cookie is `Secure`, so serve the app over HTTPS.

## Deployment (live)

- **Database:** MongoDB Atlas (Network Access allows `0.0.0.0/0` because Render's free plan has no fixed IP).
- **API:** Render Web Service `https://report-and-followup.onrender.com`
  Root `server`, build `npm ci`, start `npm start`, health check `/api/health`.
  Env: `MONGODB_URI`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `NODE_ENV=production`, `APP_TIMEZONE=Asia/Kolkata`, `TRUST_PROXY=2`.
  Deployed from the public repo URL, so after each push use **Manual Deploy → Deploy latest commit**.
- **Website:** Vercel project with root `client` (Vite). `client/vercel.json` forwards `/api/*` to Render, so the
  site and API share one address and the HttpOnly login cookie works. If the Render address changes, update it there.

## JC ratings

Monthly rating of each JC out of 100 = `100 × calls ÷ (daily target × working days)`, at most 100.

- **Calls** = Jamaats the JC worked on per day (any activity; the same Jamaat on the same day is 1 call), Follow-up calls + Report calls.
- **Working days** = days of the month, up to today in the current month, without Sundays and the days the Super Admin removed (with a reason).
- **Daily target** is set by the Super Admin on the Ratings page (default 10 calls, from Follow-up, Report or both). A change applies to every month, also past ones.

JCs see only their own rating. For other websites there is an open endpoint (no login, GET only, any origin, 60 requests a minute per IP):
`GET /api/public/ratings?month=YYYY-MM` (default: the current month) →
`{ month, final, workingDays, ratings: [{ id, name, followUpCalls, reportCalls, calls, target, rating, outOf }] }`.
`final` is false while the month is running; `rating` is null while the month has no working day yet.

## Hifz-us-Sehhat app integration

The Saifee Hifz-us-Sehhat app sends cases to the portal; JCs tick **Uploaded / Disbursed / Repaid** and add remarks.
Every request in both directions is signed: `X-Timestamp` (seconds, UTC) and `X-Signature` = lowercase hex
HMAC-SHA256 of `<timestamp>.<raw body>` (body empty for GET), rejected with 401 if wrong or more than 5 minutes off.

- **App → portal** (give the app the website address, e.g. `https://report-and-followup.vercel.app`, so `TRUST_PROXY=2` stays right):
  - `POST /api/integration/hifz/cases` `{ case_no, location_code, location_name, submitted_at }` → 201 new, 200 `duplicate: true` for a repeat, 400 `{ field }` if malformed.
  - `GET /api/integration/hifz/remarks?changed_since=<ISO with offset>&cursor=<next_cursor>&limit=<1-100>` →
    `{ remarks: [{ remark_id, case_no, text, written_by, written_at }], next_cursor }`. Remarks are never edited or deleted.
  - At most 60 requests a minute.
- **Portal → app:** one POST per tick to `HIFZ_APP_TICK_URL` `{ event_id, case_no, check, occurred_at, by }`, from a queue
  that retries with growing gaps for 24 hours (404 / 400 answers are not retried). The Super Admin can "Send again".
- **Location codes:** set on each Jamaat (Jamiat / Jamaat page → "Set code"). A case belongs to the Jamaat with its code;
  until one has it the case is "Not linked" (Super Admin only). JCs see cases of Jamaats on their Hifz Us Sehhat list.
- Each case shows the days since submission; after `HIFZ_UPLOAD_TARGET_DAYS` (default 7) without an Uploaded tick it turns red.
- The older hand-typed test cases were deleted on 2026-12-16 (local and Atlas; JSON backups in `Report and Followup backups`).
- Env: `HIFZ_INBOUND_SECRET`, `HIFZ_OUTBOUND_SECRET`, `HIFZ_APP_TICK_URL`, optional `HIFZ_ALLOWED_IPS`,
  `HIFZ_UPLOAD_TARGET_DAYS`. Without the secrets the endpoints answer 503 and ticks wait in the queue.
