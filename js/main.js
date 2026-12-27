import { startCamera, stopCamera, isLive } from "./camera.js?v=3";
import { loadModel, startLoop, stopLoop, disposeModel } from "./pose.js?v=3";
import { drawSkeleton, clearSkeleton } from "./skeleton.js?v=3";
import { createTracker, LABELS, assess } from "./tracking.js?v=4";
import { createCounter } from "./counting.js?v=1";

const video = document.getElementById("video");
const statusText = document.getElementById("status");
const info = document.getElementById("info");
const startButton = document.getElementById("startButton");
const switchButton = document.getElementById("switchButton");
const fullButton = document.getElementById("fullButton");
const voiceButton = document.getElementById("voiceButton");
const view = document.getElementById("view");
const canvas = document.getElementById("overlay");
const trackText = document.getElementById("track");
const coach = document.getElementById("coach");
const countText = document.getElementById("count");

const tracker = createTracker();
const counter = createCounter();

let forceCpu = false;
let facing = "user";
let wantOn = false;
let running = false;
let busy = false;
let attempt = 0;
let wakeLock = null;
let locking = false;

let voiceEnabled = false;
let lastTrackingState = null;

// Multiplayer camera bridge state.
let modelReady = false;
let canCount = false;
let positionReady = false;
let trackingState = "off";
let qualityKind = "none";
let stableSince = null;

const readinessSubscribers = new Set();

const nameOf = (value) =>
  value === "environment" ? "Rear" : "Front";

// ------------------------------
// MULTIPLAYER BRIDGE
// ------------------------------

function getBridgeState() {
  return {
    running,
    busy,
    modelReady,
    canCount,
    positionReady,
    trackingState,
    qualityKind,
    count: Number(countText.textContent) || 0,
    facing
  };
}

function notifyBridge() {
  const state = getBridgeState();

  readinessSubscribers.forEach((callback) => {
    try {
      callback(state);
    } catch (error) {
      console.error("Multiplayer bridge callback:", error);
    }
  });

  window.dispatchEvent(
    new CustomEvent("pushupcoach:camera-state", {
      detail: state
    })
  );
}

function resetReadiness() {
  modelReady = false;
  canCount = false;
  positionReady = false;
  trackingState = "off";
  qualityKind = "none";
  stableSince = null;

  notifyBridge();
}

function updateReadiness(tracking, quality, safeToCount, now) {
  trackingState = tracking.state;
  qualityKind = quality.kind;
  canCount = safeToCount;

  if (!safeToCount) {
    stableSince = null;
    positionReady = false;
    notifyBridge();
    return;
  }

  if (stableSince === null) {
    stableSince = now;
  }

  positionReady = now - stableSince >= 2000;

  notifyBridge();
}

// This API is used by multiplayer.js.
// It reuses the camera already owned by this file.
window.PushUpCoachMatchBridge = {
  startCamera: async () => {
    if (running) {
      return true;
    }

    if (busy) {
      return false;
    }

    wantOn = true;
    return start(facing);
  },

  stopCamera: () => {
    wantOn = false;

    if (running || busy) {
      release("Camera off");
    }
  },

  getState: getBridgeState,

  subscribe: (callback) => {
    if (typeof callback !== "function") {
      return () => {};
    }

    readinessSubscribers.add(callback);

    try {
      callback(getBridgeState());
    } catch (error) {
      console.error(error);
    }

    return () => {
      readinessSubscribers.delete(callback);
    };
  }
};

// ------------------------------
// VOICE AGENT
// ------------------------------

function speak(message) {
  if (!voiceEnabled || !message) return;

  if (!("speechSynthesis" in window)) return;

  window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(message);

  utterance.lang = "en-IN";
  utterance.rate = 0.95;
  utterance.pitch = 1;
  utterance.volume = 1;

  window.speechSynthesis.speak(utterance);
}

function setVoice(enabled) {
  if (!("speechSynthesis" in window)) {
    voiceEnabled = false;
    voiceButton.textContent = "Voice unavailable";
    voiceButton.setAttribute("aria-pressed", "false");
    coach.textContent =
      "Voice is not supported by this browser. Try Chrome.";
    return;
  }

  voiceEnabled = enabled;

  voiceButton.textContent =
    voiceEnabled ? "Voice On" : "Voice Off";

  voiceButton.setAttribute(
    "aria-pressed",
    String(voiceEnabled)
  );

  if (voiceEnabled) {
    speak("Voice coaching enabled. Let's begin.");
  } else {
    window.speechSynthesis.cancel();
  }
}

