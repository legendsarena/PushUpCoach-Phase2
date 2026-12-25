
// PushUpCoach - Main application
import { startCamera, stopCamera, isLive } from "./camera.js?v=3";
import { loadModel, startLoop, stopLoop, disposeModel } from "./pose.js?v=3";
import { drawSkeleton, clearSkeleton } from "./skeleton.js?v=3";
import { createTracker, LABELS } from "./tracking.js?v=4";
import { createCounter } from "./counting.js?v=1";
import {
  initialize as initializeVoice,
  speak,
  stop as stopVoice,
  setEnabled,
  isEnabled,
  isSupported
} from "./voice.js?v=1";

const video = document.getElementById("video");
const statusText = document.getElementById("status");
const info = document.getElementById("info");
const startButton = document.getElementById("startButton");
const switchButton = document.getElementById("switchButton");
const fullButton = document.getElementById("fullButton");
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
let lastTrackingState = "off";

const voiceSupported = initializeVoice();

const voiceButton = document.createElement("button");
voiceButton.type = "button";
voiceButton.id = "voiceButton";
voiceButton.textContent = voiceSupported
  ? "Voice: ON"
  : "Voice unavailable";

voiceButton.disabled = !voiceSupported;

document.getElementById("buttons").appendChild(voiceButton);

const nameOf = (value) =>
  value === "environment" ? "Rear" : "Front";

function updateVoiceButton() {
  voiceButton.textContent = isEnabled()
    ? "Voice: ON"
    : "Voice: OFF";
}

function say(message, priority = false) {
  if (isEnabled() && voiceSupported) {
    speak(message, priority);
  }
}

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
  trackText.textContent = label;
  trackText.dataset.state = state;

  if (message) {
    coach.textContent = message;
  }
}

function stopTracking() {
  stopLoop();
  clearSkeleton(canvas);
  tracker.reset();
  counter.interrupt();
  lastTrackingState = "off";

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

  say("Pose tracking failed. Please reload the app.", true);

  showTracking(
    "error",
    "Tracking unavailable",
    "Pose tracking failed to load or run. Reload the page to retry."
  );
}

function announceRepEvent(rep) {
  switch (rep.event) {
    case "ready":
      say("Ready. Start your push-ups.");
      break;

    case "descending":
      say("Lower down.");
      break;

    case "bottom":
      say("Good depth. Push up.");
      break;

    case "counted":
      say(`Rep ${rep.count}. Good job!`, true);
      break;

    case "rejected":
      say("Not low enough. Go lower.", true);
      break;
  }
}

async function startTracking() {
  const mine = attempt;

  lastTrackingState = "loading";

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
        const tracking = tracker.update(landmarks, now);

        if (tracking.state === "detected") {
          drawSkeleton(canvas, video, landmarks);

          if (lastTrackingState !== "detected") {
            say("Body detected. Get into position.", true);
          }

          lastTrackingState = "detected";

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

          announceRepEvent(rep);
        } else {
          clearSkeleton(canvas);
          counter.interrupt();

          if (lastTrackingState === "detected") {
            say("Tracking lost. Reposition yourself.", true);
          }

          lastTrackingState = tracking.state;

          showTracking(
            tracking.state,
            LABELS[tracking.state],
            tracking.message
          );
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

    if (mine !== attempt) {
      return;
    }

    if (!opened) {
      wantOn = false;
      return release("Camera did not start. Tap Start.");
    }
  } catch (error) {
    if (mine !== attempt) {
      return;
    }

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

      if (mine !== attempt) {
        return;
      }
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

  if (!result) {
    return false;
  }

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
  if (document.hidden || !wantOn || busy) {
    return;
  }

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

function enterFullScreen() {
  document.documentElement
    .requestFullscreen?.({ navigationUI: "hide" })
    ?.catch(() => {});
}

// Voice toggle
voiceButton.addEventListener("click", () => {
  const next = !isEnabled();

  setEnabled(next);
  updateVoiceButton();

  if (next) {
    say("Voice coach is on. Get ready.", true);
  }
});

// Camera controls
startButton.addEventListener("click", () => {
  if (running) {
    wantOn = false;
    say("Workout paused.", true);
    release("Camera off");
    return;
  }

  say("Camera starting. Get into position.", true);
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
  stopVoice();
  disposeModel();
});

window.addEventListener("pageshow", resume);

statusText.textContent = "Tap Start and allow the camera.";
startButton.disabled = false;
countText.textContent = "0";

updateVoiceButton();
render();
