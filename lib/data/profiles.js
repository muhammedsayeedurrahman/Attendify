// Profile lookups outside auth (auth itself stays in lib/auth.js since the
// Supabase Auth client cannot be cleanly proxied through Vercel without
// rolling our own JWT issuance — out of scope for this hardening pass).

import { supabase } from "../supabase";

export async function findStudentsByRollNumbers(rollNumbers) {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, roll_number")
    .in("roll_number", rollNumbers)
    .eq("role", "student");

  if (error) return { ok: false, message: error.message, students: [] };
  return { ok: true, students: data || [] };
}