function announceRep(rep) {
  if (!voiceEnabled || !rep) return;

  switch (rep.event) {
    case "ready":
      speak("Ready. Lower down.");
      break;

    case "descending":
      speak("Keep lowering.");
      break;

    case "bottom":
      speak("Good depth. Push up.");
      break;

    case "ascending":
      speak("Push all the way up.");
      break;

    case "counted":
      speak(`Rep ${rep.count}.`);
      break;

    case "rejected":
      speak("Not deep enough. Lower further next time.");
      break;
  }
}

function announceTracking(state) {
  if (!voiceEnabled || state === lastTrackingState) return;

  lastTrackingState = state;

  if (state === "detected") {
    speak("Body detected. Get into starting position.");
  } else if (state === "partial") {
    speak("Move back until your full body is visible.");
  } else if (state === "lost") {
    speak("Tracking lost. Adjust your position.");
  }
}

// ------------------------------
// CAMERA AND TRACKING
// ------------------------------

function errorMessage(error) {
  switch (error.name) {
    case "NotAllowedError":
      return "Camera blocked. Allow it in the site settings, then tap Start.";
    case "NotFoundError":
      return "No camera found.";
    case "NotReadableError":
      return "Camera is busy. Close other camera apps and try again.";
    case "OverconstrainedError":
      return "This camera does not support the requested settings.";
    case "UnsupportedError":
    case "SecurityError":
      return "Camera unavailable. Open the HTTPS link in Chrome.";
    default:
      return "Camera error: " + error.name;
  }
}

function render() {
  startButton.disabled = busy;
  startButton.textContent = running ? "Stop" : "Start";

  switchButton.disabled = busy;
  switchButton.textContent =
    facing === "user" ? "Use rear" : "Use front";

  view.classList.toggle("mirrored", facing === "user");
}

function showSize() {
  info.textContent = running && video.videoWidth
    ? `${nameOf(facing)} · ${video.videoWidth}×${video.videoHeight}`
    : "";
}

function showTracking(state, label, message) {
  if (trackText.textContent !== label) {
    trackText.textContent = label;
  }

  trackText.dataset.state = state;

  if (message && coach.textContent !== message) {
    coach.textContent = message;
  }
}

function stopTracking() {
  stopLoop();
  clearSkeleton(canvas);
  tracker.reset();
  counter.interrupt();

  lastTrackingState = null;
  resetReadiness();

  showTracking(
    "off",
    "Tracking off",
    "Place your phone low and to your side, then tap Start."
  );
}

function trackingFailed(error) {
  console.error(error);

  disposeModel();
  clearSkeleton(canvas);
  counter.interrupt();

  resetReadiness();

  speak("Tracking unavailable.");

  showTracking(
    "error",
    "Tracking unavailable",
    "Pose tracking failed to load or run. The camera still works. Reload the page to retry."
  );
}

async function startTracking() {
  const mine = attempt;

  resetReadiness();

  showTracking(
    "loading",
    "Loading model",
    "Loading the pose model…"
  );

  try {
    const delegate = await loadModel(forceCpu);

    if (!delegate || mine !== attempt || !running) {
      return;
    }

    tracker.reset();
    counter.interrupt();

    modelReady = true;
    notifyBridge();

    startLoop(
      video,
      (landmarks, now) => {
        const tracking = tracker.update(landmarks, now);
        const quality = assess(landmarks, false);

        const safeToCount =
          tracking.state === "detected" &&
          quality.kind === "full";

        updateReadiness(
          tracking,
          quality,
          safeToCount,
          now
        );

        if (safeToCount) {
          drawSkeleton(canvas, video, landmarks);

          const rep = counter.update(
            landmarks,
            now,
            tracking.side,
            true
          );

          countText.textContent = rep.count;

          showTracking(
            tracking.state,
            LABELS[tracking.state],
            rep.message
          );

          announceTracking(tracking.state);
          announceRep(rep);
        } else {
          clearSkeleton(canvas);
          counter.interrupt();

          const displayState =
            tracking.state === "detected"
              ? "partial"
              : tracking.state;

          const warning =
            quality.kind === "partial"
              ? quality.hint
              : quality.kind === "none"
                ? "Body landmarks unavailable. Reposition yourself."
                : tracking.message;

          showTracking(
            displayState,
            LABELS[displayState] || "Tracking unavailable",
            warning
          );

          announceTracking(displayState);
        }
      },
      (error) => {
        if (delegate !== "GPU") {
          return trackingFailed(error);
        }

        forceCpu = true;
        disposeModel();
        resetReadiness();
        startTracking();
      }
    );
  } catch (error) {
    if (mine === attempt) {
      trackingFailed(error);
    }
  }
}

// ------------------------------
// CAMERA LIFECYCLE
// ------------------------------

