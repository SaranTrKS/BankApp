# BankApp

Sample banking web app for **DCCB-VZM** (District Co-operative Central Bank, Vizianagaram, Andhra Pradesh). Three features: (1) a public-facing **deposit scheme calculator**, (2) a **loan application intake** form, (3) **email-OTP accounts + a dedicated bank-manager page** (`/manager`) that ties the two together, organised by **DCCB-VZM's 24 branches** with three roles (customer / branch manager / super manager), plus (4) a login-free **touchscreen kiosk** (`/kiosk`) for the Head Office that collects call-back requests. All three are implemented; Feature 3's login mechanism has changed three times (password → Google Sign-In on 2026-09-23 → phone OTP via Firebase on 2026-11-03 → email OTP via Brevo on 2026-11-05, see below) and needs a Brevo account configured before login will actually work.

**Status (2026-11-05): features 1–3 are deployed and working live; the kiosk (feature 4) is built and tested** — frontend on Vercel, backend + Postgres on Render, OTP emails delivered via Brevo (verified end-to-end in production). See **Live deployment** below before touching anything deployment-related.

## Tech stack

- **Backend:** Python + FastAPI, SQLite or Postgres (via SQLAlchemy), venv-managed. Auth is **OTP only**: **customers sign in with their mobile number only** (SMS sent and checked by **Firebase Phone Auth** in the browser; the backend verifies the Firebase ID token, `backend/phone_auth.py`, google-auth). **Bank staff sign in with email only** (codes generated/hashed/emailed by the backend via Brevo, `backend/email_service.py`). Customers can add and verify an email later (same Brevo codes), but it never signs them in. Our own session JWT (`python-jose`) is the only app session.
- **Frontend:** Angular 22 (standalone components, no NgModules), SCSS. **Two looks (since 2026-11-28):** customer pages have a **☀️ Light / 🌙 Dark switch** in the header (`shared/theme.service.ts`; default dark, choice saved in localStorage `bankapp_theme`); dark matches the kiosk. App adds `.theme-dark` to the shell only when dark is chosen and the route isn't `/manager` — the manager dashboard is always light (no switch there). Charts take `[dark]` from ThemeService and rebuild when it changes. Colours come from CSS variables in `src/styles.scss` — `:root` = light, `.theme-dark` = dark; semantic tokens (`--bar`, `--button-bg`, `--button-glow`, `--card-shadow`, `--success-bg`, `--danger(-bg)`, `--input-bg`, `--accent`) keep components theme-agnostic. Dark-only touches (glass blur, card hover glow) use `:host-context(.theme-dark)` in component SCSS. Never hard-code light colours in customer components — use the tokens.
- **Charts:** Chart.js (frontend deposit calculator)

## Repo layout

