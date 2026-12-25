// Draws landmarks in camera-frame pixels.
// CSS handles scaling and mirroring.

const BONES = [
  [11, 12], [11, 23], [12, 24], [23, 24],
  [11, 13], [13, 15], [12, 14], [14, 16],
  [23, 25], [25, 27], [27, 29], [29, 31], [27, 31],
  [24, 26], [26, 28], [28, 30], [30, 32], [28, 32]
];

const POINTS = [
  0, 11, 12, 13, 14, 15, 16,
  23, 24, 25, 26, 27, 28, 29, 30, 31, 32
];

export function clearSkeleton(canvas) {
  canvas.getContext("2d").clearRect(
    0, 0, canvas.width, canvas.height
  );
}

export function drawSkeleton(canvas, video, landmarks) {
  if (
    canvas.width !== video.videoWidth ||
    canvas.height !== video.videoHeight
  ) {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
  }

  clearSkeleton(canvas);

  if (!landmarks) return;

  const ctx = canvas.getContext("2d");

  const size = Math.max(
    3,
    Math.max(canvas.width, canvas.height) / 220
  );

  const seen = (i) =>
    (landmarks[i]?.visibility ?? 0) >= 0.5;

  const x = (i) => landmarks[i].x * canvas.width;
  const y = (i) => landmarks[i].y * canvas.height;

  ctx.strokeStyle = "#55e69a";
  ctx.lineWidth = size;
  ctx.lineCap = "round";

  for (const [a, b] of BONES) {
    if (!seen(a) || !seen(b)) continue;

    ctx.beginPath();
    ctx.moveTo(x(a), y(a));
    ctx.lineTo(x(b), y(b));
    ctx.stroke();
  }

  ctx.fillStyle = "#ffffff";

  for (const i of POINTS) {
    if (!seen(i)) continue;

    ctx.beginPath();
    ctx.arc(x(i), y(i), size, 0, Math.PI * 2);
    ctx.fill();
  }
}
