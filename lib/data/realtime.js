// Realtime subscription wrapper — abstracts Supabase Realtime so SessionScreen
// doesn't import the supabase client directly. If you migrate to a different
// realtime backend (Pusher, Ably, your own WebSocket via Vercel), only this
// file changes — call sites stay the same.

import { supabase } from "../supabase";

export function subscribeToSessionAttendance(sessionId, onInsert) {
  const channel = supabase
    .channel(`attendance-${sessionId}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "attendance",
        filter: `session_id=eq.${sessionId}`,
      },
      onInsert
    )
    .subscribe();

  return {
    unsubscribe: () => {
      // removeChannel returns a promise — we don't await but at least surface
      // failures (e.g. WebSocket already closed) so they don't vanish.
      Promise.resolve(supabase.removeChannel(channel)).catch((err) => {
        console.warn("realtime unsubscribe failed:", err?.message || err);
      });
    },
  };
}
