// MediaPipe model lifecycle and the single detection loop.

const LIBRARY = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";

const MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

let landmarker = null;
let delegate = "";
let loading = null;
let generation = 0;
let loopId = 0;
let frame = 0;

function closeQuietly(model) {
  try {
    model?.close();
  } catch (error) {
    console.warn("Pose model did not close cleanly", error);
  }
}

export function loadModel(forceCpu = false) {
  if (landmarker) return Promise.resolve(delegate);
  if (loading) return loading;

  const mine = generation;

  const job = (async () => {
    const { FilesetResolver, PoseLandmarker } =
      await import(`${LIBRARY}/vision_bundle.mjs`);

    const files = await FilesetResolver.forVisionTasks(
      `${LIBRARY}/wasm`
    );

    const create = (use) => PoseLandmarker.createFromOptions(files, {
      baseOptions: {
        modelAssetPath: MODEL,
        delegate: use
      },
      runningMode: "VIDEO",
      numPoses: 1
    });

    let use = forceCpu ? "CPU" : "GPU";
    let model;

    try {
      model = await create(use);
    } catch (error) {
      if (mine !== generation) return null;
      if (use === "CPU") throw error;

      use = "CPU";
      model = await create(use);
    }

    if (mine !== generation) {
      closeQuietly(model);
      return null;
    }

    landmarker = model;
    delegate = use;

    return use;
  })();

  loading = job;

  const done = () => {
    if (loading === job) loading = null;
  };

  job.then(done, done);

  return job;
}

export function stopLoop() {
  loopId += 1;
  cancelAnimationFrame(frame);
}

export function startLoop(video, onPose, onError) {
  stopLoop();

  const mine = loopId;
  let lastVideoTime = -1;
  let lastRun = 0;
  let failures = 0;

  const tick = (now) => {
    if (mine !== loopId || !landmarker) return;

    if (
      video.readyState >= 2 &&
      video.videoWidth &&
      video.currentTime !== lastVideoTime &&
      now - lastRun >= 50
    ) {
      lastVideoTime = video.currentTime;
      lastRun = now;

      try {
        onPose(
          landmarker.detectForVideo(video, now).landmarks[0] || null,
          now
        );

        failures = 0;
      } catch (error) {
        failures += 1;

        if (failures >= 3) {
          stopLoop();
          onError(error);
          return;
        }
      }
    }

    if (mine === loopId) {
      frame = requestAnimationFrame(tick);
    }
  };

  frame = requestAnimationFrame(tick);
}

export function disposeModel() {
  stopLoop();
  generation += 1;
  loading = null;

  const old = landmarker;

  landmarker = null;
  delegate = "";

  closeQuietly(old);
}