```
BankApp/
  backend/
    main.py             FastAPI app: routes, CORS, run_migrations() on startup; POST /auth/signup, /auth/request-otp, /auth/verify-otp issue/check the email OTP and our JWT; GET /branches; _resync_role() assigns customer/manager/super_manager + a manager's branch; /manager/customers is branch-scoped server-side
    auth.py             Our own JWT creation/decoding (HTTPBearer), get_current_user / require_manager (manager or super_manager) / require_super_manager deps — no password logic anymore
    (main.py also)      POST /callback-requests (public, kiosk) + GET/PATCH /manager/callback-requests (branch-scoped); spam guards: honeypot, 3/mobile/day, 60/IP/hour
    branches.py         The 24 DCCB-VZM branches (code, name, branch-manager email(s), approximate lat/lng; 216 merged into 201) — single source of truth for branch data, served (minus emails) by GET /branches
    phone_auth.py       Firebase phone sign-in: verify_phone_token() (Firebase ID token -> 10-digit mobile, +91 only) and the 15-min signed "phone proof" carried between phone steps
    email_service.py    send_otp_email() — posts to Brevo's transactional-email API (requests, no SDK); logs Brevo's error body ("Brevo rejected the send (401): ...") so failures are diagnosable from Render's logs
    manager_config.py   BREVO_API_KEY (read from the BREVO_API_KEY env var — never hardcoded) + FROM_EMAIL + FROM_NAME + SUPER_MANAGER_EMAILS — edit this file to configure email sign-in and super managers (branch managers come from branches.py; see docs/auth-and-manager.md)
    database.py         SQLAlchemy engine/session (reads DATABASE_URL env var, falls back to local SQLite) + run_migrations() (non-destructive ALTER TABLE for new columns)
    models.py           User (incl. age, mobile, email [unique, the login identity], email_verified, otp_hash/otp_expires_at/otp_attempts, branch_code, pending_full_name/pending_age/pending_mobile/pending_branch_code, role customer|manager|super_manager), LoanApplication, DepositApplication, CallbackRequest (kiosk call-backs; naive-UTC created_at) ORM models
    schemas.py          Pydantic request/response schemas, incl. CustomerSummary for the manager page
    requirements.txt
    venv/               (gitignored; local dev SQLite file is backend/bankapp.db, also gitignored)
  frontend/
    public/brand/, public/favicon-*.png          Official DCCB logo (cropped from Documents/DCCB_LOGO.jpg: dccb-logo.png 256px, icon-192.png) + browser-tab icons. The logo is green on white, so on green/dark backgrounds (site header, kiosk) it sits on a white rounded badge
    vercel.json                                  Vercel build/output config + SPA rewrite so client-side routes don't 404 on refresh
    src/app/
      app.ts / app.html / app.scss              Shell: DCCB-VZM header (dark glass on customer pages), farm-photo hero banner on the home page only, theme switch (isManagerPage), renders account-page + <router-outlet>; on /kiosk renders only the outlet (no header, no sign-in, no session wait)
      app.routes.ts                              '' -> HomePage, 'manager' -> ManagerDashboard (managerGuard), 'kiosk' -> KioskPage (lazy loadComponent), '**' -> ''
      app.config.ts                              provideHttpClient + authInterceptor, provideRouter(routes)
      environments/                              environment.ts (dev, localhost API) / environment.prod.ts (prod, real backend URL) — swapped via angular.json's fileReplacements on a production build; every service reads apiBase from here instead of hardcoding a URL
      shared/thank-you/                          ThankYouService + ThankYouDialog (rendered once in app.html): "Thank you! You will get a call back from our <branch> branch" popup with the reference number, shown after every loan/deposit application (scheme cards, Bala Bhavishyath, loan form). OK / Escape / click outside closes it
      home-page/                                 Wraps deposit-schemes-page + loan-application-page; redirects a manager to /manager if they land here
      auth/
        models.ts, auth.service.ts, auth.interceptor.ts, manager.guard.ts
        phone-auth.service.ts                     Lazy-loaded Firebase phone sign-in (invisible reCAPTCHA, send/confirm code, returns ID token; Firebase session signed out at once). prepare() preloads Firebase + reCAPTCHA when the sign-in panel opens; the panel shows a "Waking up the server" hint if sending takes >5 s
        auth.service.ts re-verifies any localStorage-restored token via GET /auth/me before trusting it (verifying signal + whenReady() promise) — see docs/auth-and-manager.md
        account-page/                            "Sign in" dropdown: customers enter their mobile number -> SMS OTP -> signed in, or (first time) First name / Last name / Age / Branch; "Bank staff? Sign in with email" -> email OTP. Signed in: "Hello, <first name>", mobile, optional email (Add email -> code -> verified), branch (Change branch); signup has a required Branch dropdown sorted nearest-first via browser geolocation (location never leaves the browser) + a "📍 Map" Google Maps link; shows sign-out when signed in; navigates by role after login
      branches/
        models.ts, branch.service.ts              Branch type + GET /branches (fetched once, shareReplay)
        distance.ts                               Straight-line (haversine) km + Google Maps link builder — no API key, no library
      deposit-schemes/
        models.ts                                DepositScheme / RateSlab / CustomerType types
        calculators.ts                            FD/RD/doubling/flat-interest formulas, buildSchemeGrowthSeries()/schemeRate() (shared by scheme-card AND the kiosk — one source of maturity maths) + buildBalaBhavishyathStages
        deposit-schemes.data.ts                   8 standard scheme configs (source of truth for rates)
        deposit-application.service.ts            POST/GET for "apply for this deposit"
        chart-line/                               Chart.js line-chart wrapper (standard scheme cards); [dark] = light text/grid for dark backgrounds, [large] = kiosk-sized text
        stage-bar-chart/                          Chart.js grouped bar-chart wrapper (Investment vs Maturity per stage); [dark] / [large] as for chart-line
        scheme-card/                              Customer-type toggle + tenure slider (ladder only) + line chart + maturity value + Apply button; amount comes in via [globalAmount], clamped to the scheme's own range
        bala-bhavishyath-card/                    Dedicated card for the 21yr/3-stage children's scheme (not in DEPOSIT_SCHEMES — doesn't fit the shared model); amount also comes in via [globalAmount], clamped to its 500-10,000 installment range (minimum lowered from 1,000 on 2026-11-28)
        deposit-schemes-page/                     "Deposit Schemes" dropdown: one shared "Deposit Amount" field feeding every card, the standard grid, and the Bala Bhavishyath section below it
      loan-application/
        models.ts, loan-application.service.ts
        loan-application-page/                    "Apply for a Loan" dropdown + form (login-gated)
      manager/
        models.ts, manager.service.ts             CustomerSummary types + GET /manager/customers
        customer-contacts/                        Call log inside an expanded customer row: outcome + notes -> Save call; append-only history (GET/POST /manager/customers/{id}/contacts)
        callback-requests/                        Dashboard tab: kiosk call-back requests (New/Contacted/All, unverified-mobile tag, Mark contacted / Re-open, emits new-count for the tab badge)
        manager-dashboard/                        Routed page at /manager (not a dropdown), tabs Customers | Call-back requests: customer table (age, mobile, email, counts), expandable per-row to that customer's loan + deposit applications. Branch manager: own branch only. Super manager: all branches + Branch column + branch filter with per-branch counts
      kiosk/                                     Login-free touchscreen mode (see docs/kiosk.md)
        kiosk.config.ts, kiosk-text.ts            Branch (201), idle/reset timings; every bilingual EN/TE label (Telugu = unreviewed draft)
        _kiosk.scss                               Shared dark/glass look + mixins
        kiosk-photos.ts                           Background photo table (file + x/y focus of the person) + TILE_PHOTOS/LOAN_PHOTOS/SCHEME_PHOTOS for card photos; files in frontend/public/kiosk/*.webp and kiosk/cards/*.webp (Pexels, credits in docs/kiosk.md)
        kiosk-backdrop/, kiosk-welcome/           Full-screen cross-fading photo layer; the welcome (attract) screen
        callback.service.ts                       POST /callback-requests
        kiosk-page/                               Shell: header clock, photo band (hero) + content sheet, home, view @switch, 80s warning / 90s reset, touch hardening
        kiosk-deposits/, kiosk-children/          Calculators with number pad + dark charts; "I'm interested" -> call-back
        kiosk-loans/, kiosk-branches/             Loan tiles (placeholder blurbs); branches nearest-first with map QR codes
        kiosk-callback/                           Name/mobile/topic/consent form + honeypot + thank-you
        kiosk-phone/, kiosk-about/                Main-site QR; bank info (no invented contact details)
        number-pad/, letter-keyboard/, qr-code/   On-screen keypads (emit keys; applyPadKey/applyLetterKey) and SVG QR (qrcode-generator)
  docs/
    deposit-schemes.md      Deposit calculator spec: extracted rates, formulas, calc-type decisions, apply-flow
    loan-applications.md    Loan scheme research (DCCB sites), loan form spec, implementation status
    auth-and-manager.md     Auth design: email-OTP (Brevo) flow, signup-then-verify ordering, manager-by-email allowlist, RBAC, security caveats
    deployment.md           How to deploy: frontend on Vercel, backend on Render, step-by-step
    kiosk.md                Kiosk mode: screens, reset/no-links rules, call-back API + spam guards, Chrome kiosk-mode setup, what to change where
    branches.md             Reference data: DCCB-VZM's 24 branches (name, code, email, coordinates), transcribed from Documents/*.png; mirrors backend/branches.py
  Documents/                Source files: braches_1.png, branches_2.png (branch list scans); DCCB_LOGO.jpg (official bank logo, original)
  README.md              Beginner-friendly install (git/Python/Node/Angular) + setup + run instructions
  render.yaml             Render Blueprint: bankapp-db (free Postgres) + bankapp-backend web service and its env vars (see docs/deployment.md)
```

