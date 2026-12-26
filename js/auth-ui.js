import "./multiplayer.js";
const screen = document.getElementById("authScreen");

const guestButton = document.getElementById("guestButton");
const phoneButton = document.getElementById("phoneButton");
const sendButton = document.getElementById("sendOtpButton");
const verifyButton = document.getElementById("verifyOtpButton");
const saveButton = document.getElementById("saveUsernameButton");

const phoneInput = document.getElementById("phoneInput");
const otpInput = document.getElementById("otpInput");
const usernameInput = document.getElementById("usernameInput");

const authMessage = document.getElementById("authMessage");
const phoneSection = document.getElementById("phoneSection");
const otpSection = document.getElementById("otpSection");
const usernameSection = document.getElementById("usernameSection");

let currentPhone = "";
let appStarted = false;
let authModule = null;

function message(text) {
  authMessage.textContent = text;
}

// Load authentication code only when needed.
async function loadAuth() {
  if (!authModule) {
    authModule = await import("./auth.js");
  }

  return authModule;
}

function showApp() {
  if (appStarted) return;

  appStarted = true;
  screen.hidden = true;
  document.getElementById("app").hidden = false;

  import("./main.js?v=5").catch((error) => {
    console.error(error);
    document.getElementById("app").hidden = true;
    screen.hidden = false;
    appStarted = false;
    message("App could not start: " + error.message);
  });
}

function showUsername() {
  phoneSection.hidden = true;
  otpSection.hidden = true;
  usernameSection.hidden = false;
  message("Choose a username for your account.");
}

async function checkAccount() {
  try {
    const auth = await loadAuth();
    const session = await auth.getCurrentSession();

    // Existing anonymous guest: reopen the app directly.
    if (session?.user?.is_anonymous) {
      showApp();
      return;
    }

    const profile = await auth.getMyProfile();

    if (profile?.username) {
      showApp();
    } else {
      showUsername();
    }
  } catch (error) {
    console.error(error);
    message("Could not load your profile: " + error.message);
  }
}

// GUEST MODE — creates a Supabase anonymous account.
guestButton.addEventListener("click", async () => {
  guestButton.disabled = true;
  message("Creating your guest account…");

  try {
    const auth = await loadAuth();
    await auth.signInAsGuest();

    message("Guest account created. Starting app…");
    showApp();
  } catch (error) {
    console.error(error);
    message("Guest login failed: " + error.message);
  } finally {
    guestButton.disabled = false;
  }
});

// PHONE LOGIN
phoneButton.addEventListener("click", async () => {
  phoneSection.hidden = false;
  otpSection.hidden = true;
  usernameSection.hidden = true;
  message("Enter your Indian mobile number.");

  try {
    await loadAuth();
  } catch (error) {
    console.error(error);
    message("Phone login could not load: " + error.message);
  }
});

// SEND OTP
sendButton.addEventListener("click", async () => {
  const digits = phoneInput.value.replace(/\D/g, "");

  if (!/^[6-9]\d{9}$/.test(digits)) {
    message("Enter a valid 10-digit Indian mobile number.");
    return;
  }

  currentPhone = "+91" + digits;
  sendButton.disabled = true;
  message("Requesting OTP…");

  try {
    const auth = await loadAuth();
    await auth.sendPhoneOtp(currentPhone);

    otpSection.hidden = false;
    message("OTP requested. Enter the 6-digit code.");
  } catch (error) {
    console.error(error);
    message("OTP error: " + error.message);
  } finally {
    sendButton.disabled = false;
  }
});

// VERIFY OTP
verifyButton.addEventListener("click", async () => {
  if (!currentPhone) {
    message("Enter your mobile number and request an OTP first.");
    return;
  }

  verifyButton.disabled = true;
  message("Verifying OTP…");

  try {
    const auth = await loadAuth();

    await auth.verifyPhoneOtp(
      currentPhone,
      otpInput.value
    );

    await checkAccount();
  } catch (error) {
    console.error(error);
    message("Verification failed: " + error.message);
  } finally {
    verifyButton.disabled = false;
  }
});

// SAVE USERNAME
saveButton.addEventListener("click", async () => {
  saveButton.disabled = true;
  message("Saving username…");

  try {
    const auth = await loadAuth();
    await auth.saveUsername(usernameInput.value);

    message("Account created successfully.");
    showApp();
  } catch (error) {
    console.error(error);
    message("Could not save username: " + error.message);
  } finally {
    saveButton.disabled = false;
  }
});

// RESTORE EXISTING SESSION
(async function initializeAuth() {
  try {
    const auth = await loadAuth();
    const session = await auth.getCurrentSession();

    if (session?.user) {
      await checkAccount();
    }
  } catch (error) {
    console.error(error);
    message("Login unavailable. You can continue as guest.");
  }
})();
