import { supabase } from "./supabase.js";

let searchTimer = null;
let matchTimer = null;
let scoreTimer = null;
let currentUserId = null;
let currentMatchId = null;
let currentMatchState = null;
let readyBaseline = null;
let lastSubmittedScore = 0;
let serverOffset = 0;
let busy = false;
let matchChannel = null;
let finishing = false;

function addStyles() {
  if (document.getElementById("multiplayerStyles")) return;

  const style = document.createElement("style");
  style.id = "multiplayerStyles";

  style.textContent = `
    #multiplayerButton {
      min-height: 42px;
      width: 100%;
      background: #173d29;
      border: 1px solid #55e69a;
      color: #55e69a;
      border-radius: 10px;
      font-weight: 700;
      margin-top: 5px;
    }

    #multiplayerOverlay {
      position: fixed;
      z-index: 9999;
      top: 8px;
      left: 0;
      right: 0;
      display: flex;
      justify-content: center;
      padding: 8px;
      pointer-events: none;
    }

    #multiplayerCard {
      pointer-events: auto;
      width: 100%;
      max-width: 390px;
      max-height: 82vh;
      overflow-y: auto;
      background: rgba(8, 24, 15, .96);
      border: 1px solid #39744f;
      border-radius: 15px;
      padding: 16px;
      color: #effaf3;
      text-align: center;
      box-shadow: 0 8px 30px rgba(0,0,0,.45);
    }

    #multiplayerCard h2 {
      margin: 0 0 8px;
      font-size: 20px;
    }

    #matchStatus {
      color: #a9e9c0;
      min-height: 24px;
      margin: 10px 0;
      overflow-wrap: anywhere;
    }

    #matchId {
      font-size: 10px;
      color: #9ab5a3;
      overflow-wrap: anywhere;
      margin: 8px 0;
    }

    #matchScores {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin: 12px 0;
    }

    .matchScoreBox {
      background: #142d1e;
      border: 1px solid #315b40;
      border-radius: 10px;
      padding: 10px 5px;
    }

    .matchScoreLabel {
      font-size: 11px;
      color: #b5cabb;
    }

    .matchScoreValue {
      font-size: 30px;
      font-weight: 800;
      color: #55e69a;
    }

    #matchCountdown {
      font-size: 32px;
      font-weight: 800;
      margin: 8px 0;
    }

    #multiplayerCard button {
      width: 100%;
      min-height: 42px;
      margin-top: 8px;
      border-radius: 9px;
      font-weight: 700;
    }

    #readyMatchButton {
      background: #55e69a;
      color: #07110c;
      border: 0;
    }

    #closeMatchButton {
      background: #26382d;
      color: white;
      border: 1px solid #53685a;
    }

    #matchHelp {
      font-size: 11px;
      color: #b5cabb;
      line-height: 1.4;
      margin-top: 9px;
    }
  `;

  document.head.appendChild(style);
}

function createMatchUI() {
  if (document.getElementById("multiplayerButton")) return;

  const panel = document.getElementById("panel");

  if (!panel) {
    console.error("Multiplayer: panel not found.");
    return;
  }

  addStyles();

  const button = document.createElement("button");
  button.id = "multiplayerButton";
  button.textContent = "1v1 Multiplayer";

  button.addEventListener("click", openMatchmaking);
  panel.appendChild(button);
}

