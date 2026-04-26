// POST /auth/bind-device
//
// First-login device registration. Subsequent attempts from a different
// device return 423 Locked → mobile shows "request admin re-bind" UI.
//
// Body: { device_id: string, push_token?: string, app_version?: string, os_version?: string }
// Response: { ok: true } | { error: 'device_locked', current_device_id: '...' }

import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: "unauthenticated" });

  const { device_id, push_token, app_version, os_version } = req.body || {};
  if (!device_id) return res.status(400).json({ error: "device_id_required" });

  // Look for an existing active binding.
  const { data: existing } = await supabase
    .from("user_devices")
    .select("*")
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();

  if (existing) {
    if (existing.device_id === device_id) {
      // Idempotent: same device re-confirming. Update last_seen.
      await supabase
        .from("user_devices")
        .update({
          last_seen_at: new Date().toISOString(),
          push_token: push_token ?? existing.push_token,
          app_version: app_version ?? existing.app_version,
          os_version: os_version ?? existing.os_version,
        })
        .eq("id", existing.id);

      return res.status(200).json({ ok: true, status: "refreshed" });
    }

    // Different device — locked.
    await supabase.from("audit_log").insert({
      event_type: "device.bind.rejected",
      target_user_id: userId,
      device_id,
      payload: { existing_device_id: existing.device_id, attempted_device_id: device_id },
    });

    return res.status(423).json({
      error: "device_locked",
      message:
        "Your account is bound to another device. Contact admin for a re-bind OTP if you have a new phone.",
    });
  }

  // First device — create the binding.
  const { error } = await supabase.from("user_devices").insert({
    user_id: userId,
    device_id,
    push_token,
    app_version,
    os_version,
  });

  if (error) return res.status(500).json({ error: "bind_failed" });

  await supabase.from("audit_log").insert({
    event_type: "device.bind",
    target_user_id: userId,
    device_id,
    payload: { app_version, os_version },
  });

  return res.status(200).json({ ok: true, status: "bound" });
}
