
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

const nameOf = (value) =>
  value === "environment" ? "Rear" : "Front";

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

  speak("Tracking unavailable.");

  showTracking(
    "error",
    "Tracking unavailable",
    "Pose tracking failed to load or run. The camera still works. Reload the page to retry."
  );
}

async function startTracking() {
  const mine = attempt;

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

    startLoop(
      video,
      (landmarks, now) => {
        // Update the tracker for its normal status handling.
        const tracking = tracker.update(landmarks, now);

        // Independently validate the latest camera frame.
        const quality = assess(landmarks, false);

        // Count only when both checks pass.
        const safeToCount =
          tracking.state === "detected" &&
          quality.kind === "full";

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
          // Do not count from an unreliable frame.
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
}

function cameraEnded() {
  wantOn = false;
  release("Camera stopped. Tap Start.");
}

async function start(wanted, retries = 0) {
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

  try {
    const opened = await open(wanted);

    if (mine !== attempt) return;

    if (!opened) {
      wantOn = false;
      return release("Camera did not start. Tap Start.");
    }
  } catch (error) {
    if (mine !== attempt) return;

    if (
      retries > 0 &&
      ["NotReadableError", "AbortError"].includes(error.name)
    ) {
      await new Promise((done) => setTimeout(done, 700));

      if (mine === attempt) {
        return start(wanted, retries - 1);
      }

      return;
    }

    facing = previous;

    let restored = false;

    if (wasRunning && previous !== wanted) {
      restored = await open(previous).catch(() => false);

      if (mine !== attempt) return;
    }

    if (!restored) {
      wantOn = false;
      return release(errorMessage(error));
    }

    statusText.textContent =
      `Could not open ${nameOf(wanted).toLowerCase()} camera. ${errorMessage(error)}`;
  }

  busy = false;
  render();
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
