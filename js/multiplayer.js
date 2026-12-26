import { supabase } from "./supabase.js";

let checkingMatch = false;
let pollTimer = null;
let currentUserId = null;

function createMatchUI() {
  if (document.getElementById("multiplayerOverlay")) return;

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
      background: rgba(0,0,0,.88);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }

    #multiplayerCard {
      width: 100%;
      max-width: 380px;
      background: #0d1f16;
      border: 1px solid #28583d;
      border-radius: 18px;
      padding: 24px;
      text-align: center;
      color: #effaf3;
    }

    #multiplayerCard h2 {
      margin-bottom: 16px;
    }

    #matchStatus {
      color: #55e69a;
      min-height: 48px;
      margin: 20px 0;
    }

    #multiplayerCard button {
      width: 100%;
      margin-top: 10px;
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
      <h2>1v1 Matchmaking</h2>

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
  if (checkingMatch) return;

  checkingMatch = true;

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

    await checkForMatch();

    if (pollTimer) clearInterval(pollTimer);

    pollTimer = setInterval(checkForMatch, 2500);

  } catch (error) {
    status.textContent = error.message;
    findButton.disabled = false;
    checkingMatch = false;
  }
}

async function checkForMatch() {
  try {
    if (!currentUserId) return;

    // First check whether a match has already been created.
    const { data: existingMatches, error: matchError } =
      await supabase
        .from("matches")
        .select("id, player_one, player_two, status")
        .or(
          `player_one.eq.${currentUserId},player_two.eq.${currentUserId}`
        )
        .in("status", ["ready", "active"])
        .order("created_at", { ascending: false })
        .limit(1);

    if (matchError) throw matchError;

    if (existingMatches && existingMatches.length > 0) {
      showMatchFound(existingMatches[0]);
      return;
    }

    // No existing match: ask the server to find an opponent.
    const { data, error } =
      await supabase.rpc("find_or_create_match");

    if (error) throw error;

    if (data?.status === "matched") {
      showMatchFound(data);
    } else {
      const status = document.getElementById("matchStatus");

      if (status) {
        status.textContent = "Waiting for another player...";
      }
    }

  } catch (error) {
    console.error("Matchmaking error:", error);

    const status = document.getElementById("matchStatus");

    if (status) {
      status.textContent = "Connection problem: " + error.message;
    }
  }
}

function showMatchFound(match) {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  checkingMatch = false;

  const status = document.getElementById("matchStatus");
  const findButton = document.getElementById("findMatchButton");

  if (status) {
    status.textContent = "Opponent found! Match ID: " + match.id;
  }

  if (findButton) {
    findButton.textContent = "Match Found";
    findButton.disabled = true;
  }

  console.log("Match found:", match);
}

async function closeMatchmaking() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  checkingMatch = false;

  // Remove this user's waiting queue entry.
  if (currentUserId) {
    const { error } = await supabase
      .from("matchmaking_queue")
      .delete()
      .eq("user_id", currentUserId);

    if (error) {
      console.error("Queue cancellation error:", error);
    }
  }

  currentUserId = null;

  const overlay = document.getElementById("multiplayerOverlay");

  if (overlay) overlay.remove();
}

createMatchUI();
