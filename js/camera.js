let stream = null;
let requestId = 0;

export function stopCamera(video) {
  requestId += 1;

  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
  }

  stream = null;
  video.srcObject = null;
}

export function isLive() {
  return stream?.getVideoTracks()[0]?.readyState === "live";
}

export async function startCamera(video, facing, onEnded) {
  if (!navigator.mediaDevices?.getUserMedia) {
    const error = new Error("Camera API unavailable");
    error.name = "UnsupportedError";
    throw error;
  }

  stopCamera(video);
  const myRequest = requestId;

  let newStream;

  try {
    newStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: facing },
        width: { ideal: 1280 },
        height: { ideal: 960 },
        resizeMode: { ideal: "none" }
      }
    });
  } catch (error) {
    if (myRequest !== requestId) return null;
    throw error;
  }

  if (myRequest !== requestId) {
    newStream.getTracks().forEach((track) => track.stop());
    return null;
  }

  stream = newStream;

  const track = stream.getVideoTracks()[0];

  track.addEventListener("ended", () => {
    if (myRequest === requestId) onEnded();
  });

  await zoomFullyOut(track);

  if (myRequest !== requestId) return null;

  video.srcObject = stream;

  try {
    await video.play();
  } catch (error) {
    if (myRequest !== requestId) return null;
    stopCamera(video);
    throw error;
  }

  if (myRequest !== requestId) return null;

  return {
    facing: track.getSettings().facingMode || facing
  };
}

async function zoomFullyOut(track) {
  const zoom = track.getCapabilities?.().zoom;

  if (!zoom) return;

  try {
    await track.applyConstraints({
      advanced: [{ zoom: zoom.min }]
    });
  } catch {
    // Zoom is optional.
  }
}
