import AsyncStorage from "@react-native-async-storage/async-storage";
import { getDeviceId } from "./deviceId";
import { supabase } from "./supabase";

const ROLE_KEY = "attendify_user_role";
const PROFILE_KEY = "attendify_user_profile";

/**
 * Register new user (staff/student)
 */
export async function registerUser({
  email,
  password,
  role,
  name,
  department,
  designation,
  rollNumber,
  phone,
}) {
  try {
    // 1. Create auth user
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

    const user = authData.user;
    if (!user) {
      return { success: false, msg: "User creation failed" };
    }

    const deviceId = await getDeviceId();

    // 2. Insert profile (✅ FIXED ARRAY)
    const { error: profileError } = await supabase.from("profiles").insert([
      {
        id: user.id,
        email,
        name,
        role,
        phone: phone || null,
        department: department || null,
        designation: role === "staff" ? designation || null : null,
        roll_number: role === "student" ? rollNumber || null : null,
        device_id: deviceId,
        device_registered_at: new Date().toISOString(),
      },
    ]);

    // Handle duplicate insert (rare edge case)
    if (profileError) {
      console.log("Profile insert error:", profileError.message);
      return { success: false, msg: profileError.message };
    }

    await AsyncStorage.setItem(ROLE_KEY, role);

    return {
      success: true,
      user,
      role,
    };
  } catch (err) {
    return { success: false, msg: err.message };
  }
}

/**
 * Login with email + password
 */
export async function loginUser(email, password) {
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      return { success: false, msg: error.message };
    }

    const user = data.user;
    if (!user) {
      return { success: false, msg: "Login failed" };
    }

    // Fetch profile
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", user.id)
      .single();

    if (profileError || !profile) {
      return { success: false, msg: "Profile not found" };
    }

    // Device binding check
    const currentDeviceId = await getDeviceId();

    if (profile.device_id && profile.device_id !== currentDeviceId) {
      await supabase.auth.signOut();
      return {
        success: false,
        msg: "This account is already linked to another device.",
      };
    }

    // Bind device (first login)
    if (!profile.device_id) {
      await supabase
        .from("profiles")
        .update({
          device_id: currentDeviceId,
          device_registered_at: new Date().toISOString(),
        })
        .eq("id", user.id);
    }

    // Cache
    await AsyncStorage.setItem(ROLE_KEY, profile.role);
    await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(profile));

    return {
      success: true,
      user,
      profile,
      role: profile.role,
    };
  } catch (err) {
    return { success: false, msg: err.message };
  }
}

/**
 * Student login using roll number
 */
export async function loginStudent(rollNumber, password) {
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("email")
      .eq("roll_number", rollNumber)
      .eq("role", "student")
      .limit(1);

    if (error || !data?.length) {
      return { success: false, msg: "Roll number not found" };
    }

    const email = data[0].email;
    if (!email) {
      return { success: false, msg: "No email linked to this roll number" };
    }

    return loginUser(email, password);
  } catch (err) {
    return { success: false, msg: err.message };
  }
}

/**
 * Logout user
 */
export async function logoutUser() {
  try {
    await supabase.auth.signOut();
    await AsyncStorage.removeItem(ROLE_KEY);
    await AsyncStorage.removeItem(PROFILE_KEY);
  } catch (err) {
    console.log("Logout error:", err.message);
  }
}

/**
 * Get current session + profile
 */
export async function getCurrentSession() {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session) return null;

    // Try cache first
    const cached = await AsyncStorage.getItem(PROFILE_KEY);
    if (cached) {
      return { session, profile: JSON.parse(cached) };
    }

    // Fetch from DB
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", session.user.id)
      .single();

    if (!error && profile) {
      await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    }

    return { session, profile };
  } catch (err) {
    console.log("Session error:", err.message);
    return null;
  }
}

/**
 * Get cached role
 */
export async function getCachedRole() {
  return await AsyncStorage.getItem(ROLE_KEY);
}