
import {
  sendPhoneOtp,
  verifyPhoneOtp,
  getCurrentSession,
  getMyProfile,
  saveUsername,
  logOut
} from "./auth.js";

const screen = document.getElementById("authScreen");

if (!screen) {
  throw new Error("Authentication screen not found.");
}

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
let currentUser = null;
let appStarted = false;

function message(text) {
  authMessage.textContent = text;
}

function showApp() {
  if (appStarted) return;

  appStarted = true;
  screen.hidden = true;
  document.getElementById("app").hidden = false;

  import("./main.js?v=5").catch((error) => {
    console.error(error);
    message("App could not start. Please reload the page.");
  });
}

function showUsername() {
  phoneSection.hidden = true;
  otpSection.hidden = true;
  usernameSection.hidden = false;
  message("Choose a username for your account.");
}

async function checkAccount(user) {
  currentUser = user;

  try {
    const profile = await getMyProfile();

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

// ------------------------------
// GUEST MODE
// ------------------------------

guestButton.addEventListener("click", () => {
  showApp();
});

// ------------------------------
// PHONE LOGIN
// ------------------------------

phoneButton.addEventListener("click", () => {
  phoneSection.hidden = false;
  otpSection.hidden = true;
  usernameSection.hidden = true;
  message("Enter your Indian mobile number.");
});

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
    await sendPhoneOtp(currentPhone);

    otpSection.hidden = false;
    message("OTP requested. Enter the 6-digit code.");
  } catch (error) {
    console.error(error);
    message("OTP error: " + error.message);
  } finally {
    sendButton.disabled = false;
  }
});

// ------------------------------
// VERIFY OTP
// ------------------------------

verifyButton.addEventListener("click", async () => {
  verifyButton.disabled = true;
  message("Verifying OTP…");

  try {
    const user = await verifyPhoneOtp(
      currentPhone,
      otpInput.value
    );

    await checkAccount(user);
  } catch (error) {
    console.error(error);
    message("Verification failed: " + error.message);
  } finally {
    verifyButton.disabled = false;
  }
});

// ------------------------------
// SAVE USERNAME
// ------------------------------

saveButton.addEventListener("click", async () => {
  saveButton.disabled = true;
  message("Saving username…");

  try {
    await saveUsername(usernameInput.value);
    message("Account created successfully.");
    showApp();
  } catch (error) {
    console.error(error);
    message("Could not save username: " + error.message);
  } finally {
    saveButton.disabled = false;
  }
});

// ------------------------------
// RESTORE EXISTING SESSION
// ------------------------------

(async function initializeAuth() {
  try {
    const session = await getCurrentSession();

    if (session?.user) {
      await checkAccount(session.user);
    }
  } catch (error) {
    console.error(error);
    message("Login unavailable. You can continue as guest.");
  }
})();
