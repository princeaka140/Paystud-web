import { createClient } from "@supabase/supabase-js";
import { supabaseKey, supabaseUrl } from "./supabaseConfig.js";

export const supabaseConfigured = Boolean(supabaseUrl && supabaseKey);
export const supabase = supabaseConfigured
  ? createClient(supabaseUrl, supabaseKey, {
    auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
  })
  : null;
