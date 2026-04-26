// POST /enroll/face
//
// One-time enrollment: user uploads a clear, well-lit selfie. Server validates
// it has exactly one face, uploads to S3, stores the S3 key on the profile.
// All future liveness CompareFaces calls reference this image.
//
// Body: multipart with field "selfie" (.jpg, ≤ 4 MB).

import {
    RekognitionClient,
    DetectFacesCommand,
} from "@aws-sdk/client-rekognition";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import formidable from "formidable";
import fs from "node:fs/promises";

export const config = { api: { bodyParser: false } };

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);
const rek = new RekognitionClient({
    region: process.env.AWS_REGION,
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
});
const s3 = new S3Client({
    region: process.env.AWS_REGION,
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
});

const MAX_SELFIE_MB = 4;

export default async function handler(req, res) {
    if (req.method !== "POST") return res.status(405).end();

    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: "unauthenticated" });

    let selfiePath = null;
    try {
        const parsed = await parseMultipart(req);
        selfiePath = parsed.selfiePath;
        const selfieBytes = parsed.selfieBytes;
        if (!selfiePath) return res.status(400).json({ error: "missing_selfie" });
        if (selfieBytes > MAX_SELFIE_MB * 1024 * 1024) {
            return res.status(413).json({ error: "selfie_too_large" });
        }

        const bytes = await fs.readFile(selfiePath);

        // Validate face quality.
        const detect = await rek.send(
            new DetectFacesCommand({
                Image: { Bytes: bytes },
                Attributes: ["DEFAULT", "QUALITY"],
            })
        );

        const faces = detect.FaceDetails || [];
        if (faces.length !== 1) {
            return res.status(422).json({
                error: "face_count",
                detail: `Found ${faces.length} faces. Re-take a single-person photo.`,
            });
        }

        const f = faces[0];
        if ((f.Quality?.Sharpness ?? 0) < 50 || (f.Quality?.Brightness ?? 0) < 30) {
            return res.status(422).json({
                error: "low_quality",
                detail: "Photo too dark or blurry. Re-take in even lighting.",
            });
        }

        // Persist to S3.
        const key = `enrollment/${userId}/${Date.now()}.jpg`;
        await s3.send(
            new PutObjectCommand({
                Bucket: process.env.AWS_REKOGNITION_BUCKET,
                Key: key,
                Body: bytes,
                ContentType: "image/jpeg",
            })
        );

        // Update profile with the S3 key.
        const { error } = await supabase
            .from("profiles")
            .update({ enrollment_face_s3_key: key })
            .eq("id", userId);

        if (error) return res.status(500).json({ error: "profile_update_failed" });

        await supabase.from("audit_log").insert({
            event_type: "face_enrollment.completed",
            target_user_id: userId,
            payload: { s3_key: key, sharpness: f.Quality?.Sharpness, brightness: f.Quality?.Brightness },
        });

        return res.status(200).json({ ok: true });
    } catch (err) {
        console.error("enroll-face error:", err);
        return res.status(500).json({ error: "internal_error" });
    } finally {
        if (selfiePath) await fs.unlink(selfiePath).catch(() => {});
    }
}

async function parseMultipart(req) {
    const form = formidable({
        maxFileSize: MAX_SELFIE_MB * 1024 * 1024,
        keepExtensions: true,
    });
    return new Promise((resolve, reject) => {
        form.parse(req, async (err, fields, files) => {
            if (err) return reject(err);
            const file = Array.isArray(files.selfie) ? files.selfie[0] : files.selfie;
            if (!file) return resolve({ selfiePath: null, selfieBytes: 0 });
            const stat = await fs.stat(file.filepath);
            resolve({ selfiePath: file.filepath, selfieBytes: stat.size });
        });
    });
}
