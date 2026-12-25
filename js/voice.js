
// PushUpCoach - Voice Coach
// Uses the phone's built-in speech synthesis.

let enabled = true;
let supported = false;
let speaking = false;
let lastMessage = "";
let lastSpokenAt = 0;

const MIN_GAP_MS = 900;

function initialize() {
  supported =
    "speechSynthesis" in window &&
    "SpeechSynthesisUtterance" in window;

  return supported;
}

function speak(message, priority = false) {
  if (!enabled || !supported || !message) {
    return;
  }

  const now = Date.now();

  if (
    !priority &&
    message === lastMessage &&
    now - lastSpokenAt < 4000
  ) {
    return;
  }

  if (!priority && now - lastSpokenAt < MIN_GAP_MS) {
    return;
  }

  window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(message);

  utterance.rate = 1.0;
  utterance.pitch = 1.0;
  utterance.volume = 1.0;

  const voices = window.speechSynthesis.getVoices();

  const englishVoice = voices.find(
    (voice) => voice.lang === "en-IN"
  ) || voices.find(
    (voice) => voice.lang.startsWith("en")
  );

  if (englishVoice) {
    utterance.voice = englishVoice;
  }

  speaking = true;
  lastMessage = message;
  lastSpokenAt = now;

  utterance.onend = () => {
    speaking = false;
  };

  utterance.onerror = () => {
    speaking = false;
  };

  window.speechSynthesis.speak(utterance);
}

function stop() {
  if (supported) {
    window.speechSynthesis.cancel();
  }

  speaking = false;
}

function setEnabled(value) {
  enabled = Boolean(value);

  if (!enabled) {
    stop();
  }
}

function isEnabled() {
  return enabled;
}

function isSupported() {
  return supported;
}

function isSpeaking() {
  return speaking;
}

export {
  initialize,
  speak,
  stop,
  setEnabled,
  isEnabled,
  isSupported,
  isSpeaking
};
