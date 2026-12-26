
import { supabase } from "./supabase.js";

// ------------------------------
// PHONE OTP
// ------------------------------

export async function sendPhoneOtp(phone) {
  const cleanPhone = phone.trim();

  if (!/^\+91[6-9]\d{9}$/.test(cleanPhone)) {
    throw new Error(
      "Enter a valid Indian mobile number with +91."
    );
  }

  const { error } = await supabase.auth.signInWithOtp({
    phone: cleanPhone,
    options: {
      shouldCreateUser: true
    }
  });

  if (error) throw error;

  return true;
}

// ------------------------------
// VERIFY OTP AND SIGN IN
// ------------------------------

export async function verifyPhoneOtp(phone, token) {
  const cleanPhone = phone.trim();
  const cleanToken = token.trim();

  if (!/^\+91[6-9]\d{9}$/.test(cleanPhone)) {
    throw new Error("Invalid mobile number.");
  }

  if (!/^\d{6}$/.test(cleanToken)) {
    throw new Error("Enter the 6-digit OTP.");
  }

  const { data, error } = await supabase.auth.verifyOtp({
    phone: cleanPhone,
    token: cleanToken,
    type: "sms"
  });

  if (error) throw error;

  if (!data.user) {
    throw new Error("Login could not be completed.");
  }

  return data.user;
}

// ------------------------------
// CURRENT SESSION
// ------------------------------

export async function getCurrentSession() {
  const { data, error } = await supabase.auth.getSession();

  if (error) throw error;

  return data.session;
}

// ------------------------------
// USER PROFILE
// ------------------------------

export async function getMyProfile() {
  const { data: { user }, error: userError } =
    await supabase.auth.getUser();

  if (userError) throw userError;
  if (!user) return null;

  const { data, error } = await supabase
    .from("profiles")
    .select("id, username, created_at")
    .eq("id", user.id)
    .maybeSingle();

  if (error) throw error;

  return data;
}

// ------------------------------
// SAVE USERNAME
// ------------------------------

export async function saveUsername(username) {
  const cleanUsername = username.trim();

  if (!/^[a-zA-Z0-9_]{3,20}$/.test(cleanUsername)) {
    throw new Error(
      "Username must be 3–20 characters using letters, numbers or underscores."
    );
  }

  const { data: { user }, error: userError } =
    await supabase.auth.getUser();

  if (userError) throw userError;
  if (!user) throw new Error("Please log in first.");

  const { data, error } = await supabase
    .from("profiles")
    .upsert(
      {
        id: user.id,
        username: cleanUsername
      },
      {
        onConflict: "id"
      }
    )
    .select("id, username, created_at")
    .single();

  if (error) throw error;

  return data;
}
// ------------------------------
// ANONYMOUS GUEST SIGN IN
// ------------------------------

export async function signInAsGuest() {
  const { data, error } =
    await supabase.auth.signInAnonymously();

  if (error) throw error;

  if (!data.user) {
    throw new Error("Guest account could not be created.");
  }

  return data.user;
}

// ------------------------------
// LOG OUT
// ------------------------------

export async function logOut() {
  const { error } = await supabase.auth.signOut();

  if (error) throw error;

  return true;
}
