
// PushUpCoach - Strict push-up counting engine.
// Counts only a complete top -> bottom -> top movement.

const SIDES = {
  left: { shoulder: 11, elbow: 13, wrist: 15 },
  right: { shoulder: 12, elbow: 14, wrist: 16 }
};

const CONFIG = {
  topAngle: 155,
  bottomAngle: 95,
  bottomExitAngle: 110,
  topExitAngle: 145,

  visibility: 0.60,
  smoothing: 0.35,

  topHoldMs: 300,
  bottomHoldMs: 180,
  returnHoldMs: 250
};

function validPoint(landmarks, index) {
  const p = landmarks?.[index];

  return Boolean(
    p &&
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    p.x >= 0 &&
    p.x <= 1 &&
    p.y >= 0 &&
    p.y <= 1 &&
    (p.visibility ?? 0) >= CONFIG.visibility &&
    (p.presence ?? 1) >= 0.5
  );
}

function calculateAngle(a, b, c) {
  const radians = Math.atan2(
    c.y - b.y,
    c.x - b.x
  ) - Math.atan2(
    a.y - b.y,
    a.x - b.x
  );

  let degrees = Math.abs(radians * 180 / Math.PI);

  if (degrees > 180) {
    degrees = 360 - degrees;
  }

  return degrees;
}

function getAngle(landmarks, side) {
  const joints = SIDES[side];

  if (!joints) return null;

  const { shoulder, elbow, wrist } = joints;

  if (
    !validPoint(landmarks, shoulder) ||
    !validPoint(landmarks, elbow) ||
    !validPoint(landmarks, wrist)
  ) {
    return null;
  }

  return calculateAngle(
    landmarks[shoulder],
    landmarks[elbow],
    landmarks[wrist]
  );
}

function chooseSide(landmarks, preferredSide) {
  if (
    preferredSide &&
    getAngle(landmarks, preferredSide) !== null
  ) {
    return preferredSide;
  }

  const left = getAngle(landmarks, "left");
  const right = getAngle(landmarks, "right");

  if (left === null && right === null) return null;
  if (left === null) return "right";
  if (right === null) return "left";

  const leftVisibility =
    landmarks[13].visibility +
    landmarks[11].visibility +
    landmarks[15].visibility;

  const rightVisibility =
    landmarks[14].visibility +
    landmarks[12].visibility +
    landmarks[16].visibility;

  return leftVisibility >= rightVisibility
    ? "left"
    : "right";
}

export function createCounter() {
  let count = 0;
  let phase = "seeking";
  let smoothAngle = null;
  let activeSide = null;

  let topSince = 0;
  let bottomSince = 0;
  let returnSince = 0;

  let message = "Get into the starting position.";
  let lastEvent = "none";

  function clearTimers() {
    topSince = 0;
    bottomSince = 0;
    returnSince = 0;
  }

  // Interrupt an incomplete repetition without
  // deleting the completed repetition count.
  function interrupt() {
    phase = "seeking";
    smoothAngle = null;
    activeSide = null;
    clearTimers();

    message = "Tracking interrupted. Return to the top position.";
    lastEvent = "interrupted";
  }

  function reset() {
    count = 0;
    interrupt();
    message = "Counter reset. Get into the starting position.";
    lastEvent = "reset";
  }

  function update(
    landmarks,
    now,
    preferredSide = null,
    trackingReady = true
  ) {
    lastEvent = "none";

    if (!trackingReady) {
      interrupt();

      return result(null);
    }

    const side = chooseSide(landmarks, preferredSide);

    if (!side) {
      interrupt();
      message = "Arm not visible. Keep your side facing the camera.";

      return result(null);
    }

    if (activeSide && activeSide !== side) {
      interrupt();
      message = "Keep the same side facing the camera.";

      return result(null);
    }

    activeSide = side;

    const rawAngle = getAngle(landmarks, side);

    if (rawAngle === null) {
      interrupt();
      message = "Arm tracking lost. Reposition yourself.";

      return result(null);
    }

    if (smoothAngle === null) {
      smoothAngle = rawAngle;
    } else {
      smoothAngle =
        CONFIG.smoothing * rawAngle +
        (1 - CONFIG.smoothing) * smoothAngle;
    }

    const angle = smoothAngle;

    // PHASE 1: Find a stable starting position.
    if (phase === "seeking") {
      if (angle >= CONFIG.topAngle) {
        if (!topSince) topSince = now;

        if (now - topSince >= CONFIG.topHoldMs) {
          phase = "ready";
          message = "Ready. Lower yourself under control.";
          clearTimers();
          lastEvent = "ready";
        }
      } else {
        topSince = 0;
        message = "Straighten your arms to start.";
      }
    }

    // PHASE 2: Wait for the lowering movement.
    else if (phase === "ready") {
      if (angle < CONFIG.topExitAngle) {
        phase = "descending";
        bottomSince = 0;
        message = "Keep lowering.";
        lastEvent = "descending";
      }
    }

    // PHASE 3: Confirm sufficient bottom depth.
    else if (phase === "descending") {
      if (angle <= CONFIG.bottomAngle) {
        if (!bottomSince) bottomSince = now;

        if (now - bottomSince >= CONFIG.bottomHoldMs) {
          phase = "bottom";
          message = "Good depth. Push back up.";
          lastEvent = "bottom";
        }
      } else {
        bottomSince = 0;

        if (angle >= CONFIG.topAngle) {
          phase = "ready";
          message = "Not deep enough. Lower further next time.";
          lastEvent = "rejected";
        } else {
          message = "Lower further.";
        }
      }
    }

    // PHASE 4: Wait for the upward movement.
    else if (phase === "bottom") {
      if (angle > CONFIG.bottomExitAngle) {
        phase = "ascending";
        returnSince = 0;
        message = "Push all the way up.";
        lastEvent = "ascending";
      }
    }

    // PHASE 5: Confirm complete return to the top.
    else if (phase === "ascending") {
      if (angle >= CONFIG.topAngle) {
        if (!returnSince) returnSince = now;

        if (now - returnSince >= CONFIG.returnHoldMs) {
          count += 1;
          phase = "ready";

          message = `Rep ${count} complete!`;
          lastEvent = "counted";

          clearTimers();
        }
      } else {
        returnSince = 0;

        if (angle <= CONFIG.bottomAngle) {
          phase = "bottom";
          message = "Push back up.";
        }
      }
    }

    return result(angle);
  }

  function result(angle) {
    return {
      count,
      phase,
      angle: angle === null
        ? null
        : Math.round(angle),
      side: activeSide,
      message,
      event: lastEvent
    };
  }

  return {
    update,
    reset,
    interrupt
  };
}
