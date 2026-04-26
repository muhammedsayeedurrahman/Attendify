// POST /punch/init
//
// Request body (JSON):
//   { user_id: string }   ← derived from auth token in production; here for clarity
//
// Response:
//   { nonce: string, server_time: ISO string, expires_in_ms: 30000 }
//
// Stores the nonce in a short-lived table (or Redis) so /punch/commit can
// verify single-use. TTL: 30 seconds.

import { createClient } from "@supabase/supabase-js";
import { generateNonce } from "../lib/signing.js";

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  const userId = req.user?.id;  // populated by your auth middleware
  if (!userId) return res.status(401).json({ error: "unauthenticated" });

  const nonce = generateNonce();
  const expiresAt = new Date(Date.now() + 30_000).toISOString();

  const { error } = await supabase
    .from("punch_nonces")
    .insert({ nonce, user_id: userId, expires_at: expiresAt, used: false });

  if (error) return res.status(500).json({ error: "nonce_persist_failed" });

  return res.status(200).json({
    nonce,
    server_time: new Date().toISOString(),
    expires_in_ms: 30_000,
  });
}

// Required Supabase migration (add to migrations/ as a 4th file):
//
// CREATE TABLE punch_nonces (
//   nonce TEXT PRIMARY KEY,
//   user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
//   expires_at TIMESTAMPTZ NOT NULL,
//   used BOOLEAN NOT NULL DEFAULT FALSE,
//   used_at TIMESTAMPTZ
// );
// CREATE INDEX ON punch_nonces (expires_at);
//
// And a cleanup cron: DELETE FROM punch_nonces WHERE expires_at < NOW() - INTERVAL '1 hour';
