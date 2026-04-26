# Operational Runbook — Anti-Fraud Hardening

This document lists every **manual action** required to fully ship the anti-fraud plan from [plans/attendify-anti-fraud-hardening.md](plans/attendify-anti-fraud-hardening.md). Mobile-side and server-side code is already written in this repo. The actions below are infrastructure tasks no agent can do for you — they require dashboard access, signing keys, and production credentials.

Order matters. Don't skip ahead.

---

## Phase 0 — Credential rotation (do first, before anything else)

### 0.1 Rotate Supabase anon key

The leaked key is in this repo's git history. Even after the Phase 1 commits removed it from the working tree, anyone who clones the repo can extract it from history.

1. Log into [Supabase dashboard](https://app.supabase.com).
2. Project → Settings → API.
3. Click **"Reset anon key"**. Confirm.
4. Copy the new key.
5. Update local `.env` with the new key.
6. Update EAS / Expo build env: `eas env:create EXPO_PUBLIC_SUPABASE_ANON_KEY=new-key --environment production`.
7. Optional but recommended: rewrite the leaked key out of git history with `git filter-repo` (last-resort; affects all collaborators).

### 0.2 Configure server env vars on Vercel

Vercel Project → Settings → Environment Variables. Add:

| Variable | Where it comes from |
|---|---|
| `SUPABASE_URL` | Same as mobile's `EXPO_PUBLIC_SUPABASE_URL` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Settings → API → service role key. **NEVER ship to mobile.** |
| `PUNCH_SESSION_SECRET_PEPPER` | Generate: `openssl rand -base64 32` |
| `ALERT_WEBHOOK_URL` | Slack/Discord/email webhook for anomaly alerts |

Redeploy after adding.

---

## Phase 1 — Database migrations

Apply in numerical order. Review each migration file before running.

```bash
# From the repo root
supabase db push
```

Or apply manually via SQL editor in Supabase dashboard:

1. [supabase/migrations/20260426_001_audit_log.sql](supabase/migrations/20260426_001_audit_log.sql) — audit log
2. [supabase/migrations/20260426_002_user_devices.sql](supabase/migrations/20260426_002_user_devices.sql) — device binding
3. [supabase/migrations/20260426_003_anomaly_views.sql](supabase/migrations/20260426_003_anomaly_views.sql) — anomaly views (read-only, last)

You'll also need two extra tables that the route handlers reference:

```sql
-- Add to a new migration file before running punch-init.js / punch-commit.js:

CREATE TABLE punch_nonces (
  nonce       TEXT PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used        BOOLEAN NOT NULL DEFAULT FALSE,
  used_at     TIMESTAMPTZ
);
CREATE INDEX ON punch_nonces (expires_at);

CREATE TABLE punch_session_secrets (
  user_id        UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  secret         TEXT NOT NULL,
  issued_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at     TIMESTAMPTZ NOT NULL
);

CREATE TABLE device_rebind_requests (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requested_device_id      TEXT NOT NULL,
  reason                   TEXT,
  approval_token           TEXT NOT NULL UNIQUE,
  expires_at               TIMESTAMPTZ NOT NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

Cleanup cron (run daily):

```sql
DELETE FROM punch_nonces WHERE expires_at < NOW() - INTERVAL '1 hour';
DELETE FROM device_rebind_requests WHERE expires_at < NOW() - INTERVAL '7 days';
```

---

## Phase 2 — Deploy server endpoints

Files in [server/](server/) are NOT deployed by this repo. Copy them into your Vercel project repo:

| Source | Vercel destination |
|---|---|
| `server/api/punch-init.js` | `pages/api/punch/init.js` |
| `server/api/punch-commit.js` | `pages/api/punch/commit.js` |
| `server/api/bind-device.js` | `pages/api/auth/bind-device.js` |
| `server/api/rebind-device.js` | `pages/api/auth/rebind-device.js` |
| `server/api/liveness-verify.js` | `pages/api/liveness/verify.js` |
| `server/api/enroll-face.js` | `pages/api/enroll/face.js` |
| `server/lib/canonicalize.js` | `lib/canonicalize.js` |
| `server/lib/signing.js` | `lib/signing.js` |
| `server/native/server/verify-android.js` | `lib/integrity/verify-android.js` |
| `server/native/server/verify-ios.js` | `lib/integrity/verify-ios.js` |

Liveness verify is now wired to **AWS Rekognition** (free tier 5,000/month). Required env on Vercel:

```
AWS_ACCESS_KEY_ID
AWS_SECRET_ACCESS_KEY
AWS_REGION                  (e.g. us-east-1)
AWS_REKOGNITION_BUCKET      (S3 bucket holding enrollment selfies)
```

Required Vercel deps (add to package.json):

```
@aws-sdk/client-rekognition
@aws-sdk/client-s3
formidable
google-auth-library     # for Play Integrity
node-app-attest         # for App Attest
```

You also need ffmpeg available in the Vercel runtime — use `ffmpeg-static`:

```bash
npm install ffmpeg-static
# Update server/api/liveness-verify.js to point execFile at ffmpeg-static.path
```

---

## Phase 3 — Anomaly cron

Schedule a function that polls anomaly views and posts to your alert webhook:

**Option A — Supabase Scheduled Functions:**
Settings → Database → Cron Jobs:

```sql
SELECT cron.schedule(
  'anomaly-check',
  '*/5 * * * *',
  $$ SELECT net.http_post(
       url := current_setting('app.alert_webhook_url'),
       body := json_build_object(
         'multi_user_devices', (SELECT json_agg(t) FROM anomaly_multi_user_device t),
         'teleports',          (SELECT json_agg(t) FROM anomaly_teleport t),
         'mock_committed',     (SELECT json_agg(t) FROM anomaly_mock_location_committed t),
         'out_of_window',      (SELECT json_agg(t) FROM anomaly_out_of_window_punch t),
         'bursts',             (SELECT json_agg(t) FROM anomaly_burst t),
         'session_reuse',      (SELECT json_agg(t) FROM anomaly_session_device_reuse t)
       )::text
     ); $$
);
```

**Option B — Vercel Cron:** add a `vercel.json` cron entry hitting an `/api/anomaly-cron` endpoint that does the same query + webhook fan-out.

---

## Phase 4 — Custom dev build (required for S11 + S13)

Expo Go cannot run native modules. To enable Play Integrity, App Attest, and SSL pinning:

```bash
npx expo prebuild
# Creates /android and /ios native projects
```

After prebuild:

### 4.1 Play Integrity (Android)

Native Kotlin module is **already written** at [server/native/android/](server/native/android/). To wire:

1. [Google Cloud Console](https://console.cloud.google.com) → enable Play Integrity API.
2. Link your Android app's package (`com.ab_rar_6024.attendance_mobile`) to a Google Cloud project. Note the **project number** (12-digit).
3. Copy the Kotlin files into your Android project after `expo prebuild`:
   ```
   server/native/android/AttendifyIntegrityModule.kt
   server/native/android/AttendifyIntegrityPackage.kt
   → android/app/src/main/java/com/<your-pkg>/
   ```
4. Add to `android/app/build.gradle` dependencies:
   ```gradle
   implementation 'com.google.android.play:integrity:1.4.0'
   ```
5. Add to defaultConfig:
   ```gradle
   buildConfigField "String", "PLAY_INTEGRITY_PROJECT_NUMBER",
     "\"${project.findProperty('PLAY_INTEGRITY_PROJECT_NUMBER') ?: '0'}\""
   ```
6. Add `PLAY_INTEGRITY_PROJECT_NUMBER=<your-number>` to `gradle.properties` (gitignored) or as an EAS secret.
7. Register the package in `MainApplication.kt`:
   ```kotlin
   packages.add(AttendifyIntegrityPackage())
   ```
8. Replace the stub in [lib/attestation.js](lib/attestation.js) with the native bridge code from [server/native/README.md](server/native/README.md).
9. On the server, plug in [server/native/server/verify-android.js](server/native/server/verify-android.js) inside `punch-commit.js`. Set env: `GOOGLE_APPLICATION_CREDENTIALS_JSON`, `ANDROID_PACKAGE_NAME`.

### 4.2 App Attest (iOS)

Native Swift module is **already written** at [server/native/ios/](server/native/ios/). To wire:

1. Apple Developer Console → enable App Attest entitlement on your bundle ID.
2. After `expo prebuild`, copy:
   ```
   server/native/ios/AttendifyAttestModule.swift
   server/native/ios/AttendifyAttestModule.m
   → ios/Attendify/
   ```
3. Add to `ios/Attendify/Attendify.entitlements`:
   ```xml
   <key>com.apple.developer.devicecheck.appattest-environment</key>
   <string>production</string>
   ```
   (Use `development` for sandbox/testing.)
4. If `Attendify-Bridging-Header.h` doesn't exist, create one and reference it in Build Settings → Swift Compiler → Objective-C Bridging Header.
5. On the server, install `node-app-attest` and plug in [server/native/server/verify-ios.js](server/native/server/verify-ios.js) inside `punch-commit.js`. Set env: `IOS_BUNDLE_ID`, `APP_ATTEST_ENV`.

### 4.3 SSL Pinning

1. Get cert hash:
   ```bash
   openssl s_client -connect YOUR-PROD-DOMAIN:443 -servername YOUR-PROD-DOMAIN < /dev/null 2>/dev/null \
     | openssl x509 -noout -fingerprint -sha256
   ```
2. Convert to base64 and paste into `PIN_SET` in [lib/sslPinning.js](lib/sslPinning.js).
3. Pin at least 3 hashes (current + future rotations). Vercel uses Let's Encrypt — certs rotate every 60 days.
4. `npm install react-native-ssl-pinning`.
5. Migrate `api.js` from `fetch` to the `pinnedFetch` helper.

### 4.4 Build with EAS

```bash
eas build --platform all --profile production
```

---

## Phase 5 — Enable feature flags

Once each piece is deployed, flip env vars to enforce:

```env
# Mobile (.env, EAS production env)
EXPO_PUBLIC_REQUIRE_ATTESTATION=true
EXPO_PUBLIC_REQUIRE_LIVENESS=true
```

Server-side rejection of missing tokens should ramp gradually:

1. Day 1-7: log violations only, accept punches.
2. Day 8-14: warn user but accept.
3. Day 15+: reject.

---

## Phase 6 — Direct Supabase migration (S2) — ✅ DONE

All 6 mobile screens now route through [lib/data/](lib/data/) instead of importing the Supabase client directly. The architecture is:

```
screens/  ──►  lib/data/*.js  ──►  lib/supabase.js  ──►  Supabase
                       │
                       └──►  (later: api.js → Vercel → Supabase)
```

Verification:
```bash
# Should return 0 hits:
grep -rn "from \"@supabase\\|from '../../lib/supabase'\\|from '../../../lib/supabase'" --include="*.js" screens/
```

To complete the App→Web→Backend migration, switch each function in `lib/data/*.js` to call the corresponding Vercel endpoint instead of the Supabase client. Rough mapping:

| Data layer fn | Vercel endpoint |
|---|---|
| `loadActiveSessionForStaff` | `GET /sessions/active?staff_id=...` |
| `listActiveSessionsForStudents` | `GET /sessions/active` |
| `listStaffSessionsWithCounts` | `GET /sessions?staff_id=...&active=...&since=...` |
| `getSessionForOtpValidation` | `GET /sessions/:id/otp` |
| `createSession` | `POST /sessions` |
| `endSession` | `POST /sessions/:id/end` |
| `rotateSessionOtp` | `POST /sessions/:id/otp/rotate` |
| `listAttendanceForSession` | `GET /sessions/:id/attendance` |
| `existsAttendance` | `GET /attendance/exists?session_id=...&student_id=...` |
| `recordPunch` | `POST /punch/commit` (already exists, signed) |
| `upsertAttendanceManual` | `POST /attendance/manual` |
| `listOdRequestsForStudent` | `GET /od-requests?student_id=...` |
| `listOdRequestsForStaff` | `GET /od-requests?staff_id=...&status=...` |
| `setOdRequestStatus` | `POST /od-requests/:id/decide` |
| `updateOdRequest` | `PATCH /od-requests/:id` |
| `bulkInsertOdRequests` | `POST /od-requests/bulk` |
| `findStudentsByRollNumbers` | `POST /students/lookup` |
| `uploadOdProof` | `POST /od-proofs` (multipart) |
| `subscribeToSessionAttendance` | Server-Sent Events on `/sessions/:id/stream` |

Auth (`lib/auth.js`) deliberately keeps the Supabase JS client because Supabase Auth is a managed identity provider — proxying its session refresh through Vercel adds complexity without security benefit. Treat this as the architectural boundary: Auth = Supabase, Data = Vercel.

---

## Verification checklist

After each phase, verify:

| Phase | Check |
|---|---|
| 0 | `grep -rn "otsziniarslwgbvtzqoo" .` returns 0 hits in committed code. |
| 1 | `SELECT * FROM audit_log LIMIT 1;` succeeds (table exists). |
| 2 | `curl -X POST $API/punch/init` returns a nonce. |
| 3 | An anomaly intentionally triggered (e.g., 3 punches from same device) sends a webhook within 5 minutes. |
| 4.1 | Punch from rooted Android → server rejects with attestation error. |
| 4.2 | Punch from jailbroken iOS → server rejects. |
| 4.3 | MITM proxy with custom CA → app refuses to connect. |
| 5 | Logs show `attestation_required=true` enforced in production. |
| 6 | `grep -rn "from \"@supabase" --include="*.js" lib screens` returns 0 hits in mobile app. |

---

## Final fraud reduction estimate

After all phases shipped:

- **Casual fraud (Fake GPS, friend handoff):** ~90% blocked
- **Systematic fraud (one device → many users):** ~95% detected within 5 minutes
- **Determined attacker (rooted + Magisk + Frida):** ~30% blocked — this is the realistic ceiling for any consumer-phone attendance system

Beyond this, ROI drops sharply. Invest in process (random faculty roll-call, audit review cadence, penalty enforcement) over more code.