## Running locally

See **[README.md](README.md)** for full beginner-friendly instructions (installing Git/Python/Node/Angular from scratch, venv setup, etc). Quick reference once everything is installed:

Backend (Window 1):
```
cd backend
.\venv\Scripts\Activate
uvicorn main:app --reload
```
Runs at http://127.0.0.1:8000 and creates `bankapp.db` on first run. For email sign-in locally, set the key in the same window *before* starting uvicorn: `$env:BREVO_API_KEY="xkeysib-..."`. **Before login works, create a free Brevo account, then set the `BREVO_API_KEY` environment variable and fill in `FROM_EMAIL` and `SUPER_MANAGER_EMAILS` in `backend/manager_config.py`** (never commit the API key — GitHub push protection blocks it) — see docs/auth-and-manager.md. (No frontend config needed this time — the API key must stay backend-only.)

Frontend (Window 2):
```
cd frontend
ng serve
```
Runs at http://127.0.0.1:4200

## Feature 1: Deposit scheme calculator

Full spec, extracted interest-rate tables, and calculation formulas live in **[docs/deposit-schemes.md](docs/deposit-schemes.md)**.

Key decisions: quarterly compounding for all FD-type products; Double Plus Deposit is a fixed ~8y8m "doubling" product; green theme based on the DCCB-VZM logo. Each card also has an **Apply for this Deposit** button (login required) that records the submission — see Feature 3.

