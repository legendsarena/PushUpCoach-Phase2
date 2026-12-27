
import { supabase } from "./supabase.js";

let pollTimer = null;
let currentUserId = null;
let searching = false;
let pollBusy = false;

let matchId = null;
let matchFinished = false;
let readySent = false;

let localBaseline = 0;
let submittedScore = 0;
let lastSubmitAttempt = 0;
let serverClockOffset = 0;

function createMatchUI() {
  if (document.getElementById("multiplayerButton")) return;

  const style = document.createElement("style");

  style.textContent = `
    #multiplayerButton {
      min-height: 42px;
      background: #173d29;
      border: 1px solid #55e69a;
      color: #55e69a;
      border-radius: 10px;
      font-weight: 700;
      margin-top: 4px;
    }

    #multiplayerOverlay {
      position: fixed;
      inset: 0;
      z-index: 9999;
      background: rgba(0,0,0,.90);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px;
    }

    #multiplayerCard {
      width: 100%;
      max-width: 390px;
      max-height: 90vh;
      overflow-y: auto;
      background: #0d1f16;
      border: 1px solid #28583d;
      border-radius: 18px;
      padding: 24px;
      text-align: center;
      color: #effaf3;
    }

    #multiplayerCard h2 {
      margin-bottom: 14px;
    }

    #matchStatus {
      color: #55e69a;
      min-height: 45px;
      margin: 16px 0;
      overflow-wrap: anywhere;
    }

    #multiplayerCard button {
      width: 100%;
      min-height: 46px;
      margin-top: 10px;
      border-radius: 10px;
      border: 1px solid #55e69a;
      background: #173d29;
      color: #55e69a;
      font-weight: 700;
    }

    #multiplayerCard button:disabled {
      opacity: .55;
    }

    #matchTimer {
      font-size: 48px;
      font-weight: 800;
      color: #55e69a;
      margin: 18px 0;
      font-variant-numeric: tabular-nums;
    }

    #matchScores {
      display: flex;
      justify-content: space-around;
      gap: 12px;
      margin: 20px 0;
    }

    .matchScoreBox {
      flex: 1;
      padding: 14px 8px;
      border: 1px solid #28583d;
      border-radius: 12px;
      background: #10291c;
    }

    .matchScoreNumber {
      font-size: 34px;
      font-weight: 800;
      color: #55e69a;
    }

    .matchScoreLabel {
      font-size: 12px;
      color: #b6cbbd;
      margin-top: 5px;
    }

    #matchInstructions {
      color: #c5d8cb;
      font-size: 13px;
      line-height: 1.6;
      margin: 14px 0;
    }
  `;

  document.head.appendChild(style);

  const button = document.createElement("button");
  button.id = "multiplayerButton";
  button.textContent = "1v1 Multiplayer";

  const panel = document.getElementById("panel");

  if (!panel) {
    console.error("Multiplayer: panel not found.");
    return;
  }

  panel.appendChild(button);
  button.addEventListener("click", openMatchmaking);
}

function openMatchmaking() {
  if (document.getElementById("multiplayerOverlay")) return;

  const overlay = document.createElement("div");
  overlay.id = "multiplayerOverlay";

  overlay.innerHTML = `
    <div id="multiplayerCard">
      <h2>1v1 Multiplayer</h2>
      <p>Find another player for a 60-second match.</p>

      <div id="matchStatus">
        Ready to find an opponent.
      </div>

      <button id="findMatchButton">
        Find Opponent
      </button>

      <button id="cancelMatchButton">
        Close
      </button>
    </div>
  `;

  document.body.appendChild(overlay);

  document
    .getElementById("findMatchButton")
    .addEventListener("click", startMatchmaking);

  document
    .getElementById("cancelMatchButton")
    .addEventListener("click", closeMatchmaking);
}

async function startMatchmaking() {
  if (searching) return;

  searching = true;

  const status = document.getElementById("matchStatus");
  const findButton = document.getElementById("findMatchButton");

  findButton.disabled = true;
  status.textContent = "Connecting to matchmaking...";

  try {
    const { data: sessionData, error: sessionError } =
      await supabase.auth.getSession();

    if (sessionError) throw sessionError;

    const user = sessionData.session?.user;

    if (!user) {
      throw new Error("Please sign in first.");
    }

    currentUserId = user.id;

    status.textContent = "Searching for an opponent...";

    const matched = await checkForMatch();

    if (!matched && searching) {
      pollTimer = setInterval(checkForMatch, 2000);
    }

  } catch (error) {
    console.error("Matchmaking start error:", error);

    status.textContent = "Connection problem: " + error.message;

    searching = false;
    findButton.disabled = false;
  }
}

