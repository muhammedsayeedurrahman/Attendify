# Blueprint: Attendify Anti-Fraud Hardening

**Objective:** Harden the Attendify attendance app against proxy/fraud attacks — VPN, GPS spoof, phone sharing, multi-device, replay, modded APK, and emulator abuse — with realistic, layered defenses.

**Owner:** Mobile + Vercel (web/API) + Supabase
**Generated:** 2026-04-26
**Mode:** Direct execution + git/PR (gh available)

---

## Brutal Reality Statement

| Goal | Realistic Outcome |
|---|---|
| Stop casual fraud (Fake GPS apps, lazy VPN, friend with phone) | ✅ ~85-90% blocked |
| Stop systematic fraud (one device → many users) | ✅ ~95% detected after the fact |
| Stop a determined attacker (rooted + Magisk Hide + Frida) | ❌ Cannot. Block at Play Integrity, accept residual loss |
| Stop trusted-friend-with-pre-enrolled-biometric handoff | ❌ Software-unsolvable. Random faculty roll-call only |
| Stop colluding admins | ❌ Process problem. 2-person rule + audit log |

**Design principle:** Server is god, client is liar. Every check the app does, the server re-validates. Anomaly detection > prevention for the residual 10-15%.

---

## Architecture Constraint

Per user clarification: `Mobile App → Vercel Web/API → Supabase`. The mobile app currently violates this in 8 files by importing the Supabase client directly. **Steps S2 and S3 must route those calls through Vercel.**

---

## Step Dependency Graph

```
S1 (secrets) ──┬──► S4 (mocked-GPS) ──► S5 (emulator) ──► S6 (biometric) ──► S7 (cooldown)
               │
               └──► S2 (Vercel routing) ──► S3 (server nonce + HMAC)
                              │
                              └──► S8 (anomaly queries) ──► S9 (audit log)
                                          │
                                          └──► S10 (one-device binding)

S11 (Play Integrity)  ─── parallel after S6
S12 (liveness selfie) ─── parallel after S6
S13 (SSL pinning)     ─── parallel after S6
S0  (housekeeping)    ─── parallel anytime
```

**Parallelizable:** S0 anytime; S11/S12/S13 after S6.
**Critical path:** S1 → S2 → S3 → S8 → S9 → S10.

---

## Step S0 — Housekeeping (parallel, do first or anytime)

**Tier:** default. **Effort:** 30 min. **Branch:** `chore/cleanup-stray-files`.

### Context brief
Repo root has three duplicate copies of screen files with no extensions: `HistoryScreen` (50 KB), `MainTabs` (12 KB), `loginscreen` (34 KB). The canonical versions live in `screens/`. README is the unedited Expo template.

### Tasks
1. Confirm root files are duplicates with `diff HistoryScreen screens/HistoryScreen.js`.
2. Delete the three stray root files.
3. Replace [README.md](README.md) with a real project description (name, stack, architecture, env-var requirements, dev/prod URLs).

### Verify
- `ls *.js *.json *.md` — no extensionless files remain.
- README mentions Supabase + Vercel architecture.

### Exit criteria
Repo root contains only project config (App.js, package.json, app.json, tsconfig.json, etc.) and the new README.

---

## Step S1 — Secrets to env vars

**Tier:** default. **Effort:** 1 hour. **Branch:** `security/env-vars`.

