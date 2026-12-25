// Reliable pose validation and stable tracking states.

const SIDES = [
  {
    name: "left",
    shoulder: 11,
    elbow: 13,
    wrist: 15,
    hip: 23,
    knee: 25,
    ankle: 27,
    foot: [29, 31]
  },
  {
    name: "right",
    shoulder: 12,
    elbow: 14,
    wrist: 16,
    hip: 24,
    knee: 26,
    ankle: 28,
    foot: [30, 32]
  }
];

const HEAD = [0, 7, 8];

const DELAY = {
  detected: 700,
  partial: 900,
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

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function validPoint(landmarks, index, threshold) {
  const p = landmarks[index];

  return Boolean(
    p &&
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    p.x >= 0 &&
    p.x <= 1 &&
    p.y >= 0 &&
    p.y <= 1 &&
    (p.visibility ?? 0) >= threshold &&
    (p.presence ?? 1) >= 0.5
  );
}

function assessSide(landmarks, side, threshold) {
  const joints = [
    side.shoulder,
    side.elbow,
    side.wrist,
    side.hip,
    side.knee,
    side.ankle
  ];

  const visible = joints.filter((i) =>
    validPoint(landmarks, i, threshold)
  );

  if (visible.length < 5) {
    return { valid: false, score: visible.length };
  }

  const [shoulder, elbow, wrist, hip, knee, ankle] =
    joints.map((i) => landmarks[i]);

  const pairs = [
    [shoulder, elbow],
    [elbow, wrist],
    [shoulder, hip],
    [hip, knee],
    [knee, ankle]
  ];

  // Reject implausibly tiny or disconnected body segments.
  for (const [aIndex, bIndex] of [
    [side.shoulder, side.elbow],
    [side.elbow, side.wrist],
    [side.shoulder, side.hip],
    [side.hip, side.knee],
    [side.knee, side.ankle]
  ]) {
    if (
      !validPoint(landmarks, aIndex, threshold) ||
      !validPoint(landmarks, bIndex, threshold)
    ) {
      continue;
    }

    const length = distance(
      landmarks[aIndex],
      landmarks[bIndex]
    );

    if (length < 0.015 || length > 0.45) {
      return { valid: false, score: visible.length };
    }
  }

  const required = [
    side.shoulder,
    side.elbow,
    side.wrist,
    side.hip,
    side.knee,
    side.ankle
  ];

  const complete = required.every((i) =>
    validPoint(landmarks, i, threshold)
  );

  if (!complete) {
    return { valid: false, score: visible.length };
  }

  const xs = required.map((i) => landmarks[i].x);
  const ys = required.map((i) => landmarks[i].y);

  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);
  const span = Math.max(width, height);

  if (span < 0.25) {
    return { valid: false, score: visible.length };
  }

  return {
    valid: true,
    score: visible.length,
    span
  };
}

export function assess(landmarks, holding = false) {
  if (!landmarks || landmarks.length < 33) {
    return { kind: "none", hint: "" };
  }

  const threshold = holding ? 0.5 : 0.65;

  const results = SIDES.map((side) => ({
    side,
    result: assessSide(landmarks, side, threshold)
  }));

  results.sort(
    (a, b) => b.result.score - a.result.score
  );

  const best = results[0];

  if (!best.result.valid) {
    return {
      kind: "partial",
      hint: "Turn side-on and keep your full body visible."
    };
  }

  const side = best.side;

  const headVisible = HEAD.some((i) =>
    validPoint(landmarks, i, threshold)
  );

  const footVisible = side.foot.some((i) =>
    validPoint(landmarks, i, threshold)
  );

  if (!headVisible) {
    return {
      kind: "partial",
      hint: "Move back so your head is visible."
    };
  }

  if (!footVisible) {
    return {
      kind: "partial",
      hint: "Move back so your feet are visible."
    };
  }

  return {
    kind: "full",
    side: side.name,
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
      next = result.kind === "full"
        ? result.hint
        : message;
    }

    if (state === "partial") {
      next = result.kind === "partial"
        ? result.hint
        : message;
    }

    if (
      next &&
      next !== message &&
      now - messageAt >= 1200
    ) {
      message = next;
      messageAt = now;
    }

    return {
      state,
      message,
      side: result.side || null
    };
  }

  reset();

  return { reset, update };
}
