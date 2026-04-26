-- One-device-per-user binding.
-- Enforces that a user can only have ONE active device at a time. Re-binding
-- to a new device requires admin OTP and is logged.
--
-- The mobile app generates a stable device_id (lib/deviceId.js) and posts it
-- on first login. The server verifies match on every subsequent auth/punch.

CREATE TABLE IF NOT EXISTS user_devices (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_id            TEXT NOT NULL,

  -- Bookkeeping.
  bound_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Soft delete: when a user re-binds to a new device, the old row is set
  -- inactive rather than deleted. Audit trail preserved.
  is_active            BOOLEAN NOT NULL DEFAULT TRUE,
  unbound_at           TIMESTAMPTZ,
  unbound_by_admin_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  unbind_reason        TEXT,

  -- Cap re-binds per semester to prevent the "lost phone" abuse pattern.
  rebind_count         INTEGER NOT NULL DEFAULT 0,

  -- Optional: push token, app version, OS version for forensics.
  push_token           TEXT,
  app_version          TEXT,
  os_version           TEXT,

  CONSTRAINT user_devices_active_unique
    UNIQUE NULLS NOT DISTINCT (user_id) DEFERRABLE INITIALLY DEFERRED
);

-- A user may have at most ONE active device at a time.
-- (Enforced via partial unique index — Postgres can't directly express this
-- in a constraint, so we use a unique index on user_id WHERE is_active.)
DROP INDEX IF EXISTS user_devices_one_active_per_user;
CREATE UNIQUE INDEX user_devices_one_active_per_user
  ON user_devices (user_id) WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS user_devices_device_idx
  ON user_devices (device_id) WHERE is_active = TRUE;

ALTER TABLE user_devices ENABLE ROW LEVEL SECURITY;

-- Users can read their own bindings.
CREATE POLICY user_devices_self_select ON user_devices
  FOR SELECT
  USING (auth.uid() = user_id);

-- Admins can read all.
CREATE POLICY user_devices_admin_select ON user_devices
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.id = auth.uid() AND p.role IN ('admin', 'staff_admin')
    )
  );

-- Inserts/updates only via service role from Vercel.
-- Drop the constraint on user_devices_active_unique that would have used
-- NULLS NOT DISTINCT (only PG15+); if your project is older PG, the partial
-- unique index above is the actual enforcer.
ALTER TABLE user_devices DROP CONSTRAINT IF EXISTS user_devices_active_unique;

COMMENT ON TABLE user_devices IS
  'One-active-device-per-user binding. Server-only writes. See plans/attendify-anti-fraud-hardening.md step S10.';