async function checkForMatch() {
  if (!currentUserId || !searching || pollBusy) {
    return false;
  }

  pollBusy = true;

  try {
    const { data: existing, error: existingError } =
      await supabase.rpc("get_my_active_match");

    if (existingError) throw existingError;

    if (existing?.status === "matched") {
      enterMatch(existing.match_id);
      return true;
    }

    const { data, error } =
      await supabase.rpc("find_or_create_match");

    if (error) throw error;

    if (data?.status === "matched") {
      enterMatch(data.match_id);
      return true;
    }

    const status = document.getElementById("matchStatus");

    if (status && searching) {
      status.textContent = "Waiting for another player...";
    }

    return false;

  } catch (error) {
    console.error("Match discovery error:", error);

    const status = document.getElementById("matchStatus");

    if (status && searching) {
      status.textContent = "Connection problem: " + error.message;
    }

    return false;

  } finally {
    pollBusy = false;
  }
}

function enterMatch(id) {
  if (!id) return;

  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  searching = false;
  matchId = id;
  matchFinished = false;
  readySent = false;
  submittedScore = 0;
  lastSubmitAttempt = 0;

  renderReadyScreen();

  console.log("Match joined:", matchId);

  pollMatchState();

  pollTimer = setInterval(pollMatchState, 1000);
}

function renderReadyScreen() {
  const card = document.getElementById("multiplayerCard");
  if (!card) return;

  card.innerHTML = `
    <h2>Opponent found!</h2>

    <div id="matchStatus">
      Match ID: ${matchId}
    </div>

    <div id="matchInstructions">
      <strong>Match instructions</strong><br>
      1. Keep your camera running.<br>
      2. Use standard push-up form.<br>
      3. Only valid counted reps score.<br>
      4. Both players must press Ready.<br>
      5. The match lasts 60 seconds.
    </div>

    <button id="readyButton">
      I'm Ready
    </button>
  `;

  document
    .getElementById("readyButton")
    .addEventListener("click", sendReady);
}

async function sendReady() {
  if (!matchId || readySent || matchFinished) return;

  const button = document.getElementById("readyButton");
  const status = document.getElementById("matchStatus");

  button.disabled = true;
  button.textContent = "Sending ready status...";
  status.textContent = "Waiting for the other player...";

  try {
    const { error } = await supabase.rpc("ready_up_match", {
      p_match_id: matchId
    });

    if (error) throw error;

    readySent = true;
    button.textContent = "You're Ready ✓";

    await pollMatchState();

  } catch (error) {
    console.error("Ready error:", error);

    button.disabled = false;
    button.textContent = "Try Again";
    status.textContent = "Could not ready up: " + error.message;
  }
}

async function pollMatchState() {
  if (!matchId || matchFinished || pollBusy) return;

  pollBusy = true;

  try {
    const { data, error } = await supabase.rpc("get_match_state", {
      p_match_id: matchId
    });

    if (error) throw error;

    if (!data) throw new Error("Empty match response.");

    if (data.server_time) {
      serverClockOffset =
        new Date(data.server_time).getTime() - Date.now();
    }

    if (data.status === "completed") {
      showFinalResult(data);
      return;
    }

    if (data.status === "cancelled") {
      showMatchMessage("This match was cancelled.");
      return;
    }

    if (data.status === "ready") {
      updateReadyStatus(data);
      return;
    }

    if (data.status === "active") {
      await updateActiveMatch(data);
    }

  } catch (error) {
    console.error("Match state error:", error);

    const status = document.getElementById("matchStatus");

    if (status && !matchFinished) {
      status.textContent = "Reconnecting... " + error.message;
    }

  } finally {
    pollBusy = false;
  }
}

function updateReadyStatus(data) {
  const status = document.getElementById("matchStatus");
  if (!status) return;

  const myReady =
    data.player_one === currentUserId
      ? data.player_one_ready
      : data.player_two_ready;

  const opponentReady =
    data.player_one === currentUserId
      ? data.player_two_ready
      : data.player_one_ready;

  if (myReady && opponentReady) {
    status.textContent = "Both players ready! Starting...";
  } else if (myReady) {
    status.textContent = "You're ready. Waiting for opponent...";
  } else if (opponentReady) {
    status.textContent = "Opponent is ready. Press Ready!";
  } else {
    status.textContent = "Both players must press Ready.";
  }
}

