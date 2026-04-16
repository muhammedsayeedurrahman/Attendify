import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";

// Supabase project credentials
// Replace these with your actual Supabase project URL and anon key
const SUPABASE_URL = "https://otsziniarslwgbvtzqoo.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im90c3ppbmlhcnNsd2didnR6cW9vIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYzNDExNzgsImV4cCI6MjA5MTkxNzE3OH0.9i0qbWnJ46aHPXXh1CX8aORqV_6w8L3FoAezLIWuqiE";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});
