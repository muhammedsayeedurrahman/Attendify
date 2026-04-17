import { decode } from 'base64-arraybuffer';
import * as FileSystem from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from './supabase';

export async function pickAndUploadAvatar(userId) {
  const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (status !== 'granted') {
    throw new Error('Gallery permission is required.');
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.7,
  });

  if (result.canceled) return null;

  return await uploadAvatarFromUri(userId, result.assets[0].uri);
}

export async function takeAndUploadAvatar(userId) {
  const { status } = await ImagePicker.requestCameraPermissionsAsync();
  if (status !== 'granted') {
    throw new Error('Camera permission is required.');
  }

  const result = await ImagePicker.launchCameraAsync({
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.7,
  });

  if (result.canceled) return null;

  return await uploadAvatarFromUri(userId, result.assets[0].uri);
}

async function uploadAvatarFromUri(userId, uri) {
  const fileExt = uri.split('.').pop().toLowerCase();
  const filePath = `${userId}/avatar.${fileExt}`;

  const base64 = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });

  // Upload to Supabase Storage (upsert = overwrite existing)
  const { error: uploadError } = await supabase.storage
    .from('avatars')
    .upload(filePath, decode(base64), {
      contentType: `image/${fileExt}`,
      upsert: true,
    });

  if (uploadError) throw uploadError;

  // Get the public URL
  const { data } = supabase.storage.from('avatars').getPublicUrl(filePath);

  // Save URL to profiles table
  const { error: dbError } = await supabase
    .from('profiles')
    .update({ avatar_url: data.publicUrl })
    .eq('id', userId);

  if (dbError) throw dbError;

  // Return with cache-busting param so Image re-renders immediately
  return `${data.publicUrl}?t=${Date.now()}`;
}

export async function removeAvatar(userId) {
  // Get current avatar_url to find the file path
  const { data: profile } = await supabase
    .from('profiles')
    .select('avatar_url')
    .eq('id', userId)
    .single();

  if (profile?.avatar_url) {
    // Extract path from URL: everything after "/avatars/"
    const url = new URL(profile.avatar_url);
    const pathParts = url.pathname.split('/avatars/');
    if (pathParts[1]) {
      await supabase.storage.from('avatars').remove([pathParts[1]]);
    }
  }

  const { error } = await supabase
    .from('profiles')
    .update({ avatar_url: null })
    .eq('id', userId);

  if (error) throw error;
}