async function updateActiveMatch(data) {
  const card = document.getElementById("multiplayerCard");
  if (!card) return;

  if (!document.getElementById("matchTimer")) {
    renderActiveScreen();
    localBaseline = getLocalCount();
    submittedScore = 0;
  }

  const myScore =
    data.player_one === currentUserId
      ? data.player_one_score
      : data.player_two_score;

  const opponentScore =
    data.player_one === currentUserId
      ? data.player_two_score
      : data.player_one_score;

  const myScoreElement = document.getElementById("myMatchScore");
  const opponentScoreElement =
    document.getElementById("opponentMatchScore");

  if (myScoreElement) {
    myScoreElement.textContent = myScore ?? 0;
  }

  if (opponentScoreElement) {
    opponentScoreElement.textContent = opponentScore ?? 0;
  }

  if (data.ends_at) {
    const endTime = new Date(data.ends_at).getTime();
    const serverNow = Date.now() + serverClockOffset;

    const secondsLeft = Math.max(
      0,
      Math.ceil((endTime - serverNow) / 1000)
    );

    const timer = document.getElementById("matchTimer");

    if (timer) {
      timer.textContent = secondsLeft;
    }

    if (secondsLeft <= 0) {
      await finishMatch();
      return;
    }
  }

  await submitNewRep();
}

function renderActiveScreen() {
  const card = document.getElementById("multiplayerCard");
  if (!card) return;

  card.innerHTML = `
    <h2>Match in Progress</h2>

    <div id="matchStatus">
      Complete valid push-ups!
    </div>

    <div id="matchTimer">60</div>

    <div id="matchScores">
      <div class="matchScoreBox">
        <div class="matchScoreNumber" id="myMatchScore">0</div>
        <div class="matchScoreLabel">YOUR SCORE</div>
      </div>

      <div class="matchScoreBox">
        <div class="matchScoreNumber" id="opponentMatchScore">0</div>
        <div class="matchScoreLabel">OPPONENT</div>
      </div>
    </div>

    <div id="matchInstructions">
      Keep your camera running and perform standard push-ups.
      Only valid reps count.
    </div>
  `;
}

function getLocalCount() {
  const element = document.getElementById("count");

  if (!element) return 0;

  const value = Number.parseInt(element.textContent, 10);

  return Number.isFinite(value) ? value : 0;
}

async function submitNewRep() {
  if (!matchId || matchFinished) return;

  const localScore = Math.max(
    0,
    getLocalCount() - localBaseline
  );

  const now = Date.now();

  if (localScore <= submittedScore) return;
  if (localScore > 100) return;
  if (now - lastSubmitAttempt < 550) return;

  lastSubmitAttempt = now;

  const nextScore = submittedScore + 1;

  try {
    const { error } = await supabase.rpc("submit_match_score", {
      p_match_id: matchId,
      p_score: nextScore
    });

    if (error) {
      console.warn("Score update delayed:", error.message);
      return;
    }

    submittedScore = nextScore;

  } catch (error) {
    console.error("Score submission error:", error);
  }
}

async function finishMatch() {
  if (!matchId || matchFinished) return;

  try {
    const { error } = await supabase.rpc("finish_match", {
      p_match_id: matchId
    });

    if (error) {
      console.error("Finish match error:", error);
      return;
    }

    await pollMatchState();

  } catch (error) {
    console.error("Finish error:", error);
  }
}

function showFinalResult(data) {
  if (matchFinished) return;

  matchFinished = true;

  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  const myScore =
    data.player_one === currentUserId
      ? data.player_one_score
      : data.player_two_score;

  const opponentScore =
    data.player_one === currentUserId
      ? data.player_two_score
      : data.player_one_score;

  let result = "It's a draw!";

  if (data.winner_id === currentUserId) {
    result = "YOU WIN!";
  } else if (data.winner_id) {
    result = "YOU LOST";
  }

  const card = document.getElementById("multiplayerCard");
  if (!card) return;

  card.innerHTML = `
    <h2>Match Finished</h2>

    <div id="matchStatus">${result}</div>

    <div id="matchScores">
      <div class="matchScoreBox">
        <div class="matchScoreNumber">${myScore ?? 0}</div>
        <div class="matchScoreLabel">YOUR SCORE</div>
      </div>

      <div class="matchScoreBox">
        <div class="matchScoreNumber">${opponentScore ?? 0}</div>
        <div class="matchScoreLabel">OPPONENT</div>
      </div>
    </div>

    <button id="closeFinalButton">Close</button>
  `;

  document
    .getElementById("closeFinalButton")
    .addEventListener("click", closeMatchmaking);
}

function showMatchMessage(message) {
  matchFinished = true;

  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  const status = document.getElementById("matchStatus");

  if (status) status.textContent = message;
}

async function closeMatchmaking() {
  if (searching && currentUserId) {
    const { error } = await supabase
      .from("matchmaking_queue")
      .delete()
      .eq("user_id", currentUserId);

    if (error) {
      console.error("Queue cancellation error:", error);
    }
  }

  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  searching = false;
  currentUserId = null;
  matchId = null;
  matchFinished = false;
  readySent = false;
  pollBusy = false;

  const overlay = document.getElementById("multiplayerOverlay");

  if (overlay) overlay.remove();
}

createMatchUI();
