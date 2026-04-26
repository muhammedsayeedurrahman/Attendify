// Liveness selfie + active challenge.
//
// Defeats trusted-friend handoff: even if the friend is holding the phone,
// the captured selfie won't match the enrolled student's face on the server.
// Active challenge (random blink/turn) defeats photo-of-photo replay.
//
// This module is the orchestration layer. The actual UI lives in
// [screens/LivenessChallenge.js](../screens/LivenessChallenge.js). Server
// face-match runs on Vercel via [server/api/liveness-verify.js](../server/api/liveness-verify.js).
//
// Off-by-default: gated by env var EXPO_PUBLIC_REQUIRE_LIVENESS=true.

import * as FileSystem from "expo-file-system";

const CHALLENGES = [
    { id: "blink", instruction: "Blink twice slowly" },
    { id: "turn_left", instruction: "Turn your head to the LEFT" },
    { id: "turn_right", instruction: "Turn your head to the RIGHT" },
    { id: "smile", instruction: "Smile" },
];

export const LIVENESS_REQUIRED =
    process.env.EXPO_PUBLIC_REQUIRE_LIVENESS === "true";

export function pickChallenge() {
    return CHALLENGES[Math.floor(Math.random() * CHALLENGES.length)];
}

// Returns { ok, video_uri, challenge_id } on success.
// The component invokes this after user finishes the challenge.
export async function packageVideoForUpload(localUri, challengeId) {
    const info = await FileSystem.getInfoAsync(localUri);
    if (!info.exists) {
        return { ok: false, message: "Captured video not found." };
    }
    if (info.size > 10 * 1024 * 1024) {
        return { ok: false, message: "Video too large — keep clip under 3s." };
    }
    return { ok: true, video_uri: localUri, challenge_id: challengeId };
}