### Context brief
[lib/supabase.js:6-7](lib/supabase.js#L6-L7) hardcodes the Supabase URL and anon key. [api.js:13-14](api.js#L13-L14) hardcodes both LOCAL and PRODUCTION API URLs. `DEV_MODE` is toggled by editing source. There is no `.env`, no `expo-constants` config. The leaked anon key is in git history — it must be rotated **outside this repo** in the Supabase dashboard.

### Tasks
1. Create `.env.example` with `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_API_URL_LOCAL`.
2. Update [lib/supabase.js](lib/supabase.js) to read from `process.env.EXPO_PUBLIC_*`. Throw at module load if missing.
3. Update [api.js](api.js) — replace `DEV_MODE` constant with `process.env.EXPO_PUBLIC_API_URL_OVERRIDE` env detection (or `__DEV__` from React Native).
4. Add `.env` to [.gitignore](.gitignore) (already covers `.env*.local`; add `.env` directly).
5. Update [app.json](app.json) `extra` block as fallback for non-EXPO_PUBLIC vars.

### Manual user action (must happen outside repo)
- **Rotate the leaked Supabase anon key** in Supabase dashboard → Settings → API → "Reset anon key."
- Add new key to local `.env` and to Vercel/EAS environment configs.

### Verify
- `grep -rn "otsziniarslwgbvtzqoo" .` returns zero matches.
- `npx expo start` boots without hardcoded creds.

### Exit criteria
Zero hardcoded credentials in source. App reads from env vars. Old key rotated.

---

## Step S2 — Route Supabase calls through Vercel

**Tier:** strongest (architectural). **Effort:** 1 week. **Branch:** `arch/route-through-vercel`.

### Context brief
8 mobile-app files import `lib/supabase.js` directly: `lib/auth.js`, `lib/otp.js`, `screens/student/{ODRequestScreen,StudentHomeScreen}.js`, `screens/staff/{ODManageScreen,StaffHomeScreen,StaffHistoryScreen,SessionScreen}.js`. Per the architecture constraint, all these reads/writes must route through Vercel endpoints. This step requires **paired changes in the Vercel repo** (not in this one).

### Tasks (mobile)
1. For each Supabase query in the 8 files, define a Vercel REST endpoint contract.
2. Add the endpoint to [api.js](api.js).
3. Replace direct `supabase.from(...)` call with the new `api.foo(...)` call.
4. Once all callers migrated, remove `lib/supabase.js` from app — Supabase client lives only on Vercel.

### Tasks (Vercel — separate repo, document here)
1. Implement matching endpoints with row-level-security checks.
2. Use Supabase **service role key** server-side (never ship to client).

### Verify
- `grep -rn "from \"@supabase" --include="*.js" .` — zero matches outside `lib/supabase.js` (which gets deleted last).
- All screens functional via Vercel calls only.

### Exit criteria
No `supabase-js` imports in mobile app. All data access via Vercel.

### Rollback
Revert branch. Supabase direct-call code path still works because mobile keeps the lib file until last commit.

---

## Step S3 — Server nonce + HMAC for punch requests

**Tier:** strongest. **Effort:** 3 days. **Branch:** `security/replay-protection`.
**Depends on:** S1, S2.

### Context brief
Anyone with mitmproxy can capture a successful punch-in request and replay it later from any location. There is no nonce, no signature, no expiry. Punches accept client-supplied timestamps.

### Tasks (mobile)
1. Add `POST /punch/init` call returning `{nonce, server_time, expires_in_ms: 30000}`.
2. Sign `{nonce, gps_lat, gps_lng, device_token, biometric_token}` with HMAC-SHA256 using a per-session key (issued at login, stored in `expo-secure-store`).
3. Send signed payload to `POST /punch/commit`.

### Tasks (Vercel)
1. Generate cryptographically random nonce, store in Redis/Supabase with 30s TTL.
2. Validate signature, nonce freshness, server-side timestamp.
3. Reject if nonce reused, expired, or signature invalid.
4. **Trust only server time. Drop any client `timestamp` field.**

### Verify
- Replay a captured request → server returns 401.
- Wait 31 seconds, retry → server returns 410 Gone.

### Exit criteria
No accepted punch without fresh server nonce + valid HMAC.

---

## Step S4 — Reject mocked GPS

**Tier:** default. **Effort:** 30 min. **Branch:** `security/reject-mocked-gps`.

### Context brief
[lib/geofence.js](lib/geofence.js) checks distance but never inspects `coords.mocked`. Free apps like *Fake GPS Location* set this flag on stock Android. iOS doesn't expose the flag — handled by S11 (App Attest).

### Tasks
1. In `lib/geofence.js`, after `Location.getCurrentPositionAsync()`, check `position.mocked === true` (Android only).
2. Return `{ok: false, reason: 'mocked_location'}` if true.
3. Log the attempt with device ID for server-side audit.
4. Display user-facing error: "Mock locations detected. Disable Developer Options → Mock Location app, then retry."

### Verify
- Install Fake GPS app, enable mock location, attempt punch → rejected.
- Disable mock, retry → succeeds.

### Exit criteria
Mocked-location punches rejected on Android. iOS unchanged (covered by S11).

---

## Step S5 — Reject emulators

**Tier:** default. **Effort:** 30 min. **Branch:** `security/reject-emulator`.
**Depends on:** S4.

### Context brief
Bluestacks, Android Studio emulator, and iOS Simulator can spoof GPS via emulator settings, bypassing all client checks. `expo-device` exposes `Device.isDevice` (false on emulator).

### Tasks
1. `npm install expo-device` if not already present (it's transitively installed; verify).
2. At app boot in [App.js](App.js), check `Device.isDevice`. If false, show a blocking screen: "Attendify cannot run on emulators."
3. Also reject in punch flow as defense-in-depth.

### Verify
- Run on Android Studio emulator → blocked.
- Run on physical device → works normally.

### Exit criteria
App refuses to function on emulators.

---

## Step S6 — Force biometric at every punch

**Tier:** default. **Effort:** 1 day. **Branch:** `security/biometric-at-punch`.
**Depends on:** S5.

### Context brief
`expo-local-authentication` is installed but only used at login. Punch-in currently doesn't require fresh biometric. A friend holding an unlocked phone can punch without re-authentication.

### Tasks
1. In [screens/PunchScreen.js](screens/PunchScreen.js), wrap the punch button handler in `await LocalAuthentication.authenticateAsync({ promptMessage: 'Confirm attendance', disableDeviceFallback: true, cancelLabel: 'Cancel' })`.
2. `disableDeviceFallback: true` forces biometric (not PIN/password).
3. Pass the auth result token to the server as `biometric_token` (server can't independently verify it but it goes into the audit log).
4. Same change in `screens/student/StudentHomeScreen.js` punch path.
5. Same change in `screens/staff/StaffHomeScreen.js` punch path.

### Verify
- Tap punch → biometric prompt appears.
- Cancel biometric → punch fails.
- Pass biometric → punch proceeds.

### Exit criteria
Every punch requires fresh biometric (no PIN fallback). Logged server-side.

### Limitation noted
A user who pre-enrolled their friend's biometric can still hand off the phone. **This is not solvable in software.** Mitigation: random faculty roll-call (process, not code).

---

## Step S7 — Cooldown windows

**Tier:** default. **Effort:** 2 hours. **Branch:** `security/cooldown`.
**Depends on:** S3 (server enforcement).

### Context brief
Without cooldown, one phone could be passed between 10 students in 30 seconds. Server should enforce minimum gap between punches from the same device, and same user.

### Tasks (Vercel)
1. Reject `POST /punch/commit` if same `device_id` punched within last 120 seconds.
2. Reject if same `user_id` punched within last 120 seconds (different attack: same user multiple devices).

### Tasks (mobile)
1. Show user-friendly error: "Please wait N seconds before retrying."

### Verify
- Punch twice rapidly → second is rejected with 429.

### Exit criteria
Server enforces 120s gap. Reduces phone-passing attack window.

---

## Step S8 — Server-side anomaly queries

**Tier:** strongest (queries) / default (cron). **Effort:** 3 days. **Branch:** Vercel repo only.
**Depends on:** S2, S3.

### Context brief
The single highest-leverage defense. All queries run on the Vercel/Supabase side; mobile app needs no changes. Detects fraud after the fact, which is sufficient — penalties + visibility deter future attempts.

### Anomaly queries to implement
1. **Multi-user device:** same `device_id` → ≥3 distinct `user_id` in 1 hour.
2. **Teleport:** GPS speed > 200 km/h between two consecutive punches by same user.
3. **IP/GPS mismatch:** server IP-geolocate request, compare to GPS coords. >200 km mismatch flagged.
4. **Out-of-window:** punch outside any scheduled class window for that user.
5. **Burst:** ≥10 punches from same IP in 60 seconds.
6. **Repeat-device-different-user-same-class:** same device, different user, same scheduled class slot.

### Tasks
1. Add SQL views or scheduled functions on Supabase.
2. Email/Slack alert to admin when any anomaly fires.
3. Dashboard page on Vercel to review flagged punches.

### Exit criteria
Anomalies surface in admin inbox within 5 minutes of detection. Last 30 days of historical data backfilled and reviewed for existing fraud patterns.

---

## Step S9 — Audit log

**Tier:** default. **Effort:** 1 day. **Branch:** Vercel repo + new Supabase migration.
**Depends on:** S8.

### Context brief
Forensic visibility. Every punch, override, device re-bind, and admin action gets a permanent append-only row.

### Schema
```sql
CREATE TABLE audit_log (
  id BIGSERIAL PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_user_id UUID,
  actor_admin_id UUID,
  event_type TEXT NOT NULL, -- 'punch', 'override', 'device_rebind', 'flag_raised', etc.
  target_user_id UUID,
  device_id TEXT,
  ip_address INET,
  gps_lat DOUBLE PRECISION,
  gps_lng DOUBLE PRECISION,
  payload JSONB
);
CREATE INDEX ON audit_log (occurred_at DESC);
CREATE INDEX ON audit_log (target_user_id, occurred_at DESC);
```

### Exit criteria
Every state-changing action logged. RLS prevents tampering. 90-day retention minimum.

---

## Step S10 — One-device-per-user binding

**Tier:** default. **Effort:** 2 days. **Branch:** `security/device-binding`.
**Depends on:** S9.

### Context brief
[lib/deviceId.js](lib/deviceId.js) generates a client-side ID — meaningless without server enforcement. Need server-side row tying `user_id ↔ device_id`. Re-binding requires admin OTP and appears in audit log.

### Tasks (mobile)
1. At first login, send device ID + push token to `POST /auth/bind-device`.
2. On subsequent logins from a different device, server returns 423 Locked.
3. Mobile shows "New device detected. Request admin re-bind" → admin grants OTP.

### Tasks (Vercel + Supabase)
1. New `user_devices` table.
2. `POST /auth/rebind` requires admin OTP, increments rebind counter, logs to audit.
3. Cap: max 2 rebinds per semester per user.

### Exit criteria
A user cannot have two active devices simultaneously.

---

## Step S11 — Play Integrity (Android) + App Attest (iOS)

**Tier:** strongest. **Effort:** 5 days. **Branch:** `security/attestation`.
**Depends on:** S6. **Parallel with:** S12, S13.
**Requires custom dev build** (no longer Expo Go compatible).

### Context brief
The only real defense against rooted/jailbroken phones, modded APKs, and many spoofing toolchains. Without this, all client-side checks are bypassable.

### Tasks
1. Eject from Expo Go → use `expo prebuild` or custom dev client.
2. Add native module: `react-native-google-play-integrity` (or roll Kotlin module).
3. Add iOS App Attest via `DCAppAttestService`.
4. On punch: client requests attestation token, sends to server.
5. Server verifies token with Google/Apple APIs. Reject if device fails attestation.

### Verify
- Attempt punch from rooted Android → rejected.
- Attempt from jailbroken iOS → rejected.

### Exit criteria
All punches require valid attestation token. Failure rate logged.

---

## Step S12 — Liveness selfie + face match

**Tier:** strongest. **Effort:** 1 week. **Branch:** `security/liveness`.
**Depends on:** S6. **Parallel with:** S11, S13.

### Context brief
Defeats trusted-friend handoff in most cases. `expo-camera` is installed. Active liveness (random blink/turn challenge) defeats photo replay.

### Tasks (mobile)
1. At enrollment, capture reference selfie. Store hash + image on Vercel.
2. At punch, after biometric, present camera with random challenge ("blink twice", "turn head left").
3. Capture short video (3s), upload to Vercel.

### Tasks (Vercel)
1. Run face-detection model (Google ML Kit Face Detection or AWS Rekognition free tier) to confirm liveness signals satisfied.
2. Run face-match against enrollment photo. Threshold ≥ 0.85 cosine similarity.
3. Reject mismatch or failed liveness.

### Limitation
Defeated by deepfake video (low priority for college). False reject rate ~1-3%.

### Exit criteria
Liveness selfie required at every punch. Mismatches rejected and logged.

---

## Step S13 — SSL certificate pinning

**Tier:** default. **Effort:** 1 day. **Branch:** `security/ssl-pinning`.
**Depends on:** S6 (custom dev build prereq). **Parallel with:** S11, S12.

### Context brief
Prevents MITM attacks where attacker installs a custom CA on the phone. With root + Frida, pinning can still be bypassed — but raises the bar.

### Tasks
1. Use `react-native-ssl-pinning` or fetch wrapper with cert hash check.
2. Pin to Vercel's cert chain SHA-256.
3. Pin both leaf and intermediate (cert rotation safety).

### Exit criteria
App refuses to connect via cert that doesn't match pin set. CI test verifies.

---

## Invariants (verified after every step)

- ✅ No hardcoded secrets in source.
- ✅ All existing tests pass (… once tests exist; see Phase 4).
- ✅ App boots in dev mode without crash.
- ✅ Existing punch flow still works for legitimate users.
- ✅ No new ESLint errors.

---

## Anti-patterns to avoid

- ❌ Trusting client-supplied timestamps anywhere.
- ❌ Validating GPS distance only on the client.
- ❌ Storing the Supabase anon key in source even after rotation.
- ❌ Using SSID match without BSSID match.
- ❌ Custom obfuscation as a substitute for Play Integrity.
- ❌ Blocking punches based on IP-VPN heuristics that hostel-NAT users will trip.
- ❌ Permanent device locking with no re-bind path (locks out legitimate phone-replacement cases).
- ❌ Half-finished migration: leaving direct Supabase calls in some screens "for now."

---

## Out-of-scope (explicitly will not do)

- ML deepfake detection.
- Hardware-backed key attestation beyond Play Integrity.
- Continuous background location tracking.
- VPN-IP blocklists.
- "Detect everything possible" — diminishing returns destroy UX.

---

## Realistic prevention scorecard at each milestone

| After… | Casual fraud blocked | Systematic fraud detected | Determined attacker |
|---|---|---|---|
| S0 + S1 | 0% | 0% | 0% |
| Through S7 (no Vercel work) | ~50% | ~10% | 0% |
| Through S10 (Vercel done) | ~75% | ~90% | ~5% |
| Through S13 (full stack) | ~90% | ~95% | ~30% |

**Realistic ceiling:** ~90% / 95% / 30%. Stop adding defenses past this point — invest in policy + audit instead.