**Changed 2026-09-23:** replaced each card's own amount slider with a single "Deposit Amount" field at the top of the page (`deposit-schemes-page`), passed as `[globalAmount]` to every card. Each card clamps that shared value into its own valid range (e.g. SPL RD and Bala Bhavishyath cap it to their much smaller installment ranges) and shows a note when it does. The FD ladder card keeps its own tenure slider — only the amount control was unified. See docs/deposit-schemes.md for details.

## Feature 2: Loan applications

Full spec, research on real DCCB loan categories, and implementation status live in **[docs/loan-applications.md](docs/loan-applications.md)**. No real Vizianagaram rate data is published anywhere, so this is an intake form only (no rate calculation). Submitting requires login.

## Feature 3: Accounts, applications, and the manager page

Full design lives in **[docs/auth-and-manager.md](docs/auth-and-manager.md)**.

**Branches and roles (added 2026-11-05):**
- **customer** — picks a home branch (required) at signup. The dropdown lists all 24 branches, nearest first when the browser shares its location, with a "📍 Map" link.
- **manager** — any branch email in `backend/branches.py` (codes 202–225). Sees only customers of their own branch. Signs in with just email + OTP (no signup form: `request-otp` auto-creates staff accounts).
- **super_manager** — `SUPER_MANAGER_EMAILS` in `manager_config.py`: `saranravali@gmail.com`, `nivineeru228@gmail.com`, `vzmco201@dccbvzm.org` (the Head Office, branch 201). Sees every branch, with a filter.
- **Head Office (201) branch manager:** `vzm216@dccbvzm.org` (via `extra_manager_emails` in `branches.py`). **Changed 2026-11-30:** the scanned list's "216 Vizianagaram" was the Head Office counted twice — 216 was removed (24 branches, not 25), its email became H.O's branch manager, and `run_migrations()` moves any rows still on 216 to 201 (`MERGED_BRANCH_CODES`). Never reintroduce code 216.
- Branch scoping is enforced **server-side** in `GET /manager/customers`; the dashboard's filter is only a view. `GET /loan-applications` / `GET /deposit-applications` (unscoped lists) are super-manager only.
- Customers **can change their branch** in the account panel (`PATCH /auth/me/branch`, since 2026-11-28); their applications follow them (they belong to the customer), kiosk queries follow only on their verified mobile, and the new manager sees "Moved from …". Pre-branch accounts show under "No branch selected" (super managers only).
- Branch coordinates are **approximate** (town centre from OpenStreetMap) — see docs/branches.md.

