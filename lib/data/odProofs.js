// OD proof image upload — abstracts Supabase Storage so screens don't import
// supabase directly. When migrated to Vercel, replace the body with a
// multipart POST to a Vercel endpoint that proxies to S3 / Storage.

import { supabase } from "../supabase";

const BUCKET = "od-proofs";

export async function uploadOdProof({ studentId, imageUri, contentType }) {
  const ext = (imageUri.split(".").pop() || "jpg").toLowerCase();
  const fileName = `${studentId}/${Date.now()}.${ext}`;
  const finalContentType = contentType || `image/${ext === "jpg" ? "jpeg" : ext}`;

  const response = await fetch(imageUri);
  const blob = await response.blob();

  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(fileName, blob, { contentType: finalContentType });

  if (uploadError) return { ok: false, message: uploadError.message };

  const { data: urlData } = supabase.storage.from(BUCKET).getPublicUrl(fileName);
  return { ok: true, url: urlData?.publicUrl };
}
