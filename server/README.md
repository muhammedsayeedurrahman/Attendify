# Server-side artifacts

These files are **not deployed by this repo**. They belong on the Vercel web/API server.

## What's in here

| Path | Purpose |
|---|---|
| `api/punch-init.js` | `POST /punch/init` — issues nonce + session-relevant data (S3) |
| `api/punch-commit.js` | `POST /punch/commit` — verifies nonce + HMAC, writes attendance, logs audit (S3) |
| `api/bind-device.js` | `POST /auth/bind-device` — register device on first login (S10) |
| `api/rebind-device.js` | `POST /auth/rebind-device` — admin-approved re-bind (S10) |
| `api/liveness-verify.js` | `POST /liveness/verify` — receive selfie, run face match (S12) |
| `api/anomaly-cron.js` | Scheduled function — pulls anomaly views, alerts admins (S8) |
| `lib/canonicalize.js` | Same canonical JSON serializer as mobile [lib/punchSign.js](../../lib/punchSign.js) |
| `lib/signing.js` | HMAC verify helper |

## Required environment variables on Vercel

```
SUPABASE_URL=                 # same as mobile's EXPO_PUBLIC_SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY=    # never ship to mobile — service role bypasses RLS
PUNCH_SESSION_SECRET_PEPPER=  # 32+ random bytes, used to derive per-session keys
ALERT_WEBHOOK_URL=            # Slack/Discord webhook for anomaly alerts
```

## Deployment steps

1. Copy this directory into your Vercel repo at `pages/api/` (or `app/api/` for App Router).
2. `npm install @supabase/supabase-js` in that repo.
3. Set the env vars in Vercel → Project Settings → Environment Variables.
4. Apply Supabase migrations from [../supabase/migrations/](../supabase/migrations/) via `supabase db push`.
5. Verify by curling the health endpoint and capturing one full nonce → commit flow.

## Migration order

| Order | File | Why |
|---|---|---|
| 1 | `supabase/migrations/20260426_001_audit_log.sql` | Required by every other endpoint |
| 2 | `supabase/migrations/20260426_002_user_devices.sql` | Required by bind/rebind |
| 3 | `supabase/migrations/20260426_003_anomaly_views.sql` | Read-only, can be applied last |

After migration 1, every code path that writes to `audit_log` will start working. Endpoints that try to write before the table exists will throw — applying the migration fixes them.
