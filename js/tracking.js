// Turns noisy per-frame landmarks into stable states and guidance.

const HEAD = [0, 7, 8];

const side = (s) => [
  ["shoulder", [11 + s]],
  ["elbow", [13 + s]],
  ["wrist", [15 + s]],
  ["hip", [23 + s]],
  ["knee", [25 + s]],
  ["ankle", [27 + s]],
  ["foot", [29 + s, 31 + s]]
];

const SIDES = [side(0), side(1)];

const DELAY = {
  detected: 400,
  partial: 800,
  lost: 1000,
  searching: 500
};

const LOST_FOR = 5000;
const RECENT = 10000;

export const LABELS = {
  searching: "Searching for body",
  detected: "Body detected",
  partial: "Full body not visible",
  lost: "Tracking lost"
};

export function assess(landmarks, holding = false) {
  if (!landmarks) {
    return { kind: "none", hint: "" };
  }

  const limit = holding ? 0.45 : 0.6;

  const seen = (i) => {
    const p = landmarks[i];

    return Boolean(p) &&
      (p.visibility ?? 0) >= limit &&
      p.x >= 0 && p.x <= 1 &&
      p.y >= 0 && p.y <= 1;
  };

  const missing = SIDES
    .map((parts) =>
      parts
        .filter(([, ids]) => !ids.some(seen))
        .map(([name]) => name)
    )
    .sort((a, b) => a.length - b.length)[0];

  if (!HEAD.some(seen)) {
    missing.unshift("head");
  }

  if (missing.length) {
    const hint =
      missing.includes("head") ||
      missing.includes("foot") ||
      missing.includes("ankle")
        ? `Move the phone farther back. I can't see your ${missing[0]}.`
        : `Turn side-on and keep your ${missing[0]} in view.`;

    return { kind: "partial", hint };
  }

  const shown = landmarks.filter((p, i) => seen(i));

  const span = (key) =>
    Math.max(...shown.map((p) => p[key])) -
    Math.min(...shown.map((p) => p[key]));

  if (Math.max(span("x"), span("y")) < 0.35) {
    return {
      kind: "full",
      hint: "Full body visible. Move a little closer."
    };
  }

  return {
    kind: "full",
    hint: "Full body detected. You're in view."
  };
}

export function createTracker() {
  let state;
  let candidate;
  let since;
  let seenBody;
  let lastFull;
  let lostAt;
  let message;
  let messageAt;

  function reset() {
    state = "searching";
    candidate = null;
    since = 0;
    lastFull = 0;
    lostAt = 0;
    seenBody = false;
    message = "";
    messageAt = -Infinity;
  }

  function update(landmarks, now) {
    const result = assess(
      landmarks,
      state === "detected"
    );

    if (result.kind === "full") {
      lastFull = now;
    }

    if (state === "lost" && now - lostAt >= LOST_FOR) {
      state = "searching";
      candidate = null;
      seenBody = false;
      messageAt = -Infinity;
    }

    if (seenBody && now - lastFull >= RECENT) {
      seenBody = false;
    }

    const target =
      result.kind === "full"
        ? "detected"
        : result.kind === "partial"
          ? "partial"
          : seenBody
            ? "lost"
            : "searching";

    if (target !== candidate) {
      candidate = target;
      since = now;
    }

    const stale =
      state === "detected" &&
      target !== "detected" &&
      now - lastFull >= 1500;

    if (
      target !== state &&
      (now - since >= DELAY[target] || stale)
    ) {
      state = target;

      if (state === "lost") {
        lostAt = now;
      }

      messageAt = -Infinity;
    }

    if (state === "detected") {
      seenBody = true;
    }

    let next =
      "Step into view so your head and feet are visible.";

    if (state === "lost") {
      next = "Tracking lost. Move back into the frame.";
    }

    if (state === "detected") {
      next = result.kind === "full" ? result.hint : message;
    }

    if (state === "partial") {
      next = result.kind === "partial" ? result.hint : message;
    }

    if (
      next &&
      next !== message &&
      now - messageAt >= 1200
    ) {
      message = next;
      messageAt = now;
    }

    return { state, message };
  }

  reset();

  return { reset, update };
}
