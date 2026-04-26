// POST /punch/commit
//
// Request body:
//   {
//     nonce:      string,
//     payload:    { session_id, gps_lat, gps_lng, device_id, otp, ... },
//     signature:  HMAC-SHA256(session_secret, nonce + canonicalize(payload))
//   }
//
// The server is the source of truth. Even if the mobile app skipped every
// client-side check, this endpoint must independently verify:
//   - Auth: user is logged in and active.
//   - Replay: nonce is fresh, single-use.
//   - Signature: HMAC matches.
//   - Device binding: device_id matches user's bound device.
//   - Geofence: GPS within session radius.
//   - Cooldown: no recent punch from this user/device.
//   - Schedule: punch falls inside the session's start/late-cutoff window.
//   - Mock-GPS: payload.is_mock_location must be FALSE (mobile-supplied flag).
//
// Server timestamps the row using NOW(); client timestamps are NEVER trusted.

import { createClient } from "@supabase/supabase-js";
import { verifyPunchSignature } from "../lib/signing.js";

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const COOLDOWN_SECONDS = 120;
const MAX_GEOFENCE_RADIUS_M = 500;

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: "unauthenticated" });

  const { nonce, payload, signature } = req.body || {};
  if (!nonce || !payload || !signature) {
    return res.status(400).json({ error: "missing_fields" });
  }

  // 1. Verify nonce: exists, not expired, not used.
  const { data: nonceRow, error: nonceErr } = await supabase
    .from("punch_nonces")
    .select("*")
    .eq("nonce", nonce)
    .eq("user_id", userId)
    .maybeSingle();

  if (nonceErr || !nonceRow) {
    await audit({ event_type: "punch.rejected.replay", user_id: userId, payload });
    return res.status(401).json({ error: "invalid_nonce" });
  }
  if (nonceRow.used) {
    await audit({ event_type: "punch.rejected.replay", user_id: userId, payload });
    return res.status(409).json({ error: "nonce_already_used" });
  }
  if (new Date(nonceRow.expires_at) < new Date()) {
    return res.status(410).json({ error: "nonce_expired" });
  }

  // 2. Verify signature against stored session secret.
  const { data: secretRow } = await supabase
    .from("punch_session_secrets")
    .select("secret")
    .eq("user_id", userId)
    .single();

  if (!secretRow) return res.status(401).json({ error: "no_session_secret" });

  const sigOk = verifyPunchSignature({
    secretBase64: secretRow.secret,
    nonce,
    payload,
    signatureHex: signature,
  });
  if (!sigOk) {
    await audit({ event_type: "punch.rejected.signature", user_id: userId, payload });
    return res.status(401).json({ error: "bad_signature" });
  }

  // Mark nonce used (single-use).
  await supabase
    .from("punch_nonces")
    .update({ used: true, used_at: new Date().toISOString() })
    .eq("nonce", nonce);

  // 3. Mock-GPS rejection — mobile should have caught this; reject again here.
  if (payload.is_mock_location === true) {
    await audit({ event_type: "punch.rejected.mocked_gps", user_id: userId, payload });
    return res.status(400).json({ error: "mocked_gps" });
  }

  // 4. Device binding check.
  const { data: device } = await supabase
    .from("user_devices")
    .select("device_id")
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();

  if (!device) {
    await audit({ event_type: "punch.rejected.device_unbound", user_id: userId, payload });
    return res.status(423).json({ error: "device_not_bound" });
  }
  if (device.device_id !== payload.device_id) {
    await audit({ event_type: "punch.rejected.device_mismatch", user_id: userId, payload });
    return res.status(423).json({ error: "device_mismatch" });
  }

  // 5. Cooldown — same user or device must wait COOLDOWN_SECONDS.
  const cutoff = new Date(Date.now() - COOLDOWN_SECONDS * 1000).toISOString();
  const { data: recent } = await supabase
    .from("attendance")
    .select("id")
    .or(`student_id.eq.${userId},device_id.eq.${payload.device_id}`)
    .gte("created_at", cutoff)
    .limit(1);

  if (recent && recent.length > 0) {
    await audit({ event_type: "punch.rejected.cooldown", user_id: userId, payload });
    return res.status(429).json({ error: "cooldown", retry_after_s: COOLDOWN_SECONDS });
  }

  // 6. Session window + geofence.
  const { data: session } = await supabase
    .from("sessions")
    .select("*")
    .eq("id", payload.session_id)
    .single();

  if (!session || !session.is_active) {
    return res.status(410).json({ error: "session_not_active" });
  }

  const distance = haversineMeters(
    payload.gps_lat, payload.gps_lng,
    session.latitude, session.longitude
  );
  const radius = Math.min(session.geofence_radius_m || 200, MAX_GEOFENCE_RADIUS_M);
  if (distance > radius) {
    await audit({ event_type: "punch.rejected.geofence", user_id: userId,
                  payload: { ...payload, distance_m: Math.round(distance) } });
    return res.status(403).json({ error: "outside_geofence", distance_m: Math.round(distance) });
  }

  // 7. Window check.
  const sessionStart = new Date(session.started_at);
  const lateEnd = new Date(sessionStart.getTime() + (session.late_cutoff_min || 30) * 60_000);
  if (new Date() > lateEnd) {
    return res.status(410).json({ error: "session_window_closed" });
  }

  // 8. Insert attendance with SERVER timestamp (ignore any client-provided one).
  const status =
    new Date() > new Date(sessionStart.getTime() + (session.grace_period_min || 15) * 60_000)
      ? "late"
      : "present";

  const { data: inserted, error: insertErr } = await supabase
    .from("attendance")
    .insert({
      session_id: payload.session_id,
      student_id: userId,
      latitude: payload.gps_lat,
      longitude: payload.gps_lng,
      device_id: payload.device_id,
      status,
      verification_method: "otp+nonce",
      is_mock_location: false,
      created_at: new Date().toISOString(),  // server time only
    })
    .select()
    .single();

  if (insertErr) {
    return res.status(500).json({ error: "insert_failed" });
  }

  await audit({
    event_type: "punch.commit",
    user_id: userId,
    payload: { ...payload, attendance_id: inserted.id, status },
  });

  return res.status(200).json({ ok: true, status, attendance_id: inserted.id });
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function audit({ event_type, user_id, payload }) {
  await supabase.from("audit_log").insert({
    event_type,
    target_user_id: user_id,
    payload,
    device_id: payload?.device_id || null,
    gps_lat: payload?.gps_lat || null,
    gps_lng: payload?.gps_lng || null,
    is_mocked_gps: payload?.is_mock_location || null,
  });
}
