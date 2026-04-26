-- Anomaly detection views.
-- The single highest-leverage defense per the plan: detect fraud after it
-- happens via cheap SQL. Run a cron (Supabase Scheduled Functions or pg_cron)
-- every 5 minutes that selects from these views and pushes alerts.
--
-- All views return rows that should be reviewed by an admin.

-- ─────────────────────────────────────────────────────────────────────────
-- 1) Multi-user device — same device punching for multiple students in 1h.
-- Catches "one student becomes the punch-in service for friends" pattern.
-- ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW anomaly_multi_user_device AS
SELECT
  device_id,
  COUNT(DISTINCT student_id) AS distinct_users,
  COUNT(*) AS punch_count,
  MIN(created_at) AS window_start,
  MAX(created_at) AS window_end,
  ARRAY_AGG(DISTINCT student_id) AS user_ids
FROM attendance
WHERE created_at > NOW() - INTERVAL '1 hour'
  AND device_id IS NOT NULL
GROUP BY device_id
HAVING COUNT(DISTINCT student_id) >= 3;

COMMENT ON VIEW anomaly_multi_user_device IS
  'Devices that punched for >=3 different students within the last hour.';

-- ─────────────────────────────────────────────────────────────────────────
-- 2) Teleport — same user punching from impossibly distant locations.
-- Threshold 200 km/h is faster than any commercial flight at low altitude.
-- ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW anomaly_teleport AS
WITH consecutive_punches AS (
  SELECT
    student_id,
    created_at,
    latitude,
    longitude,
    LAG(created_at)  OVER (PARTITION BY student_id ORDER BY created_at) AS prev_at,
    LAG(latitude)    OVER (PARTITION BY student_id ORDER BY created_at) AS prev_lat,
    LAG(longitude)   OVER (PARTITION BY student_id ORDER BY created_at) AS prev_lng
  FROM attendance
  WHERE created_at > NOW() - INTERVAL '24 hours'
    AND latitude IS NOT NULL AND longitude IS NOT NULL
)
SELECT
  student_id,
  prev_at,
  created_at,
  prev_lat, prev_lng,
  latitude, longitude,
  -- Haversine distance in km
  (2 * 6371 * ASIN(SQRT(
    POWER(SIN(RADIANS(latitude - prev_lat) / 2), 2) +
    COS(RADIANS(prev_lat)) * COS(RADIANS(latitude)) *
    POWER(SIN(RADIANS(longitude - prev_lng) / 2), 2)
  ))) AS distance_km,
  EXTRACT(EPOCH FROM (created_at - prev_at)) / 3600.0 AS hours_elapsed
FROM consecutive_punches
WHERE prev_at IS NOT NULL
  AND EXTRACT(EPOCH FROM (created_at - prev_at)) > 0
  AND (
    (2 * 6371 * ASIN(SQRT(
      POWER(SIN(RADIANS(latitude - prev_lat) / 2), 2) +
      COS(RADIANS(prev_lat)) * COS(RADIANS(latitude)) *
      POWER(SIN(RADIANS(longitude - prev_lng) / 2), 2)
    ))) /
    NULLIF(EXTRACT(EPOCH FROM (created_at - prev_at)) / 3600.0, 0)
  ) > 200;  -- > 200 km/h is impossible

COMMENT ON VIEW anomaly_teleport IS
  'Users whose successive punches imply travel >200 km/h.';

-- ─────────────────────────────────────────────────────────────────────────
-- 3) Mock-location punches that slipped through.
-- Should be 0 if mobile defenses work; non-zero indicates a defense failure.
-- ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW anomaly_mock_location_committed AS
SELECT
  id,
  student_id,
  session_id,
  device_id,
  created_at,
  latitude, longitude
FROM attendance
WHERE is_mock_location = TRUE
  AND created_at > NOW() - INTERVAL '7 days';

COMMENT ON VIEW anomaly_mock_location_committed IS
  'Punches recorded with is_mock_location=TRUE — defense failure indicator.';

-- ─────────────────────────────────────────────────────────────────────────
-- 4) Punches outside scheduled session window.
-- Indicates clock-spoofing, replay, or session-state bug.
-- ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW anomaly_out_of_window_punch AS
SELECT
  a.id,
  a.student_id,
  a.session_id,
  a.created_at AS punch_at,
  s.started_at AS session_started_at,
  s.closed_at  AS session_closed_at,
  s.late_cutoff_min
FROM attendance a
JOIN sessions s ON s.id = a.session_id
WHERE a.created_at > NOW() - INTERVAL '7 days'
  AND (
    a.created_at < s.started_at
    OR a.created_at > COALESCE(s.closed_at, s.started_at + (COALESCE(s.late_cutoff_min, 30) || ' minutes')::INTERVAL)
  );

COMMENT ON VIEW anomaly_out_of_window_punch IS
  'Punches recorded outside the session start..close window.';

-- ─────────────────────────────────────────────────────────────────────────
-- 5) Burst — high punch volume from one device in a short window.
-- ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW anomaly_burst AS
SELECT
  device_id,
  COUNT(*) AS punch_count,
  MIN(created_at) AS window_start,
  MAX(created_at) AS window_end
FROM attendance
WHERE created_at > NOW() - INTERVAL '1 minute'
  AND device_id IS NOT NULL
GROUP BY device_id
HAVING COUNT(*) >= 5;

COMMENT ON VIEW anomaly_burst IS
  'Devices that produced >=5 punches in the last minute.';

-- ─────────────────────────────────────────────────────────────────────────
-- 6) Same-device-different-user-same-session.
-- The classic "phone passed between students for the same class" pattern.
-- ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW anomaly_session_device_reuse AS
SELECT
  session_id,
  device_id,
  COUNT(DISTINCT student_id) AS distinct_users,
  ARRAY_AGG(DISTINCT student_id) AS user_ids,
  MIN(created_at) AS first_punch,
  MAX(created_at) AS last_punch
FROM attendance
WHERE created_at > NOW() - INTERVAL '7 days'
  AND device_id IS NOT NULL
GROUP BY session_id, device_id
HAVING COUNT(DISTINCT student_id) >= 2;

COMMENT ON VIEW anomaly_session_device_reuse IS
  'One device used by >=2 students in the same session — classic phone-passing.';