function openMatchmaking() {
  if (document.getElementById("multiplayerOverlay")) return;

  const overlay = document.createElement("div");
  overlay.id = "multiplayerOverlay";

  overlay.innerHTML = `
    <div id="multiplayerCard">
      <h2>1v1 Match</h2>

      <div id="matchStatus">
        Find an opponent for a 60-second match.
      </div>

      <div id="matchId"></div>

      <div id="matchScores" hidden>
        <div class="matchScoreBox">
          <div class="matchScoreLabel">YOUR SCORE</div>
          <div class="matchScoreValue" id="myScore">0</div>
        </div>

        <div class="matchScoreBox">
          <div class="matchScoreLabel">OPPONENT</div>
          <div class="matchScoreValue" id="opponentScore">0</div>
        </div>
      </div>

      <div id="matchCountdown" hidden>60</div>

      <button id="findMatchButton">
        Find Opponent
      </button>

      <button id="readyMatchButton" hidden>
        Ready
      </button>

      <button id="closeMatchButton">
        Close
      </button>

      <div id="matchHelp">
        Keep your camera running. Start your push-ups only after
        both players are ready and the countdown begins.
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  document
    .getElementById("findMatchButton")
    .addEventListener("click", startMatchmaking);

  document
    .getElementById("readyMatchButton")
    .addEventListener("click", readyForMatch);

  document
    .getElementById("closeMatchButton")
    .addEventListener("click", closeMatch);
}

function setStatus(message) {
  const element = document.getElementById("matchStatus");
  if (element) element.textContent = message;
}

function setButton(id, text, disabled, hidden = false) {
  const button = document.getElementById(id);
  if (!button) return;

  button.textContent = text;
  button.disabled = disabled;
  button.hidden = hidden;
}

function getCount() {
  const element = document.getElementById("count");
  const value = Number.parseInt(element?.textContent ?? "0", 10);

  return Number.isFinite(value) && value >= 0 ? value : 0;
}

async function getCurrentUser() {
  const { data, error } = await supabase.auth.getSession();

  if (error) throw error;

  const user = data.session?.user;

  if (!user) {
    throw new Error("Please sign in before matchmaking.");
  }

  return user;
}

async function startMatchmaking() {
  if (busy) return;

  busy = true;
  setButton("findMatchButton", "Searching...", true);
  setStatus("Connecting to matchmaking...");

  try {
    const user = await getCurrentUser();
    currentUserId = user.id;

    await checkForMatch();

    if (!currentMatchId) {
      searchTimer = setInterval(checkForMatch, 2500);
    }
  } catch (error) {
    console.error(error);
    setStatus("Matchmaking error: " + error.message);
    setButton("findMatchButton", "Try Again", false);
    busy = false;
  }
}

async function checkForMatch() {
  if (!currentUserId || currentMatchId) return;

  try {
    // Recover an existing ready or active match first.
    const { data: existing, error: existingError } =
      await supabase
        .from("matches")
        .select("id")
        .or(
          `player_one.eq.${currentUserId},player_two.eq.${currentUserId}`
        )
        .in("status", ["ready", "active"])
        .order("created_at", { ascending: false })
        .limit(1);

    if (existingError) throw existingError;

    if (existing?.length) {
      await enterMatch(existing[0].id);
      return;
    }

    const { data, error } =
      await supabase.rpc("find_or_create_match");

    if (error) throw error;

    if (data?.status === "matched" && data.match_id) {
      await enterMatch(data.match_id);
    } else {
      setStatus("Waiting for another player...");
    }
  } catch (error) {
    console.error("Matchmaking check failed:", error);
    setStatus("Connection problem: " + error.message);
  }
}

async function enterMatch(matchId) {
  if (currentMatchId) return;

  currentMatchId = matchId;
  stopSearch();

  readyBaseline = getCount();
  lastSubmittedScore = 0;

  document.getElementById("matchId").textContent =
    "Match ID: " + matchId;

  document.getElementById("matchScores").hidden = false;

  setButton("findMatchButton", "Opponent Found", true, true);
  setButton("readyMatchButton", "Ready", false, false);

  setStatus("Opponent found. Both players must press Ready.");

  subscribeToMatch();
  await refreshMatchState();
  startStatePolling();
}

async function readyForMatch() {
  if (!currentMatchId || busy) return;

  busy = true;
  setButton("readyMatchButton", "Waiting...", true);

  // Capture the local training count before the match begins.
  readyBaseline = getCount();
  lastSubmittedScore = 0;

  try {
    const { data, error } = await supabase.rpc(
      "ready_up_match",
      { p_match_id: currentMatchId }
    );

    if (error) throw error;

    setStatus(
      data?.status === "active"
        ? "Both players ready. Match starting!"
        : "You're ready. Waiting for your opponent..."
    );

    await refreshMatchState();
  } catch (error) {
    console.error(error);
    setStatus("Could not ready up: " + error.message);
    setButton("readyMatchButton", "Ready", false);
  } finally {
    busy = false;
  }
}

function subscribeToMatch() {
  if (!currentMatchId) return;

  if (matchChannel) {
    supabase.removeChannel(matchChannel);
    matchChannel = null;
  }

  matchChannel = supabase
    .channel("match-" + currentMatchId)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "matches",
        filter: "id=eq." + currentMatchId
      },
      () => {
        refreshMatchState();
      }
    )
    .subscribe((status) => {
      if (status === "SUBSCRIBED") {
        console.log("Match realtime connected.");
      } else if (status === "CHANNEL_ERROR") {
        console.warn("Realtime connection problem.");
      }
    });
}

function startStatePolling() {
  if (matchTimer) clearInterval(matchTimer);

  matchTimer = setInterval(refreshMatchState, 1000);
}

async function refreshMatchState() {
  if (!currentMatchId) return;

  try {
    const { data, error } = await supabase.rpc(
      "get_match_state",
      { p_match_id: currentMatchId }
    );

    if (error) throw error;

    if (!data) return;

    currentMatchState = data;

    if (data.server_time) {
      serverOffset =
        new Date(data.server_time).getTime() - Date.now();
    }

    renderMatchState(data);
  } catch (error) {
    console.error("Match state error:", error);
    setStatus("Reconnecting to match...");
  }
}

function renderMatchState(match) {
  if (!currentUserId) return;

  const isPlayerOne = match.player_one === currentUserId;

  const myScore = isPlayerOne
    ? match.player_one_score
    : match.player_two_score;

  const opponentScore = isPlayerOne
    ? match.player_two_score
    : match.player_one_score;

  document.getElementById("myScore").textContent = myScore ?? 0;
  document.getElementById("opponentScore").textContent =
    opponentScore ?? 0;

  if (match.status === "ready") {
    const meReady = isPlayerOne
      ? match.player_one_ready
      : match.player_two_ready;

    const opponentReady = isPlayerOne
      ? match.player_two_ready
      : match.player_one_ready;

    if (meReady) {
      setButton("readyMatchButton", "You're Ready", true);
      setStatus(
        opponentReady
          ? "Both players ready. Starting..."
          : "You're ready. Waiting for opponent..."
      );
    } else {
      setButton("readyMatchButton", "Ready", false);
      setStatus("Opponent found. Press Ready when you're prepared.");
    }

    return;
  }

  if (match.status === "active") {
    setButton("readyMatchButton", "Match Active", true, true);
    setStatus("Match active! Complete valid push-ups.");

    startScorePolling();
    updateCountdown();
    return;
  }

  if (match.status === "completed") {
    stopScorePolling();
    stopCountdown();

    const winner = match.winner_id;

    if (!winner) {
      setStatus(
        `Match draw! Final score: ${myScore} - ${opponentScore}`
      );
    } else if (winner === currentUserId) {
      setStatus(
        `You won! Final score: ${myScore} - ${opponentScore}`
      );
    } else {
      setStatus(
        `Opponent won. Final score: ${myScore} - ${opponentScore}`
      );
    }

    setButton("readyMatchButton", "Match Finished", true, true);
    return;
  }

  if (match.status === "cancelled") {
    stopScorePolling();
    stopCountdown();
    setStatus("This match was cancelled.");
  }
}

function startScorePolling() {
  if (scoreTimer) return;

  scoreTimer = setInterval(submitLocalScore, 300);
  submitLocalScore();
}

function stopScorePolling() {
  if (scoreTimer) {
    clearInterval(scoreTimer);
    scoreTimer = null;
  }
}

async function submitLocalScore() {
  if (
    !currentMatchId ||
    currentMatchState?.status !== "active" ||
    readyBaseline === null
  ) {
    return;
  }

  const currentCount = getCount();

  // Do not allow a training counter reset to create a negative score.
  if (currentCount < readyBaseline) return;

  const matchScore = currentCount - readyBaseline;

  if (
    matchScore <= lastSubmittedScore ||
    matchScore > 100
  ) {
    return;
  }

  try {
    const { error } = await supabase.rpc(
      "submit_match_score",
      {
        p_match_id: currentMatchId,
        p_score: matchScore
      }
    );

    if (error) throw error;

    lastSubmittedScore = matchScore;
  } catch (error) {
    console.error("Score submission failed:", error);
    setStatus("Score sync problem. Retrying...");
  }
}

function updateCountdown() {
  if (!currentMatchState?.ends_at) return;

  const endTime = new Date(
    currentMatchState.ends_at
  ).getTime();

  const serverNow = Date.now() + serverOffset;
  const remaining = Math.max(
    0,
    Math.ceil((endTime - serverNow) / 1000)
  );

  const countdown = document.getElementById("matchCountdown");

  if (countdown) {
    countdown.hidden = false;
    countdown.textContent = remaining;
  }

  if (remaining <= 0) {
    finishMatch();
  }
}

async function finishMatch() {
  if (!currentMatchId || finishing) return;

  finishing = true;
  stopScorePolling();

  try {
    const { error } = await supabase.rpc(
      "finish_match",
      { p_match_id: currentMatchId }
    );

    if (error) {
      // Another player or a later poll may finish it.
      console.warn("Finish request:", error.message);
    }

    await refreshMatchState();
  } catch (error) {
    console.error("Could not finish match:", error);
  } finally {
    finishing = false;
  }
}

function stopCountdown() {
  const countdown = document.getElementById("matchCountdown");

  if (countdown) countdown.hidden = true;
}

function stopSearch() {
  if (searchTimer) {
    clearInterval(searchTimer);
    searchTimer = null;
  }
}

function stopMatchSystems() {
  stopSearch();
  stopScorePolling();

  if (matchTimer) {
    clearInterval(matchTimer);
    matchTimer = null;
  }

  if (matchChannel) {
    supabase.removeChannel(matchChannel);
    matchChannel = null;
  }
}

async function closeMatch() {
  stopMatchSystems();

  // Remove a queue entry only if this user is still waiting.
  if (currentUserId && !currentMatchId) {
    const { error } = await supabase
      .from("matchmaking_queue")
      .delete()
      .eq("user_id", currentUserId);

    if (error) {
      console.error("Queue cleanup failed:", error);
    }
  }

  currentUserId = null;
  currentMatchId = null;
  currentMatchState = null;
  readyBaseline = null;
  lastSubmittedScore = 0;
  busy = false;
  finishing = false;

  const overlay = document.getElementById("multiplayerOverlay");
  if (overlay) overlay.remove();
}

createMatchUI();
