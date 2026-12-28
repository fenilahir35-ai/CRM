const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase =
  supabaseUrl && supabaseServiceRoleKey
    ? createClient(supabaseUrl, supabaseServiceRoleKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      })
    : null;

const RECORDINGS_BUCKET = 'call-recordings';

function isStorageConfigured() {
  return Boolean(supabase);
}

async function uploadRecording(buffer, storagePath, contentType = 'audio/mpeg') {
  if (!supabase) {
    return null;
  }
  const { error } = await supabase.storage
    .from(RECORDINGS_BUCKET)
    .upload(storagePath, buffer, {
      contentType,
      upsert: true,
    });
  if (error) {
    throw new Error(`Supabase Storage upload failed: ${error.message}`);
  }
  return storagePath;
}

async function getSignedRecordingUrl(storagePath, expiresInSeconds = 3600) {
  if (!supabase || !storagePath) {
    return null;
  }
  const { data, error } = await supabase.storage
    .from(RECORDINGS_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);
  if (error) {
    throw new Error(`Failed to create signed URL: ${error.message}`);
  }
  return data.signedUrl;
}

module.exports = {
  supabase,
  RECORDINGS_BUCKET,
  isStorageConfigured,
  uploadRecording,
  getSignedRecordingUrl,
};
