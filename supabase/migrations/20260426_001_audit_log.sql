-- Audit log — append-only forensic record of every state-changing action.
-- Powers fraud investigation, compliance review, and post-hoc anomaly review.
--
-- Apply via: supabase db push  (or supabase migration up)
--
-- Retention: 90 days minimum. Add a scheduled cleanup if storage matters.

CREATE TABLE IF NOT EXISTS audit_log (
  id              BIGSERIAL PRIMARY KEY,
  occurred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Who did it. At least one of actor_user_id / actor_admin_id should be set.
  actor_user_id   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_admin_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,

  -- What happened.
  -- Allowed values (extend as needed):
  --   'punch.commit', 'punch.rejected.mocked_gps', 'punch.rejected.cooldown',
  --   'punch.rejected.geofence', 'punch.rejected.replay', 'punch.rejected.device_unbound',
  --   'session.create', 'session.end', 'session.otp_rotate',
  --   'device.bind', 'device.rebind.requested', 'device.rebind.approved',
  --   'override.create', 'integrity.failed',
  --   'flag.raised'
  event_type      TEXT NOT NULL,

  -- Target user/session/device. Nullable for system events.
  target_user_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  session_id      UUID,

  -- Context for forensics.
  device_id       TEXT,
  ip_address      INET,
  user_agent      TEXT,
  gps_lat         DOUBLE PRECISION,
  gps_lng         DOUBLE PRECISION,
  is_mocked_gps   BOOLEAN,

  -- Free-form structured payload (request body, server decision details, etc.).
  payload         JSONB
);

CREATE INDEX IF NOT EXISTS audit_log_occurred_at_idx
  ON audit_log (occurred_at DESC);

CREATE INDEX IF NOT EXISTS audit_log_target_user_idx
  ON audit_log (target_user_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS audit_log_event_type_idx
  ON audit_log (event_type, occurred_at DESC);

CREATE INDEX IF NOT EXISTS audit_log_device_idx
  ON audit_log (device_id, occurred_at DESC)
  WHERE device_id IS NOT NULL;

-- Row-Level Security: only service role can write. Reads restricted to admins.
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY audit_log_admin_select ON audit_log
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.id = auth.uid() AND p.role IN ('admin', 'staff_admin')
    )
  );

-- No INSERT/UPDATE/DELETE policies → only service-role bypass works,
-- preventing tampering by any authenticated client.

COMMENT ON TABLE audit_log IS
  'Append-only forensic audit log. Writes only via Vercel server with service role key. See plans/attendify-anti-fraud-hardening.md step S9.';
