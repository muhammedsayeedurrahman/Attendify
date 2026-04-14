import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "./supabase";
import { getDeviceId } from "./deviceId";

const ROLE_KEY = "attendify_user_role";
const PROFILE_KEY = "attendify_user_profile";

/**
 * Register a new user (staff or student).
 * Creates auth user + profile row.
 */
export async function registerUser({ email, password, role, name, department, designation, rollNumber, phone }) {
  const { data: authData, error: authError } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { role, name },
    },
  });

  if (authError) {
    return { success: false, msg: authError.message };
  }

  const userId = authData.user?.id;
  if (!userId) {
    return { success: false, msg: "Registration failed - no user ID returned" };
  }

  const deviceId = await getDeviceId();

  const { error: profileError } = await supabase.from("profiles").insert({
    id: userId,
    role,
    name,
    email,
    phone: phone || null,
    department: department || null,
    designation: role === "staff" ? (designation || null) : null,
    roll_number: role === "student" ? (rollNumber || null) : null,
    device_id: deviceId,
    device_registered_at: new Date().toISOString(),
  });

  if (profileError) {
    return { success: false, msg: profileError.message };
  }

  await AsyncStorage.setItem(ROLE_KEY, role);

  return {
    success: true,
    user: authData.user,
    role,
  };
}

/**
 * Login with email + password.
 * Returns user profile with role.
 */
export async function loginUser(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    return { success: false, msg: error.message };
  }

  const userId = data.user?.id;
  if (!userId) {
    return { success: false, msg: "Login failed" };
  }

  // Fetch profile
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .single();

  if (profileError || !profile) {
    return { success: false, msg: "Profile not found" };
  }

  // Check device binding
  const currentDeviceId = await getDeviceId();
  if (profile.device_id && profile.device_id !== currentDeviceId) {
    await supabase.auth.signOut();
    return {
      success: false,
      msg: "Device already registered to another account. Contact admin to change device.",
    };
  }

  // Bind device if not yet bound
  if (!profile.device_id) {
    await supabase
      .from("profiles")
      .update({
        device_id: currentDeviceId,
        device_registered_at: new Date().toISOString(),
      })
      .eq("id", userId);
  }

  await AsyncStorage.setItem(ROLE_KEY, profile.role);
  await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(profile));

  return {
    success: true,
    user: data.user,
    profile,
    role: profile.role,
  };
}

/**
 * Login student with roll number + password.
 * Looks up email from profiles by roll_number, then signs in.
 */
export async function loginStudent(rollNumber, password) {
  // Look up student email by roll number
  const { data: profiles, error: lookupError } = await supabase
    .from("profiles")
    .select("email")
    .eq("roll_number", rollNumber)
    .eq("role", "student")
    .limit(1);

  if (lookupError || !profiles?.length) {
    return { success: false, msg: "Roll number not found" };
  }

  const email = profiles[0].email;
  if (!email) {
    return { success: false, msg: "No email associated with this roll number" };
  }

  return loginUser(email, password);
}

/**
 * Logout current user.
 */
export async function logoutUser() {
  await supabase.auth.signOut();
  await AsyncStorage.removeItem(ROLE_KEY);
  await AsyncStorage.removeItem(PROFILE_KEY);
}

/**
 * Get current session + profile from cache or Supabase.
 */
export async function getCurrentSession() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;

  const cached = await AsyncStorage.getItem(PROFILE_KEY);
  if (cached) {
    return { session, profile: JSON.parse(cached) };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", session.user.id)
    .single();

  if (profile) {
    await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  }

  return { session, profile };
}

/**
 * Get cached role.
 */
export async function getCachedRole() {
  return AsyncStorage.getItem(ROLE_KEY);
}
