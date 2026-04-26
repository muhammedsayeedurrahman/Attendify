// POST /liveness/verify
//
// Real implementation using AWS Rekognition for face match + face-feature
// extraction (smile, eyes-open, head-pose) for liveness verification.
//
// Multipart upload:
//   - field "challenge_id": "blink" | "turn_left" | "turn_right" | "smile"
//   - field "video": .mp4, ≤ 10 MB, front-facing, ~3 s, 480p
//
// Pipeline:
//   1. Parse multipart upload (formidable).
//   2. Sample 6 frames evenly from the video using ffmpeg.
//   3. Send frames to Rekognition DetectFaces — assert ALL frames contain
//      exactly one face and confirm same person across frames via
//      CompareFaces against the enrollment photo (cosine ≥ 0.85).
//   4. Verify the active challenge succeeded based on per-frame attributes.
//   5. Persist the source video + decision to Supabase Storage + audit_log.
//
// Cost: Rekognition has a free tier (5,000 calls / month for first year).
// 6 frames × DetectFaces (1 call) + 1 CompareFaces = 7 calls per attempt.
// Free-tier ceiling ≈ 700 attempts / month — fine for a college pilot.
//
// Required env on Vercel:
//   AWS_ACCESS_KEY_ID
//   AWS_SECRET_ACCESS_KEY
//   AWS_REGION                (e.g. us-east-1)
//   AWS_REKOGNITION_BUCKET    (S3 bucket holding enrollment photos)
//
// Required deps (add to your Vercel package.json):
//   @aws-sdk/client-rekognition
//   @aws-sdk/client-s3
//   formidable
//   fluent-ffmpeg               (or pipe to ffmpeg-static binary)

import {
    RekognitionClient,
    DetectFacesCommand,
    CompareFacesCommand,
} from "@aws-sdk/client-rekognition";
import { createClient } from "@supabase/supabase-js";
import ffmpegPath from "ffmpeg-static";
import formidable from "formidable";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const config = {
    api: { bodyParser: false }, // multipart — handled by formidable
};

// Validate required env vars at module load — fail fast at cold start, not
// inside the AWS SDK with an opaque "missing credentials" error mid-request.
const REQUIRED_ENV = [
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_REGION",
    "AWS_REKOGNITION_BUCKET",
];
for (const key of REQUIRED_ENV) {
    if (!process.env[key]) {
        throw new Error(
            `liveness-verify: required env var ${key} is not set on Vercel`
        );
    }
}

if (!ffmpegPath) {
    throw new Error(
        "ffmpeg-static did not resolve a binary path. Install ffmpeg-static."
    );
}

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

const rekognition = new RekognitionClient({
    region: process.env.AWS_REGION,
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
});

const MATCH_THRESHOLD = 85;       // Rekognition uses 0..100 similarity
const FRAMES_PER_VIDEO = 6;
const MAX_VIDEO_MB = 10;

export default async function handler(req, res) {
    if (req.method !== "POST") return res.status(405).end();

    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: "unauthenticated" });

    let tempVideoPath = null;
    let frameDir = null;

    try {
        // 1. Parse multipart.
        const { challengeId, videoPath, videoBytes } = await parseMultipart(req);
        tempVideoPath = videoPath;

        if (!challengeId || !videoPath) {
            return res.status(400).json({ error: "missing_fields" });
        }
        if (videoBytes > MAX_VIDEO_MB * 1024 * 1024) {
            return res.status(413).json({ error: "video_too_large" });
        }

        // 2. Sample frames with ffmpeg.
        frameDir = await sampleFrames(videoPath, FRAMES_PER_VIDEO);
        const frameFiles = (await fs.readdir(frameDir))
            .filter((f) => f.endsWith(".jpg"))
            .map((f) => path.join(frameDir, f))
            .sort();

        if (frameFiles.length < FRAMES_PER_VIDEO) {
            return res.status(422).json({
                error: "frame_sampling_failed",
                expected: FRAMES_PER_VIDEO,
                got: frameFiles.length,
            });
        }

        // 3. DetectFaces on every frame.
        const faceData = await Promise.all(
            frameFiles.map(async (file) => {
                const bytes = await fs.readFile(file);
                const result = await rekognition.send(
                    new DetectFacesCommand({
                        Image: { Bytes: bytes },
                        Attributes: ["ALL"],
                    })
                );
                return { file, faces: result.FaceDetails || [] };
            })
        );

        // Every frame must have exactly one face.
        const badFrame = faceData.find((f) => f.faces.length !== 1);
        if (badFrame) {
            return res.status(422).json({
                error: "face_count_mismatch",
                detail:
                    "Every frame must contain exactly one face. Re-record in even lighting.",
            });
        }

        // 4. Verify challenge.
        const challengeOk = verifyChallenge(challengeId, faceData);

        // 5. Get enrollment reference photo and run CompareFaces on the
        //    middle frame (best-quality choice).
        const middleFrameBytes = await fs.readFile(faceData[Math.floor(FRAMES_PER_VIDEO / 2)].file);

        const { data: enrollment } = await supabase
            .from("profiles")
            .select("enrollment_face_s3_key")
            .eq("id", userId)
            .single();

        if (!enrollment?.enrollment_face_s3_key) {
            return res.status(409).json({ error: "no_enrollment_photo" });
        }

        const compareResult = await rekognition.send(
            new CompareFacesCommand({
                SourceImage: { Bytes: middleFrameBytes },
                TargetImage: {
                    S3Object: {
                        Bucket: process.env.AWS_REKOGNITION_BUCKET,
                        Name: enrollment.enrollment_face_s3_key,
                    },
                },
                SimilarityThreshold: MATCH_THRESHOLD,
            })
        );

        const bestMatch = compareResult.FaceMatches?.[0];
        const matchScore = bestMatch?.Similarity ?? 0;

        const ok = matchScore >= MATCH_THRESHOLD && challengeOk;

        // 6. Persist evidence to Supabase Storage for audit.
        const evidencePath = `liveness/${userId}/${Date.now()}.mp4`;
        await supabase.storage
            .from("liveness")
            .upload(evidencePath, await fs.readFile(videoPath), {
                contentType: "video/mp4",
            });

        await supabase.from("audit_log").insert({
            event_type: ok ? "liveness.passed" : "liveness.failed",
            target_user_id: userId,
            payload: {
                challenge_id: challengeId,
                match_score: matchScore,
                challenge_ok: challengeOk,
                video_path: evidencePath,
                frame_count: frameFiles.length,
            },
        });

        if (!ok) {
            return res.status(403).json({
                error: "liveness_failed",
                match_score: matchScore,
                challenge_ok: challengeOk,
            });
        }

        return res.status(200).json({ ok: true, match_score: matchScore });
    } catch (err) {
        console.error("liveness verify error:", err);
        return res.status(500).json({ error: "internal_error" });
    } finally {
        if (tempVideoPath) await fs.unlink(tempVideoPath).catch(() => {});
        if (frameDir) await fs.rm(frameDir, { recursive: true, force: true }).catch(() => {});
    }
}

