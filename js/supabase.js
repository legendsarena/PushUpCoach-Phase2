import { createClient } from
  "https://esm.sh/@supabase/supabase-js@2";

// Replace these two values with your own
// Supabase Project URL and Publishable key.

const SUPABASE_URL = "https://jgxdjjvmxspimvlhfgrn.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_0Onfr7fw6gCngWymnuQ7Vg_DMx_BRN9";

if (
  SUPABASE_URL.includes("PASTE_") ||
  SUPABASE_PUBLISHABLE_KEY.includes("PASTE_")
) {
  throw new Error(
    "Supabase setup incomplete. Add your Project URL and Publishable key."
  );
}

export const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true
    }
  }
);
