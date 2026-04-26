// Attendance data access — punch reads/writes.
//
// CRITICAL: this module is currently the last line of defense for duplicate
// punches and direct attendance writes. Once the Vercel signed-punch endpoint
// (server/api/punch-commit.js) is live, the `recordPunch` function below
// should switch to calling api.commitSignedPunch() instead, so server can
// re-validate everything.

import { supabase } from "../supabase";

export async function listAttendanceForSession(sessionId) {
  const { data, error } = await supabase
    .from("attendance")
    .select("*, profiles:student_id(name, roll_number)")
    .eq("session_id", sessionId)
    .order("punch_in_at", { ascending: true });

  if (error) return { ok: false, message: error.message, rows: [] };
  return { ok: true, rows: data || [] };
}

export async function existsAttendance(sessionId, studentId) {
  const { data, error } = await supabase
    .from("attendance")
    .select("id")
    .eq("session_id", sessionId)
    .eq("student_id", studentId)
    .limit(1);

  if (error) return { ok: false, message: error.message, exists: false };
  return { ok: true, exists: (data?.length || 0) > 0 };
}

export async function recordPunch(payload) {
  const { error } = await supabase.from("attendance").insert(payload);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function upsertAttendanceManual({ sessionId, studentId }) {
  // Explicit onConflict — the table's natural unique constraint is on
  // (session_id, student_id), not the synthetic primary key. Without this,
  // upsert would fall back to PK and create duplicate ghost rows.
  const { error } = await supabase
    .from("attendance")
    .upsert(
      {
        session_id: sessionId,
        student_id: studentId,
        status: "present",
        verification_method: "manual",
      },
      { onConflict: "session_id,student_id" }
    );
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}