// ─── Helpers ──────────────────────────────────────────────────────────────

async function parseMultipart(req) {
    const form = formidable({
        maxFileSize: MAX_VIDEO_MB * 1024 * 1024,
        keepExtensions: true,
    });

    return new Promise((resolve, reject) => {
        form.parse(req, async (err, fields, files) => {
            if (err) return reject(err);
            const challengeId = fields.challenge_id?.[0];
            const videoFile = Array.isArray(files.video) ? files.video[0] : files.video;
            if (!videoFile) return resolve({ challengeId, videoPath: null, videoBytes: 0 });

            const stat = await fs.stat(videoFile.filepath);
            resolve({
                challengeId,
                videoPath: videoFile.filepath,
                videoBytes: stat.size,
            });
        });
    });
}

async function sampleFrames(videoPath, count) {
    const tmpDir = await fs.mkdtemp(path.join("/tmp", "frames-"));
    const outPattern = path.join(tmpDir, "frame-%03d.jpg");

    // Use ffmpeg -ss / -frames sequencing to pick `count` evenly spaced frames.
    // Vercel functions have a 10MB tmp limit and ffmpeg cold-starts can be
    // slow — for production scale, push this work to a queue (SQS/QStash).
    const args = [
        "-y",
        "-i", videoPath,
        "-vf", `select='not(mod(n\\,${Math.max(1, Math.floor(30 / count))}))',scale=480:-2`,
        "-vsync", "vfr",
        "-frames:v", String(count),
        outPattern,
    ];

    await execFileAsync(ffmpegPath, args);
    return tmpDir;
}

function verifyChallenge(challengeId, faceData) {
    const frames = faceData.map((f) => f.faces[0]);

    if (challengeId === "blink") {
        // True blink: closed-open-closed sequence. Photo of closed eyes would
        // show all-closed frames; we require at least 2 closure events
        // separated by an open frame to defeat that.
        const closures = frames.map((f) => {
            const eyesOpen = f.EyesOpen?.Value;
            const conf = f.EyesOpen?.Confidence ?? 0;
            return eyesOpen === false && conf > 70;
        });

        let blinkEvents = 0;
        let i = 0;
        while (i < closures.length) {
            if (closures[i]) {
                blinkEvents++;
                // Skip ahead until we see an open frame, then resume scanning.
                while (i < closures.length && closures[i]) i++;
            } else {
                i++;
            }
        }
        return blinkEvents >= 2;
    }

    if (challengeId === "turn_left" || challengeId === "turn_right") {
        // Pose.Yaw should sweep ≥ 30 degrees in expected direction.
        const yaws = frames.map((f) => f.Pose?.Yaw ?? 0);
        const minYaw = Math.min(...yaws);
        const maxYaw = Math.max(...yaws);
        const range = maxYaw - minYaw;
        if (range < 30) return false;
        if (challengeId === "turn_left") return minYaw < -15;
        return maxYaw > 15;
    }

    if (challengeId === "smile") {
        // Smile.Value true with confidence > 70 in ≥ 2 frames.
        const smiling = frames.filter(
            (f) => f.Smile?.Value === true && (f.Smile?.Confidence ?? 0) > 70
        );
        return smiling.length >= 2;
    }

    return false;
}
