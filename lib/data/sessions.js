// Session data access — staff session CRUD + student listing.
//
// This module is the only file outside lib/supabase.js that imports the
// Supabase client for `sessions` table operations. Screens MUST go through
// here, not call supabase.from('sessions') directly.
//
// To switch this module to route through Vercel later: add an env flag
// (USE_VERCEL_SESSIONS) and branch each function to call api.* instead.

import { supabase } from "../supabase";

export async function loadActiveSessionForStaff(staffId) {
  const { data, error } = await supabase
    .from("sessions")
    .select("*")
    .eq("staff_id", staffId)
    .eq("is_active", true)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return { ok: false, message: error.message };
  return { ok: true, session: data };
}

export async function listActiveSessionsForStudents() {
  const { data, error } = await supabase
    .from("sessions")
    .select("id, class_name, department, latitude, longitude, geofence_radius_m, grace_period_min, late_cutoff_min, started_at")
    .eq("is_active", true)
    .order("started_at", { ascending: false });

  if (error) return { ok: false, message: error.message, sessions: [] };
  return { ok: true, sessions: data || [] };
}

export async function listStaffSessionsWithCounts(staffId, opts = {}) {
  const { activeOnly, sinceIso, limit = 50 } = opts;
  let q = supabase
    .from("sessions")
    .select("*, attendance(count)")
    .eq("staff_id", staffId);

  if (activeOnly === true) q = q.eq("is_active", true);
  if (activeOnly === false) q = q.eq("is_active", false);
  if (sinceIso) q = q.gte("started_at", sinceIso);

  const { data, error } = await q
    .order("started_at", { ascending: false })
    .limit(limit);

  if (error) return { ok: false, message: error.message, sessions: [] };
  return { ok: true, sessions: data || [] };
}

export async function getSessionForOtpValidation(sessionId) {
  const { data, error } = await supabase
    .from("sessions")
    .select("otp_code, otp_expires_at, is_active, started_at, grace_period_min, late_cutoff_min")
    .eq("id", sessionId)
    .single();

  if (error || !data) return { ok: false, message: "Session not found" };
  return { ok: true, session: data };
}

export async function createSession(payload) {
  const { data, error } = await supabase
    .from("sessions")
    .insert(payload)
    .select()
    .single();

  if (error) return { ok: false, message: error.message };
  return { ok: true, session: data };
}

export async function endSession(sessionId) {
  const { error } = await supabase
    .from("sessions")
    .update({ is_active: false, closed_at: new Date().toISOString() })
    .eq("id", sessionId);

  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function rotateSessionOtp(sessionId, otpCode, expiresAt) {
  const { error } = await supabase
    .from("sessions")
    .update({ otp_code: otpCode, otp_expires_at: expiresAt })
    .eq("id", sessionId);

  if (error) return { ok: false, message: error.message };
  return { ok: true };
}