function release(message) {
  attempt += 1;

  stopTracking();
  stopCamera(video);

  running = false;
  busy = false;

  wakeLock?.release().catch(() => {});
  wakeLock = null;

  statusText.textContent = message;

  showSize();
  render();
  notifyBridge();
}

function cameraEnded() {
  wantOn = false;
  release("Camera stopped. Tap Start.");
}

async function start(wanted, retries = 0) {
  if (running) {
    return true;
  }

  const previous = facing;
  const wasRunning = running;
  const mine = ++attempt;

  stopTracking();

  wantOn = true;
  busy = true;
  running = false;
  facing = wanted;

  statusText.textContent =
    `Opening ${nameOf(wanted).toLowerCase()} camera…`;

  showSize();
  render();
  notifyBridge();

  try {
    const opened = await open(wanted);

    if (mine !== attempt) return false;

    if (!opened) {
      wantOn = false;
      release("Camera did not start. Tap Start.");
      return false;
    }
  } catch (error) {
    if (mine !== attempt) return false;

    if (
      retries > 0 &&
      ["NotReadableError", "AbortError"].includes(error.name)
    ) {
      await new Promise((done) => setTimeout(done, 700));

      if (mine === attempt) {
        return start(wanted, retries - 1);
      }

      return false;
    }

    facing = previous;

    let restored = false;

    if (wasRunning && previous !== wanted) {
      restored = await open(previous).catch(() => false);

      if (mine !== attempt) return false;
    }

    if (!restored) {
      wantOn = false;
      release(errorMessage(error));
      return false;
    }

    statusText.textContent =
      `Could not open ${nameOf(wanted).toLowerCase()} camera. ${errorMessage(error)}`;
  }

  busy = false;
  render();
  notifyBridge();

  return running;
}

async function open(wanted) {
  const result = await startCamera(
    video,
    wanted,
    cameraEnded
  );

  if (!result) return false;

  running = true;
  facing = result.facing;

  statusText.textContent =
    result.facing === wanted
      ? "Camera on"
      : `Phone gave the ${nameOf(result.facing).toLowerCase()} camera instead.`;

  showSize();
  keepAwake();
  notifyBridge();

  startTracking();

  return true;
}

async function keepAwake() {
  if (
    !("wakeLock" in navigator) ||
    locking ||
    (wakeLock && !wakeLock.released)
  ) {
    return;
  }

  locking = true;

  try {
    const lock = await navigator.wakeLock.request("screen");

    if (running) {
      wakeLock = lock;
    } else {
      lock.release().catch(() => {});
    }
  } catch {
    // Optional feature.
  }

  locking = false;
}

function pause() {
  if (running || busy) {
    release("Camera paused");
  }
}

function resume() {
  if (document.hidden || !wantOn || busy) return;

  if (!running) {
    start(facing, 3);
    return;
  }

  if (!isLive()) {
    cameraEnded();
    return;
  }

  video.play().catch(() => {
    if (running && !busy) {
      start(facing, 3);
    }
  });

  keepAwake();
}

// ------------------------------
// BUTTONS
// ------------------------------

function enterFullScreen() {
  document.documentElement
    .requestFullscreen?.({ navigationUI: "hide" })
    ?.catch(() => {});
}

startButton.addEventListener("click", () => {
  if (running) {
    wantOn = false;
    release("Camera off");
    return;
  }

  enterFullScreen();
  wantOn = true;
  start(facing);
});

switchButton.addEventListener("click", () => {
  const other =
    facing === "user" ? "environment" : "user";

  if (running) {
    start(other);
    return;
  }

  facing = other;
  render();
});

voiceButton.addEventListener("click", () => {
  setVoice(!voiceEnabled);
});

fullButton.hidden =
  !document.documentElement.requestFullscreen;

fullButton.addEventListener("click", () => {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  } else {
    enterFullScreen();
  }
});

document.addEventListener("fullscreenchange", () => {
  fullButton.textContent =
    document.fullscreenElement ? "Exit full" : "Full screen";
});

// ------------------------------
// PAGE EVENTS
// ------------------------------

video.addEventListener("loadedmetadata", showSize);

video.addEventListener("resize", () => {
  showSize();
  clearSkeleton(canvas);
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    pause();
  } else {
    resume();
  }
});

window.addEventListener("pagehide", () => {
  pause();
  disposeModel();
});

window.addEventListener("pageshow", resume);

// ------------------------------
// INITIALIZATION
// ------------------------------

statusText.textContent = "Tap Start and allow the camera.";
startButton.disabled = false;
countText.textContent = "0";

voiceButton.textContent = "Voice Off";
voiceButton.setAttribute("aria-pressed", "false");

render();
notifyBridge();
