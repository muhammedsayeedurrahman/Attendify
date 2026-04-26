// On-Duty (OD) request data access.

import { supabase } from "../supabase";

export async function listOdRequestsForStudent(studentId) {
  const { data, error } = await supabase
    .from("od_requests")
    .select("*, sessions:session_id(class_name), staff:staff_id(name)")
    .eq("student_id", studentId)
    .order("created_at", { ascending: false });

  if (error) return { ok: false, message: error.message, rows: [] };
  return { ok: true, rows: data || [] };
}

export async function listOdRequestsForStaff(staffId, status) {
  const { data, error } = await supabase
    .from("od_requests")
    .select("*, profiles:student_id(name, roll_number), sessions:session_id(class_name)")
    .eq("staff_id", staffId)
    .eq("status", status)
    .order("created_at", { ascending: false });

  if (error) return { ok: false, message: error.message, rows: [] };
  return { ok: true, rows: data || [] };
}

export async function setOdRequestStatus(requestId, action) {
  const { error } = await supabase
    .from("od_requests")
    .update({ status: action, reviewed_at: new Date().toISOString() })
    .eq("id", requestId);

  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function updateOdRequest(requestId, updates) {
  const { error } = await supabase
    .from("od_requests")
    .update(updates)
    .eq("id", requestId);

  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function bulkInsertOdRequests(rows) {
  const { error } = await supabase.from("od_requests").insert(rows);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}
