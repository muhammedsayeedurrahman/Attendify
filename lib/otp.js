import { supabase } from "./supabase";

/**
 * Generate a random 4-digit OTP code.
 */
export function generateOTPCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

/**
 * Create or rotate OTP for a session.
 * Sets the OTP in the sessions table with a 60-second expiry.
 */
export async function rotateSessionOTP(sessionId) {
  const code = generateOTPCode();
  const expiresAt = new Date(Date.now() + 60 * 1000).toISOString();

  const { error } = await supabase
    .from("sessions")
    .update({
      otp_code: code,
      otp_expires_at: expiresAt,
    })
    .eq("id", sessionId);

  if (error) {
    return { success: false, msg: error.message };
  }

  return {
    success: true,
    code,
    expiresAt,
  };
}

/**
 * Validate an OTP code against a session.
 * Checks code match + expiry.
 */
export async function validateOTP(sessionId, submittedCode) {
  const { data: session, error } = await supabase
    .from("sessions")
    .select("otp_code, otp_expires_at, is_active")
    .eq("id", sessionId)
    .single();

  if (error || !session) {
    return { valid: false, msg: "Session not found" };
  }

  if (!session.is_active) {
    return { valid: false, msg: "Session has ended" };
  }

  if (!session.otp_code || !session.otp_expires_at) {
    return { valid: false, msg: "No OTP set for this session" };
  }

  if (session.otp_code !== submittedCode) {
    return { valid: false, msg: "Invalid OTP code" };
  }

  const now = new Date();
  const expires = new Date(session.otp_expires_at);
  if (now > expires) {
    return { valid: false, msg: "OTP has expired. Wait for the next code." };
  }

  return { valid: true };
}

/**
 * Calculate seconds remaining until OTP expires.
 */
export function getOTPSecondsRemaining(expiresAt) {
  if (!expiresAt) return 0;
  const remaining = Math.max(0, Math.floor((new Date(expiresAt) - Date.now()) / 1000));
  return remaining;
}