**Changed 2026-11-29: customers = mobile only.** Customers sign in with their mobile number and the SMS code — nothing else (the extra email code is gone). First sign-in asks **first name, last name, age, branch**; the site addresses them by **first name** everywhere ("Account: Ravi", "Hello, Ravi", "Thank you, Ravi!"). Email is optional and can be **added later** in the account panel (`POST /auth/me/email` + `/auth/me/email/verify`, code to that address) — it does not sign them in. Customer email sign-in is refused (`/auth/request-otp` + `/auth/verify-otp` are staff-only; `/auth/signup` returns 410). An older email-signup account whose (unverified) mobile matches is linked on the first SMS sign-in, without an email code — a trade-off that follows from the user's mobile-only request, flagged to them (see docs/auth-and-manager.md). Staff: email only, as before.

**Changed 2026-11-28 (superseded 2026-11-29): email OR mobile.** One box takes an email or a mobile number; mobiles get an SMS code via Firebase (project `dccb-vzm-bank`). One person, one account: phone sign-in only opens an account whose mobile is *verified*; a mobile typed at email signup gets linked only after the account's email code is also entered; a verified mobile belongs to one account (partial unique index). Email optional at phone signup (verified if given). Managers/super managers: email only. 60 s resend wait, 5 codes/number/day (backend-checked; Firebase-side protections still needed). Full writeup in docs/auth-and-manager.md.

Summary: visitors sign in with **any email address + a one-time code** (no password, no third-party account, Gmail-only no longer required) — a new email signs up first (name/age/mobile) and *then* verifies; a returning email just verifies. Whether someone is a customer, branch manager or super manager is decided by their email (`SUPER_MANAGER_EMAILS` in `backend/manager_config.py`, branch emails in `backend/branches.py`), re-checked on every verification. A manager lands on its own **routed page** (`/manager`, not a dropdown) listing the registered customers they're allowed to see (own branch, or all for super managers), with age and contact info, expandable per customer to see what they applied for (or a "no applications yet" note if nothing). Customers can never reach `/manager` (client-side guard + 403 server-side) and a manager can never see the customer pages (redirected back to `/manager` if they try).

**Changed 2026-11-05 (major):** migrated from Firebase phone OTP to **email OTP via Brevo** — `/auth/firebase` and `/auth/complete-profile` are gone, replaced by `POST /auth/signup`, `POST /auth/request-otp`, `POST /auth/verify-otp`. The backend now generates/hashes/emails the code itself instead of delegating to a third-party SDK. A real bug was caught and fixed during this migration: a naive "overwrite an unverified row on signup retry" rule would have let anyone overwrite an existing account's profile just by knowing its email, since the new `email_verified` column defaults to `False` for every pre-existing row — fixed by staging signup data in `pending_*` columns that only become real once the OTP is actually verified. See docs/auth-and-manager.md for the full writeup, including a real production account's data that got corrupted by this bug before the fix (still pending restoration from the user).

**Changed 2026-11-03 (major, now superseded above):** migrated from Google Sign-In to phone OTP via Firebase. Kept for history in docs/auth-and-manager.md.

**Changed 2026-09-23 (major, now superseded above):** migrated from username/password to Google Sign-In only. Kept for history in docs/auth-and-manager.md.

**Changed 2026-09-23 (earlier, still current):** `/manager/customers` no longer filters to customers with ≥1 application — it returns everyone with `role="customer"`. Dashboard stats show both total registered customers and how many have actually applied.

**Recurring lesson (hit repeatedly across every migration in this app, including twice during the email-OTP one):** if a backend code change doesn't seem to take effect even though the edit is correct and the terminal logs a reload, check for a second orphaned `uvicorn`/`python` process still holding port 8000 (`Get-NetTCPConnection -LocalPort 8000` on Windows) before assuming the code is wrong — kill all of them and start one fresh instance.

Earlier password-auth-era fixes (CORS, inline validation, the `NG0203`/`NG0200` Angular DI pitfalls in the session-verification flow) are preserved in docs/auth-and-manager.md's history section — the specific forms/endpoints they mention no longer exist, but the lessons still apply.

## Feature 4: Kiosk mode (Head Office touchscreen)

