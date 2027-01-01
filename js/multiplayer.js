import { supabase } from "./supabase.js";

let pollTimer = null;
let clockTimer = null;
let scoreTimer = null;

let currentUserId = null;
let searching = false;
let pollBusy = false;
let matchId = null;
let matchFinished = false;
let finishBusy = false;
let scoreBusy = false;

let readySent = false;
let localPrepared = false;
let preparationBusy = false;
let currentMatchStatus = null;

let localBaseline = 0;
let submittedScore = 0;
let lastSubmitAttempt = 0;

let serverClockOffset = 0;
let bridgeUnsubscribe = null;
let matchState = null;
let positionLostTimer = null;
let lastPreparationAttempt = 0;
let screenMode = null;

function createMatchUI() {
  if (document.getElementById("multiplayerButton")) return;

  const style = document.createElement("style");

  style.textContent = `
    #multiplayerButton {
      position: fixed;
      right: 14px;
      bottom: 18px;
      z-index: 9000;
      border: 0;
      border-radius: 12px;
      padding: 13px 18px;
      background: #b7ff35;
      color: #101510;
      font-weight: 800;
      font-size: 15px;
      box-shadow: 0 4px 18px #0007;
    }

    #multiplayerOverlay {
      position: fixed;
      inset: 0;
      z-index: 8999;
      display: none;
      align-items: flex-start;
      justify-content: center;
      padding: 10px;
      box-sizing: border-box;
      background: transparent;
      pointer-events: none;
    }

    #multiplayerCard {
      width: min(100%, 390px);
      max-height: 48vh;
      overflow-y: auto;
      box-sizing: border-box;
      padding: 12px 14px;
      border: 1px solid #ffffff30;
      border-radius: 14px;
      background: rgba(10,14,12,.92);
      color: white;
      text-align: center;
      box-shadow: 0 4px 18px #0007;
      pointer-events: auto;
      backdrop-filter: blur(7px);
    }

    #multiplayerCard h2 {
      margin: 0 0 6px;
      font-size: 18px;
    }

    #multiplayerCard p {
      margin: 6px 0;
      color: #e0e8e1;
      font-size: 13px;
      line-height: 1.35;
      overflow-wrap: anywhere;
    }

    #multiplayerCard button {
      width: 100%;
      margin-top: 8px;
      padding: 11px;
      border: 0;
      border-radius: 10px;
      background: #b7ff35;
      color: #101510;
      font-weight: 800;
      font-size: 14px;
    }

    #multiplayerCard button.secondary {
      background: #303a33;
      color: white;
    }

    #multiplayerCard button:disabled {
      opacity: .55;
    }

    #matchScore {
      display: flex;
      justify-content: space-around;
      gap: 12px;
      margin: 10px 0;
      font-size: 15px;
      font-weight: 700;
    }

    #matchScore strong {
      display: block;
      margin-top: 3px;
      font-size: 30px;
      color: #b7ff35;
    }

    #matchClock {
      margin: 5px 0;
      font-size: 38px;
      line-height: 1.1;
      font-weight: 900;
      font-variant-numeric: tabular-nums;
      color: #b7ff35;
    }

    #matchStatus {
      color: #b7ff35 !important;
      font-weight: 700;
    }

    #preparationMessage {
      color: #b7ff35 !important;
      font-weight: 700;
    }

    #matchWinner {
      font-size: 25px;
      font-weight: 900;
      color: #b7ff35;
      margin: 8px 0;
    }
  `;

  document.head.appendChild(style);

  const button = document.createElement("button");
  button.id = "multiplayerButton";
  button.textContent = "Find 1v1";
  document.body.appendChild(button);

  const overlay = document.createElement("div");
  overlay.id = "multiplayerOverlay";

  overlay.innerHTML = `
    <div id="multiplayerCard">
      <h2>1v1 Multiplayer</h2>
      <p id="matchStatus">Find another player for a 60-second match.</p>
      <div id="matchContent"></div>
    </div>
  `;

  document.body.appendChild(overlay);
  button.addEventListener("click", openMatchmaking);
}

function showOverlay() {
  const el = document.getElementById("multiplayerOverlay");
  if (el) el.style.display = "flex";
}

function hideOverlay() {
  const el = document.getElementById("multiplayerOverlay");
  if (el) el.style.display = "none";
}

