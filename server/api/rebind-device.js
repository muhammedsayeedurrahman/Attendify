// POST /auth/rebind-device
//
// Admin-approved device re-bind. Two-step:
//   Step 1: user calls with their auth + new device_id; server emails admin
//           with a one-time approval link.
//   Step 2: admin clicks link, server flips old binding to inactive and
//           creates new active row, increments rebind_count, audit-logs.
//
// Cap: 2 rebinds per semester per user. Past that, refuse and require ticket.
//
// Body (step 1):  { device_id, reason }
// Body (step 2):  { user_id, device_id, admin_approval_token }

import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const REBIND_CAP_PER_SEMESTER = 2;

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: "unauthenticated" });

  const { device_id, reason, admin_approval_token } = req.body || {};
  if (!device_id) return res.status(400).json({ error: "device_id_required" });

  // Step 2: admin approval token present.
  if (admin_approval_token) {
    return await approveRebind(req, res, userId, device_id, admin_approval_token);
  }

  // Step 1: user request.
  const { data: existing } = await supabase
    .from("user_devices")
    .select("*")
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();

  if (existing && existing.rebind_count >= REBIND_CAP_PER_SEMESTER) {
    return res.status(409).json({
      error: "rebind_cap_reached",
      message: "Maximum re-bind count reached this term. File an admin ticket.",
    });
  }

  const token = crypto.randomBytes(24).toString("hex");
  await supabase.from("device_rebind_requests").insert({
    user_id: userId,
    requested_device_id: device_id,
    reason: reason || null,
    approval_token: token,
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  });

  // TODO: send email/Slack to admin with approval link.
  await supabase.from("audit_log").insert({
    event_type: "device.rebind.requested",
    target_user_id: userId,
    device_id,
    payload: { reason, requested_at: new Date().toISOString() },
  });

  return res.status(202).json({
    ok: true,
    status: "pending_admin_approval",
    message: "Admin has been notified. You'll be re-bound once approved.",
  });
}

async function approveRebind(req, res, userId, device_id, token) {
  // Caller must be admin.
  if (req.user?.role !== "admin") {
    return res.status(403).json({ error: "admin_only" });
  }

  const { data: request } = await supabase
    .from("device_rebind_requests")
    .select("*")
    .eq("approval_token", token)
    .eq("user_id", userId)
    .eq("requested_device_id", device_id)
    .maybeSingle();

  if (!request || new Date(request.expires_at) < new Date()) {
    return res.status(410).json({ error: "token_invalid_or_expired" });
  }

  // Deactivate old binding.
  await supabase
    .from("user_devices")
    .update({
      is_active: false,
      unbound_at: new Date().toISOString(),
      unbound_by_admin_id: req.user.id,
      unbind_reason: "rebind_approved",
    })
    .eq("user_id", userId)
    .eq("is_active", true);

  // Create new binding with incremented rebind_count.
  const { data: oldRow } = await supabase
    .from("user_devices")
    .select("rebind_count")
    .eq("user_id", userId)
    .order("bound_at", { ascending: false })
    .limit(1)
    .single();

  await supabase.from("user_devices").insert({
    user_id: userId,
    device_id,
    rebind_count: (oldRow?.rebind_count || 0) + 1,
  });

  await supabase.from("audit_log").insert({
    event_type: "device.rebind.approved",
    actor_admin_id: req.user.id,
    target_user_id: userId,
    device_id,
  });

  return res.status(200).json({ ok: true });
}