Full spec in **[docs/kiosk.md](docs/kiosk.md)**. `/kiosk` is a login-free, portrait (1080×1920) touch UI over **real photos of farmers and paddy fields** (a clear photo band on top of each screen, content on a dark glass sheet below): deposits calculator, loans, children's savings, branches (map QR codes), "continue on your phone" QR, about. Visitors can **request a call back** (name + mobile + consent, no sign-in); requests land in the manager dashboard's **Call-back requests** tab, branch-scoped server-side (Head Office → super managers). Resets itself after 90 s idle, never shows links (QR codes instead), Telugu next to English (unreviewed draft in `kiosk-text.ts`). Built and verified 2026-11-05 (29 backend + 51 browser checks).

## Deployment

Full step-by-step guide in **[docs/deployment.md](docs/deployment.md)**: frontend deploys to **Vercel**, backend deploys to **Render** (a normal always-on server — not a fit for Vercel's serverless functions). Data lives in a **Postgres** database (`render.yaml` provisions a free one and auto-wires `DATABASE_URL`), not SQLite — Render's free web service instances have an ephemeral filesystem that resets on redeploy/spin-down, so a local `.db` file wouldn't survive. `backend/database.py` reads `DATABASE_URL` when set and falls back to local SQLite otherwise, so nothing changes for local dev. `CORS`/`SECRET_KEY` are similarly env-var-overridable (`ALLOWED_ORIGINS`, `SECRET_KEY`); the frontend's backend URL is set via `frontend/src/environments/environment.prod.ts`, swapped in automatically on a production build.

## Live deployment (as of 2026-11-05)

| Piece | Where | Notes |
|---|---|---|
| Code | GitHub `SaranTrKS/BankApp`, branch `main` | Every push to `main` auto-redeploys both Vercel and Render. |
| Frontend | Vercel, root directory `frontend/` → **`https://dccb-vzm-bank.vercel.app`** (stable domain, added 2026-11-05 under the project's Settings → Domains) | Static Angular build. **Has no env vars and needs none** — never put secrets here (anything in the frontend ships to every browser). Calls the backend at the URL in `frontend/src/environments/environment.prod.ts`. |
| Backend | Render web service `bankapp-backend` → `https://bankapp-backend-nboo.onrender.com` | Python 3.14 on Render, `rootDir: backend`. Free tier: sleeps after ~15 idle minutes, first request then takes 30-60s (measured 42 s on 2026-12-04). `/health` returns `{"status":"ok"}`. **Since 2026-12-04 the frontend pings `/health` on every page load (`wakeBackend()` in `app.ts`)** so it is usually awake before anyone asks for an SMS code; keep that ping. |
| Database | Render Postgres `bankapp-db` (free) | Wired into the backend as `DATABASE_URL` by the Blueprint. **Recreated empty on 2026-11-05** after the first free DB expired; **expect it to expire again ~2026-12-05.** Recovery steps in docs/deployment.md. |
| Email | Brevo transactional API | Sender `FROM_EMAIL` in `manager_config.py`. |

**Backend env vars (all set on Render → `bankapp-backend` → Environment):**
- `DATABASE_URL` — auto-wired from `bankapp-db` by `render.yaml`.
- `SECRET_KEY` — auto-generated by `render.yaml` (`generateValue: true`); signs our JWTs.
- `ALLOWED_ORIGINS` — the exact Vercel URL(s), comma-separated, no trailing slash. Must include `https://dccb-vzm-bank.vercel.app`, the stable domain. Per-deploy URLs like `https://bank-1iu6xk9vu-bank-app4.vercel.app` (`<project>-<hash>-<team>.vercel.app`) change between deploys, so don't rely on them. If you rename the Vercel domain, update `ALLOWED_ORIGINS` too, or the browser gets CORS errors. `sync: false` in `render.yaml`, so it's set only in the dashboard.
- `BREVO_API_KEY` — Brevo **API key** (starts `xkeysib-`). `sync: false`, dashboard only.

**Hard-won deployment lessons (all hit on 2026-11-05):**
- **Never commit a secret.** A hardcoded Brevo key got the push rejected by GitHub push protection (GH013). Fix was moving it to an env var and rewriting the *unpushed* commits (`git reset --soft <last-pushed-commit>` + recommit) — adding a new "remove key" commit on top does **not** work, because GitHub scans every pushed commit. Never use GitHub's "allow secret" link.
- **Brevo has two kinds of key.** `xsmtpsib-...` is an *SMTP* key (SMTP & API → SMTP tab) and does **not** work with the HTTP API this app uses — Brevo answers `401 {"message":"Key not found"}`. Use an *API* key, `xkeysib-...` (SMTP & API → **API Keys** tab).
- **Render's free Postgres expires after ~30 days.** The backend connects at import time (`Base.metadata.create_all` in `main.py`), so a dead DB makes the whole service hang/crash on startup (`could not translate host name "dpg-..."` in the logs, service marked "Failed").
- **A Blueprint "Manual Sync" re-applies every value in `render.yaml`.** It once reset `ALLOWED_ORIGINS` to a placeholder, which showed up as `OPTIONS /auth/... 400 Bad Request` (CORS preflight rejected). That's why `ALLOWED_ORIGINS` and `BREVO_API_KEY` are now `sync: false`.
- **Reading Render logs:** `OPTIONS ... 400` → CORS / `ALLOWED_ORIGINS`. `POST /auth/request-otp 404` → no account for that email (normal; frontend switches to signup). `POST /auth/signup` or `/auth/request-otp` `502` → Brevo refused the send; the `ERROR: Brevo rejected the send (...)` line just above it says why. `500 "Email sign-in isn't configured yet"` → `BREVO_API_KEY` unset.

## Conventions

- **Secrets go in environment variables, never in committed files** (`BREVO_API_KEY`, `SECRET_KEY`, `DATABASE_URL`). Locally set them in the terminal before `uvicorn`; in production set them on Render. Nothing secret ever goes in the frontend or on Vercel.

- Keep scheme/rate data in a single config file (`frontend/src/app/deposit-schemes/deposit-schemes.data.ts`) — don't hardcode rates in components.
- Prefer standalone Angular components, no NgModules.
- Don't commit `backend/venv/`, `backend/*.db`, or `frontend/node_modules/` (already gitignored).
- Auth is OTP only — email (Brevo) or mobile (Firebase Phone Auth). There is no password hashing in this app. Don't reintroduce a username/password path without discussing it first.
- Never treat an **unverified** email or mobile as identity: phone sign-in opens `mobile_verified` accounts, `_resync_role()` ignores unverified emails, an added email only counts after its code. **One documented exception (follows from the mobile-only request, flagged to the user 2026-11-29):** an older email-signup account's typed mobile is linked on its first SMS sign-in without an email code. Don't add new exceptions without asking.
- Customers are greeted by `display_name` (first name; falls back to the first word of `full_name`, then username). Keep `full_name` = "First Last" for the manager screens.
- To make someone a super manager, add their (lowercase) email to `SUPER_MANAGER_EMAILS` in `backend/manager_config.py`. Branch managers are defined by the branch emails in `backend/branches.py`. Never hardcode a manager account in the database.
- **Kiosk rules:** no `<a>` links on kiosk screens (use `app-qr-code`); keep all kiosk text in `kiosk-text.ts`; anything a visitor types must live inside a view that `KioskPage` destroys on reset; deposit maths must come from `buildSchemeGrowthSeries()` so the kiosk and main site never disagree.
- Branch data (codes, names, emails, coordinates) lives **only** in `backend/branches.py`; the frontend fetches it from `GET /branches`. Never copy the list into the frontend.
- Any endpoint that returns customer data to a manager must scope it by `branch_code` for plain managers — the frontend filter is not access control.
- Never add a boolean "verified"/"confirmed"-style column without considering what its default means for every pre-existing row — see the signup-overwrite bug in docs/auth-and-manager.md for what goes wrong when it's assumed to mean "never happened" instead of "column didn't exist yet."
- When adding a column to an existing model, add a corresponding step in `database.run_migrations()` (non-destructive `ALTER TABLE`) instead of deleting `bankapp.db` — the dev database may hold real test data worth keeping. Only delete it when you've confirmed (or the user confirms) it's disposable.
- **Update these docs at every checkpoint.** Whenever a feature/change reaches a working, verified state, update this file (structure, status, conventions) and the relevant file under `docs/` (spec, formulas, decisions, open items) as part of finishing the task — don't wait to be asked. The goal is for this repo to be self-contained context for any LLM or contributor picking it up cold.