function setStatus(message) {
  const el = document.getElementById("matchStatus");
  if (el) el.textContent = message;
}

function setContent(html) {
  const el = document.getElementById("matchContent");
  if (el) el.innerHTML = html;
}

function showScreen(mode, status, html) {
  setStatus(status);

  if (screenMode !== mode) {
    screenMode = mode;
    setContent(html);
  }
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function getBridge() {
  return window.PushUpCoachMatchBridge || null;
}

function getBridgeState() {
  const bridge = getBridge();

  return bridge && typeof bridge.getState === "function"
    ? bridge.getState()
    : null;
}

function getLocalCount() {
  const state = getBridgeState();
  return Number(state?.count || 0);
}

function stopPositionLostTimer() {
  if (positionLostTimer) {
    clearTimeout(positionLostTimer);
    positionLostTimer = null;
  }
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function stopClock() {
  if (clockTimer) clearInterval(clockTimer);
  clockTimer = null;
}

function stopScoreTimer() {
  if (scoreTimer) clearInterval(scoreTimer);
  scoreTimer = null;
}

function startPolling() {
  stopPolling();

  pollTimer = setInterval(() => {
    if (matchId) {
      pollMatchState();
    } else if (searching) {
      checkForMatch();
    }
  }, 1200);
}

function startClock() {
  if (clockTimer) return;

  clockTimer = setInterval(updateVisibleClock, 250);
}

function startScoreTimer() {
  if (scoreTimer) return;

  scoreTimer = setInterval(() => {
    if (currentMatchStatus === "active") {
      submitLocalScore();
    }
  }, 550);
}

async function getCurrentUser() {
  const { data, error } = await supabase.auth.getUser();

  if (error) throw error;
  if (!data.user) throw new Error("Please sign in first.");

  currentUserId = data.user.id;
  return currentUserId;
}

async function openMatchmaking() {
  if (searching || matchId) {
    showOverlay();
    return;
  }

  showOverlay();
  searching = true;
  matchFinished = false;
  screenMode = null;

  showScreen(
    "searching",
    "Connecting...",
    "<p>Finding another player...</p>"
  );

  try {
    await getCurrentUser();

    const { data: existing, error: existingError } =
      await supabase.rpc("get_my_active_match");

    if (existingError) throw existingError;

    const existingId = existing?.match_id || existing?.id;

    if (existingId) {
      enterMatch(existingId);
      return;
    }

    const { data, error } =
      await supabase.rpc("find_or_create_match");

    if (error) throw error;

    const foundId = data?.match_id || data?.id;

    if (foundId) {
      enterMatch(foundId);
      return;
    }

    showScreen(
      "searching",
      "Searching for an opponent...",
      "<p>Keep this screen open while we find a player.</p>"
    );

    startPolling();
    await checkForMatch();

  } catch (error) {
    searching = false;
    screenMode = null;

    showScreen(
      "search-error",
      "Connection problem",
      `
        <p>${escapeHTML(error.message || "Could not connect.")}</p>
        <button id="retryMatchButton">Try again</button>
      `
    );

    document.getElementById("retryMatchButton")
      ?.addEventListener("click", openMatchmaking);
  }
}

async function checkForMatch() {
  if (!searching || pollBusy) return;

  pollBusy = true;

  try {
    const { data, error } =
      await supabase.rpc("get_my_active_match");

    if (error) throw error;

    const foundId = data?.match_id || data?.id;

    if (foundId) {
      stopPolling();
      enterMatch(foundId);
    }

  } catch (error) {
    console.error("MATCH SEARCH ERROR:", error);
    setStatus("Still trying to connect...");

  } finally {
    pollBusy = false;
  }
}

function enterMatch(id) {
  if (!id) return;

  stopPositionLostTimer();
  stopClock();
  stopScoreTimer();

  matchId = id;
  searching = false;
  matchFinished = false;
  finishBusy = false;
  scoreBusy = false;

  readySent = false;
  localPrepared = false;
  preparationBusy = false;
  currentMatchStatus = null;

  localBaseline = getLocalCount();
  submittedScore = 0;
  lastSubmitAttempt = 0;
  matchState = null;
  screenMode = null;

  stopPolling();

  if (bridgeUnsubscribe) {
    bridgeUnsubscribe();
    bridgeUnsubscribe = null;
  }

  const bridge = getBridge();

  if (bridge && typeof bridge.subscribe === "function") {
    bridgeUnsubscribe = bridge.subscribe(handleCameraState);
  }

  showScreen(
    "match-ready",
    "Opponent found!",
    `
      <p>Match ID: <strong>${escapeHTML(matchId)}</strong></p>
      <p>Both players must prepare before the match begins.</p>
      <button id="matchReadyButton">I'm Ready</button>
    `
  );

  document.getElementById("matchReadyButton")
    ?.addEventListener("click", sendReady);

  startPolling();
  pollMatchState();
}
async function sendReady() {
  if (!matchId || readySent) return;

  const bridge = getBridge();

  if (!bridge) {
    setStatus("Camera system not ready");
    return;
  }

  setStatus("Starting your camera...");

  try {
    const cameraStarted = await bridge.startCamera();

    if (!cameraStarted) {
      setStatus("Camera is starting. Please try again.");
      return;
    }

    setStatus("Connecting you to the match...");

    const { error } = await supabase.rpc("ready_up_match", {
      p_match_id: matchId
    });

    if (error) throw error;

    readySent = true;

    setStatus("Ready. Preparing your camera...");
    await pollMatchState();

  } catch (error) {
    console.error("READY ERROR:", error);

    setStatus("Could not mark you ready");

    setContent(`
      <p>${escapeHTML(error.message || "Please try again.")}</p>
    `);
    screenMode = "ready-error";
  }
}

async function pollMatchState() {
  if (!matchId || pollBusy || matchFinished) return;

  pollBusy = true;

  try {
    const { data, error } = await supabase.rpc("get_match_state", {
      p_match_id: matchId
    });

    if (error) throw error;
    if (!data) throw new Error("No match state returned.");

    matchState = data;

    if (data.server_time) {
      serverClockOffset =
        new Date(data.server_time).getTime() - Date.now();
    }

    currentMatchStatus = data.status;

    if (data.status === "ready") {
      updateReadyStatus(data);

    } else if (data.status === "preparing") {
      updatePreparingStatus(data);

    } else if (data.status === "countdown") {
      updateCountdown(data);

    } else if (data.status === "active") {
      updateActiveMatch(data);

    } else if (data.status === "completed") {
      showResult(data);

    } else if (data.status === "cancelled") {
      stopClock();
      stopScoreTimer();
      stopPolling();

      showScreen(
        "cancelled",
        "Match cancelled",
        "<p>This match was cancelled.</p>"
      );
    }

  } catch (error) {
    console.error("MATCH STATE ERROR:", error);
    setStatus("Reconnecting to match...");

  } finally {
    pollBusy = false;
  }
}

function updateReadyStatus(data) {
  const meReady = data.player_one === currentUserId
    ? data.player_one_ready
    : data.player_two_ready;

  if (meReady) {
    showScreen(
      "ready-wait",
      "You're ready. Waiting for opponent...",
      `
        <p>Match ID: ${escapeHTML(matchId)}</p>
        <p>Camera running. Waiting for the other player.</p>
      `
    );
  } else {
    setStatus("Opponent found");
  }
}

function updatePreparingStatus(data) {
  stopClock();
  stopScoreTimer();

  showScreen(
    "preparing",
    "Preparing both players...",
    `
      <p>Match ID: ${escapeHTML(matchId)}</p>
      <p>Hold a stable push-up position for 2 seconds.</p>
      <p id="preparationMessage">Checking camera...</p>
    `
  );

  handleCameraState(getBridgeState());
}

function handleCameraState(state) {
  if (!matchId || matchFinished || !state) return;
  if (!readySent) return;

  if (state.positionReady) {
    stopPositionLostTimer();

    if (
      currentMatchStatus === "preparing" &&
      !localPrepared
    ) {
      reportPrepared(true);
    }

  } else if (
    localPrepared &&
    (
      currentMatchStatus === "preparing" ||
      currentMatchStatus === "countdown"
    )
  ) {
    if (!positionLostTimer) {
      positionLostTimer = setTimeout(() => {
        positionLostTimer = null;

        const latestState = getBridgeState();

        if (
          latestState &&
          !latestState.positionReady &&
          localPrepared &&
          (
            currentMatchStatus === "preparing" ||
            currentMatchStatus === "countdown"
          )
        ) {
          reportPrepared(false);
        }
      }, 1500);
    }
  }

  const message = document.getElementById("preparationMessage");

  if (message && currentMatchStatus === "preparing") {
    if (state.positionReady) {
      message.textContent = "Position stable. Waiting for opponent...";
    } else if (state.modelReady && state.running) {
      message.textContent = "Move back until your full body is visible.";
    } else {
      message.textContent = "Loading camera and pose model...";
    }
  }
}

async function reportPrepared(prepared) {
  if (!matchId || preparationBusy || matchFinished) return;
  if (!readySent) return;

  if (prepared && currentMatchStatus !== "preparing") return;

  if (
    !prepared &&
    currentMatchStatus !== "preparing" &&
    currentMatchStatus !== "countdown"
  ) return;

  const now = Date.now();

  if (now - lastPreparationAttempt < 2000) return;
  lastPreparationAttempt = now;

  preparationBusy = true;

  try {
    const { error } = await supabase.rpc("set_match_prepared", {
      p_match_id: matchId,
      p_prepared: prepared
    });

    if (error) throw error;

    localPrepared = prepared;

    if (prepared) {
      localBaseline = getLocalCount();
      submittedScore = 0;
      setStatus("Camera ready. Waiting for opponent...");
    } else {
      setStatus("Position lost. Stabilize again...");
    }

    await pollMatchState();

  } catch (error) {
    console.error("PREPARATION RPC ERROR:", error);

    setStatus("Preparation failed");

    setContent(`
      <p>${escapeHTML(error.message || "Unknown error")}</p>
      <p>Keep your camera open and try again.</p>
    `);

    screenMode = "preparation-error";

  } finally {
    preparationBusy = false;
  }
}

function updateCountdown(data) {
  stopPositionLostTimer();
  stopScoreTimer();

  showScreen(
    "countdown",
    "Both players ready",
    `
      <p>Match ID: ${escapeHTML(matchId)}</p>
      <p>Match starts in</p>
      <div id="matchClock">5</div>
      <p>Get ready for your 60-second match.</p>
    `
  );

  startClock();
  updateVisibleClock();
}

function updateActiveMatch(data) {
  stopPositionLostTimer();

  showScreen(
    "active",
    "Match in progress",
    `
      <p>Match ID: ${escapeHTML(matchId)}</p>
      <p>TIME REMAINING</p>
      <div id="matchClock">60</div>

      <div id="matchScore">
        <div>
          You
          <strong id="myMatchScore">0</strong>
        </div>
        <div>
          Opponent
          <strong id="opponentMatchScore">0</strong>
        </div>
      </div>

      <p id="liveMatchMessage">
        Only valid counted reps are submitted.
      </p>
    `
  );

  updateVisibleScores(data);
  startClock();
  startScoreTimer();
  updateVisibleClock();
}

function updateVisibleScores(data) {
  const myScore = data.player_one === currentUserId
    ? Number(data.player_one_score || 0)
    : Number(data.player_two_score || 0);

  const opponentScore = data.player_one === currentUserId
    ? Number(data.player_two_score || 0)
    : Number(data.player_one_score || 0);

  const mine = document.getElementById("myMatchScore");
  const theirs = document.getElementById("opponentMatchScore");

  if (mine) mine.textContent = myScore;
  if (theirs) theirs.textContent = opponentScore;
}
function updateVisibleClock() {
  if (!matchState || !matchId || matchFinished) return;

  const serverNow = Date.now() + serverClockOffset;
  const clock = document.getElementById("matchClock");

  if (currentMatchStatus === "countdown") {
    if (!matchState.started_at) return;

    const startTime = new Date(matchState.started_at).getTime();

    const seconds = Math.max(
      0,
      Math.ceil((startTime - serverNow) / 1000)
    );

    if (clock) {
      clock.textContent = seconds > 0 ? seconds : "GO!";
    }

  } else if (currentMatchStatus === "active") {
    if (!matchState.ends_at) return;

    const endTime = new Date(matchState.ends_at).getTime();

    const seconds = Math.max(
      0,
      Math.ceil((endTime - serverNow) / 1000)
    );

    if (clock) {
      clock.textContent = seconds;
    }

    if (seconds <= 0) {
      setStatus("Time is up! Calculating results...");
      finishMatch();
    }
  }
}

async function submitLocalScore() {
  if (
    !matchId ||
    matchFinished ||
    currentMatchStatus !== "active" ||
    scoreBusy
  ) return;

  const state = getBridgeState();

  if (!state || !state.canCount) {
    const message = document.getElementById("liveMatchMessage");

    if (message) {
      message.textContent =
        "Tracking unavailable. Score submissions paused.";
    }

    return;
  }

  const currentCount = Number(state.count || 0);
  const score = Math.max(0, currentCount - localBaseline);

  if (score <= submittedScore) return;

  const now = Date.now();

  if (now - lastSubmitAttempt < 550) return;

  lastSubmitAttempt = now;

  const nextScore = Math.min(score, submittedScore + 1);

  scoreBusy = true;

  try {
    const { error } = await supabase.rpc("submit_match_score", {
      p_match_id: matchId,
      p_score: nextScore
    });

    if (error) throw error;

    submittedScore = nextScore;

  } catch (error) {
    console.error("SCORE SUBMISSION ERROR:", error);

  } finally {
    scoreBusy = false;
  }
}

async function finishMatch() {
  if (!matchId || matchFinished || finishBusy) return;

  finishBusy = true;

  try {
    const { data, error } = await supabase.rpc("finish_match", {
      p_match_id: matchId
    });

    if (error) throw error;

    if (data && data.status === "completed") {
      let finalData = {
        ...(matchState || {}),
        ...data
      };

      const { data: latest, error: latestError } =
        await supabase.rpc("get_match_state", {
          p_match_id: matchId
        });

      if (!latestError && latest) {
        finalData = {
          ...finalData,
          ...latest
        };
      }

      showResult(finalData);

    } else {
      await pollMatchState();
    }

  } catch (error) {
    console.error("FINISH MATCH ERROR:", error);
    setStatus("Waiting for match result...");

  } finally {
    finishBusy = false;
  }
}

function showResult(data) {
  if (matchFinished) return;

  matchFinished = true;
  currentMatchStatus = "completed";

  stopPolling();
  stopClock();
  stopScoreTimer();
  stopPositionLostTimer();

  if (bridgeUnsubscribe) {
    bridgeUnsubscribe();
    bridgeUnsubscribe = null;
  }

  const playerOne = data.player_one;
  const playerTwo = data.player_two;

  let myScore = 0;
  let opponentScore = 0;

  if (playerOne === currentUserId) {
    myScore = Number(data.player_one_score || 0);
    opponentScore = Number(data.player_two_score || 0);

  } else if (playerTwo === currentUserId) {
    myScore = Number(data.player_two_score || 0);
    opponentScore = Number(data.player_one_score || 0);

  } else {
    myScore = Number(data.player_one_score || 0);
    opponentScore = Number(data.player_two_score || 0);
  }

  let result = "IT'S A DRAW!";

  if (data.winner_id === currentUserId) {
    result = "YOU WON!";
  } else if (data.winner_id) {
    result = "OPPONENT WON!";
  }

  screenMode = "completed";

  showScreen(
    "completed",
    "Match completed",
    `
      <div id="matchWinner">${result}</div>

      <div id="matchScore">
        <div>
          You
          <strong>${myScore}</strong>
        </div>
        <div>
          Opponent
          <strong>${opponentScore}</strong>
        </div>
      </div>

      <p>Final result</p>
      <button id="matchCloseButton">Close</button>
    `
  );

  document.getElementById("matchCloseButton")
    ?.addEventListener("click", closeMatch);
}

function closeMatch() {
  stopPolling();
  stopClock();
  stopScoreTimer();
  stopPositionLostTimer();

  if (bridgeUnsubscribe) {
    bridgeUnsubscribe();
    bridgeUnsubscribe = null;
  }

  matchId = null;
  searching = false;
  matchFinished = false;
  finishBusy = false;
  scoreBusy = false;

  readySent = false;
  localPrepared = false;
  preparationBusy = false;
  currentMatchStatus = null;

  matchState = null;
  pollBusy = false;
  screenMode = null;

  hideOverlay();
}

createMatchUI();
