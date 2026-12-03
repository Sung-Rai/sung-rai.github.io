import { ROLE_KEYS, generateOptimalTeams } from './teamAlgorithm.js';
import { generateRoleAwareTeams } from "./roleAwareAlgorithm.js";
import { renderCompactLabels } from "./numberlineLabels.js";
import { setupNumberlineFeedback } from "./numberlineFeedback.js";
import { ROSTER_LIMIT, setupPlayerPicker } from "./playerPicker.js";
import { fetchPlayerActivity, fetchRoleAssessments } from "./playerProfilesApi.js";
import { setupPlayersTab } from "./playersTab.js";
import { setupOwnerLock } from "./ownerLock.js";
import { setupRoleRatingPreview } from "./roleRatingPreview.js";
import { saveCompletedGame, fetchPlayers } from "./statsApi.js";
import { setupStatsTab, refreshStats } from "./statsTab.js";
import { setupGameImport } from "./importGames.js";
import { supabase } from "./supabaseClient.js";
import {
  getChampionIndex,
  attachChampionAutocomplete,
  canonicalizeChampionName
} from "./champions.js";
import {
  loginWithUsername,
  logout,
  getCurrentUser,
  isAdmin
} from "./auth.js";

let adminMode = false;

// -------------------- Rating slider --------------------

const participants = [];


const line = document.querySelector(".shared-line");
const list = document.querySelector(".participants-list");
const numberlineFeedback = setupNumberlineFeedback(line);

function setAdminUiEnabled(enabled) {
  document.querySelectorAll("[data-admin-only]").forEach((element) => {
    element.hidden = !enabled;
  });

  if (!enabled) {
    const activeAdminPanel = document.querySelector(".tab-panel.active[data-admin-only]");

    if (activeAdminPanel) {
      document.querySelectorAll(".tab-panel").forEach(panel => {
        panel.classList.remove("active");
      });

      document.querySelectorAll("[data-tab]").forEach(button => {
        button.classList.remove("active");
      });

      document.getElementById("generator-tab")?.classList.add("active");
      document.querySelector("[data-tab='generator']")?.classList.add("active");
    }
  }
}

async function refreshAuthState() {
  const user = await getCurrentUser();
  adminMode = await isAdmin();

  const usernameInput = document.getElementById("login-username");
  const passwordInput = document.getElementById("login-password");
  const loginButton = document.getElementById("login-btn");
  const logoutButton = document.getElementById("logout-btn");
  const status = document.getElementById("auth-status");

  if (user && adminMode) {
    status.textContent = "Admin mode unlocked";
    usernameInput.hidden = true;
    passwordInput.hidden = true;
    loginButton.hidden = true;
    logoutButton.hidden = false;
  } else if (user && !adminMode) {
    status.textContent = "Logged in, but not authorised";
    usernameInput.hidden = true;
    passwordInput.hidden = true;
    loginButton.hidden = true;
    logoutButton.hidden = false;
  } else {
    status.textContent = "Base mode";
    usernameInput.hidden = false;
    passwordInput.hidden = false;
    loginButton.hidden = false;
    logoutButton.hidden = true;
  }

  setAdminUiEnabled(adminMode);

  if (adminMode) {
    await loadDatabasePlayers();
  } else {
    clearAdminGeneratedUi();

    if (usernameInput) usernameInput.value = "";
    if (passwordInput) passwordInput.value = "";
  }
}

document.getElementById("login-btn")?.addEventListener("click", async () => {
  const username = document.getElementById("login-username").value;
  const password = document.getElementById("login-password").value;

  try {
    await loginWithUsername(username, password);
    await refreshAuthState();
  } catch (error) {
    alert(error.message);
  }
});

document.getElementById("logout-btn")?.addEventListener("click", async () => {
  clearAdminGeneratedUi();

  const usernameInput = document.getElementById("login-username");
  const passwordInput = document.getElementById("login-password");

  if (usernameInput) usernameInput.value = "";
  if (passwordInput) passwordInput.value = "";

  await logout();
  await refreshAuthState();
});

supabase.auth.onAuthStateChange(event => {
  if (event === "SIGNED_OUT") ownerLock.lock();
  refreshAuthState();
});

// -------------------- Player Management --------------------

const STORAGE_KEY = "keam_players";

function loadSavedPlayers() {
  const data = localStorage.getItem(STORAGE_KEY);
  return data ? JSON.parse(data) : [];
}

function savePlayers(players) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(players));
}

function renderSavedPlayers() {
  const container = document.getElementById("saved-players-list");
  container.innerHTML = "";


  const players = loadSavedPlayers();

  players.forEach(p => {
    const row = document.createElement("div");
    row.className = "saved-player-row";
    const isUsed = participants.some(ap => ap.id === p.id);

    row.innerHTML = `
    <span>●</span>
    <span>${escapeHtml(p.name)}</span>
    <span>(${escapeHtml(p.value ?? 50)})</span>

    <span class="player-controls">
      <button data-id="${escapeHtml(p.id)}" type="button" class="add-to-team selector" ${isUsed ? "disabled" : ""}>
        Use
      </button>

      <button data-id="${escapeHtml(p.id)}" type="button" class="delete-player selector">
        Delete
      </button>
    </span>
    `;
    row.firstElementChild.style.color = p.color;

    container.appendChild(row);
  });
}

// Toggle saved players list

const toggleBtn = document.getElementById("toggle-saved-btn");
const savedList = document.getElementById("saved-players-list");

toggleBtn.addEventListener("click", () => {
  const expanded = savedList.classList.toggle("expanded");
  savedList.inert = !expanded;
  toggleBtn.setAttribute("aria-expanded", String(expanded));
  toggleBtn.textContent = expanded ? "Saved Players ▲" : "Saved Players ▼";
});

document.getElementById("savePlayerBtn").addEventListener("click", () => {

  const nameInput = document.getElementById("newPlayerName");
  const ratingInput = document.getElementById("newPlayerRating");
  const colorInput = document.getElementById("newPlayerColor");

  const players = loadSavedPlayers();

  if (!nameInput.value.trim()) return;

  const rating = ratingInput.value ? Number(ratingInput.value) : 50;

  const newPlayer = {
    id: Date.now(),
    name: nameInput.value,
    value: rating,
    color: colorInput.value
  };

  players.push(newPlayer);
  savePlayers(players);

  nameInput.value = "";
  ratingInput.value = "";
  colorInput.value = "#3b82f6";

  renderSavedPlayers();
});

let databasePlayers = [];
let playerActivity = null;
let roleAssessments = null;
let assessmentLoadRequest = 0;
let playerLoadState = "loading";
let playerLoadRequest = 0;
const playerPicker = setupPlayerPicker(document.getElementById("player-picker"), {
  addPlayer: addDatabasePlayerToNumberline,
  removePlayer: removeParticipant,
  clearRoster: clearNumberline,
  retry: loadDatabasePlayers
});

function normalizePlayerName(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function readNumberOrNull(input) {
  const value = input?.value;

  if (value === "" || value === null || value === undefined) {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number) ? number : null;
}

const PLAYER_COLORS = [
  "#ef4444",
  "#f97316",
  "#f59e0b",
  "#84cc16",
  "#22c55e",
  "#14b8a6",
  "#06b6d4",
  "#3b82f6",
  "#6366f1",
  "#8b5cf6",
  "#d946ef",
  "#ec4899",
  "#f43f5e"
];

function getPlayerColor(player) {
  const key = String(
    player.stable_key ??
    player.stableKey ??
    player.name ??
    player.display_name ??
    ""
  );

  let hash = 0;

  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }

  return PLAYER_COLORS[hash % PLAYER_COLORS.length];
}

function makeTempParticipantId() {
  return Date.now() + Math.floor(Math.random() * 100000);
}

function addDatabasePlayerToNumberline(dbPlayer) {
  if (participants.length >= ROSTER_LIMIT) {
    alert("You can only select 10 players.");
    return;
  }

  const name = dbPlayer.display_name;
  const normalizedName = normalizePlayerName(name);

  const alreadySelected = participants.some(player => {
    if (player.dbPlayerId != null) return String(player.dbPlayerId) === String(dbPlayer.id);
    return normalizePlayerName(player.name) === normalizedName;
  });

  if (alreadySelected) {
    alert(`${name} is already selected.`);
    return;
  }

  const rating = Number(dbPlayer.default_rating);

  participants.push({
    id: makeTempParticipantId(),
    dbPlayerId: dbPlayer.id,
    stableKey: dbPlayer.stable_key,
    name,
    value: Number.isFinite(rating) ? rating : 50,
    color: getPlayerColor(dbPlayer)
  });

  refreshSlider();
}

function updatePlayerPicker() {
  playerPicker.update(databasePlayers, participants, adminMode, playerActivity, playerLoadState);
  updateRolePreview();
  numberlineFeedback.refresh();
}

function updateRolePreview() {
  rolePreview.update(participants.map(rolePreviewPlayer), roleAssessments, adminMode);
}

function rolePreviewPlayer(player) {
  return {
    key: player.dbPlayerId ? `db:${player.dbPlayerId}` : `local:${player.id}`,
    dbId: player.dbPlayerId ?? null,
    name: (!player.nameEdited && getDatabasePlayerById(player.dbPlayerId)?.nickname) || player.name,
    baseline: player.value == null || player.value === "" ? NaN : Number(player.value)
  };
}

async function loadRoleAssessments() {
  const request = ++assessmentLoadRequest;
  const assessments = await fetchRoleAssessments().catch(() => null);
  if (!adminMode || request !== assessmentLoadRequest) return;
  roleAssessments = assessments;
  updateRolePreview();
}

async function loadDatabasePlayers() {
  if (!adminMode) return;

  const request = ++playerLoadRequest;
  playerLoadState = "loading";
  updatePlayerPicker();
  loadRoleAssessments();
  const [registry, activity] = await Promise.allSettled([fetchPlayers(), fetchPlayerActivity()]);
  if (!adminMode || request !== playerLoadRequest) return;

  if (registry.status === "fulfilled") {
    databasePlayers = registry.value;
    refreshSlider();
    renderManualGameForm();
  }
  playerActivity = activity.status === "fulfilled" ? activity.value : null;
  playerLoadState = registry.status === "rejected" ? "playersError" :
    activity.status === "rejected" ? "activityError" : "ready";
  updatePlayerPicker();
}

function clearAdminGeneratedUi() {
  ownerLock.lock();
  playerLoadRequest += 1;
  assessmentLoadRequest += 1;
  playerLoadState = "loading";
  playerActivity = null;
  roleAssessments = null;
  databasePlayers = [];
  playerPicker.reset();
  playersTab.reset();

  // Remove database-selected players from the numberline.
  for (let index = participants.length - 1; index >= 0; index -= 1) {
    if (participants[index].dbPlayerId) {
      participants.splice(index, 1);
    }
  }

  refreshSlider();
  renderSavedPlayers();

  // Clear generated team results too, because they may contain database players.
  const resultsEl = document.getElementById("results");
  if (resultsEl) {
    resultsEl.innerHTML = "";
    resultsEl.classList.add("hidden");
  }

  const manualGameForm = document.getElementById("manual-game-form");
  if (manualGameForm) {
    manualGameForm.innerHTML = "";
  }
}

document.getElementById("addPlayerBtn").addEventListener("click", () => {

  if (participants.length >= 10) {
    alert("You can only add 10 players.");
    return;
  }

  const nameInput = document.getElementById("newPlayerName");
  const ratingInput = document.getElementById("newPlayerRating");
  const colorInput = document.getElementById("newPlayerColor");

  if (!nameInput.value.trim()) return;

  const rating = ratingInput.value ? Number(ratingInput.value) : 50;

  const newPlayer = {
    id: Date.now(),
    name: nameInput.value,
    value: rating,
    color: colorInput.value || "#3b82f6"
  };

  // Add to participants (numberline)
  participants.push(newPlayer);
  refreshSlider();

  // Do NOT clear inputs
});

function refreshSlider() {

  line.innerHTML = "";
  list.innerHTML = "";

  participants.forEach(createParticipant);
  scheduleCompactLabels();
  updatePlayerPicker();
}

document.addEventListener("click", e => {

  // Delete saved player
  if (e.target.classList.contains("delete-player")) {

    const id = Number(e.target.dataset.id);

    let players = loadSavedPlayers();
    players = players.filter(p => p.id !== id);

    savePlayers(players);
    renderSavedPlayers();

    return;
  }

  if (!e.target.classList.contains("add-to-team")) return;

  if (participants.length >= 10) {
    alert("You can only select 10 players.");
    return;
  }

  const id = Number(e.target.dataset.id);
  const players = loadSavedPlayers();

  const player = players.find(p => p.id === id);
  if (!player) return;

  if (participants.some(p => p.id === id)) {
    alert("Player already selected.");
  return;
  }

  participants.push({
  ...player,
  value: player.value ?? 50
  });

  refreshSlider();
  renderSavedPlayers();
  });

// ----------------- Participant numberline -----------------

function enableDrag(dot, setRating) {
  dot.addEventListener("pointerdown", e => {
    dot.setPointerCapture(e.pointerId);
    numberlineFeedback.startDrag(dot);
    const rect = line.getBoundingClientRect();

    function move(e) {
      let x = e.clientX - rect.left;
      x = Math.max(0, Math.min(x, rect.width));

      dot.style.left = `${x}px`;

      setRating(Math.round((x / rect.width) * 100));
    }

    function up(e) {
      if (dot.hasPointerCapture(e.pointerId)) dot.releasePointerCapture(e.pointerId);
      numberlineFeedback.endDrag(e);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      updatePlayerPicker();
    }

    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
  });
}

function repositionAllDots() {
  document.querySelectorAll(".participant-dot").forEach(dot => {
    const id = Number(dot.dataset.id);
    const participant = participants.find(p => p.id === id);
    if (participant) {
      positionDot(dot, participant.value);
    }
  });
}

window.addEventListener("load", () => {
  const saved = loadSavedPlayers();

  if (saved.length === 0) {
    savePlayers([
      { id: Date.now()+1, name: "Lemon", color: "#f6f33b" },
      { id: Date.now()+2, name: "Lime", color: "#4aef44" }
    ]);
  }

  renderSavedPlayers();
});

let compactFrame = 0;
function scheduleCompactLabels() {
  if (compactFrame) return;
  compactFrame = requestAnimationFrame(() => {
    compactFrame = 0;
    const { theme, numberlineStyle } = document.documentElement.dataset;
    if (theme.startsWith("dec-2026-") && numberlineStyle === "compact") {
      renderCompactLabels(line, participants.map(player => player.value));
    }
  });
}

const lineResizeObserver = new ResizeObserver(() => {
  repositionAllDots();
  scheduleCompactLabels();
});
lineResizeObserver.observe(line);
for (const id of ["site-theme", "numberline-style", "workspace-layout"]) {
  document.getElementById(id).addEventListener("change", () => {
    scheduleCompactLabels();
    numberlineFeedback.refresh();
  });
}
document.getElementById("site-theme").addEventListener("change", event => {
  for (const dot of line.querySelectorAll(".participant-dot")) configureMarker(dot, event.target.value);
});

function configureMarker(dot, theme) {
  const enabled = theme.startsWith("dec-2026-");
  for (const [key, value] of [
    ["tabindex", "0"], ["role", "slider"], ["aria-valuemin", "0"], ["aria-valuemax", "100"],
    ["aria-valuenow", dot.dataset.rating], ["aria-label", `Lobby rating for ${dot.dataset.name}`]
  ]) {
    if (enabled) dot.setAttribute(key, value);
    else dot.removeAttribute(key);
  }
}

function positionDot(dot, value) {
  const rect = line.getBoundingClientRect();
  const x = (value / 100) * rect.width;
  dot.style.left = `${x}px`;
}

function createParticipant(p) {
  // Create the dot
  const dot = document.createElement("div");
  const identity = getDatabasePlayerById(p.dbPlayerId);
  const label = (!p.nameEdited && identity?.nickname) || p.name;
  dot.className = "participant-dot";
  dot.dataset.id = p.id;
  dot.dataset.name = label;
  dot.dataset.numberlineKey = p.dbPlayerId ? `player-${p.dbPlayerId}` : `participant-${p.id}`;
  dot.style.setProperty("--marker-colour", p.color || "#3b82f6");
  dot.style.backgroundColor = "var(--marker-colour)";
  line.appendChild(dot);

  // Create row container
  const row = document.createElement("div");
  row.className = "participant-row";
  row.dataset.numberlineKey = dot.dataset.numberlineKey;

  // Name input
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.value = label;
  nameInput.className = "participant-name";
  if (identity?.display_name && label !== identity.display_name) {
    nameInput.title = identity.display_name;
    nameInput.setAttribute("aria-label", `Player name, original username ${identity.display_name}`);
  }
  row.appendChild(nameInput);

  nameInput.addEventListener("input", (e) => {
    p.name = e.target.value;
    p.nameEdited = true;
    dot.dataset.name = p.name;
    updatePlayerPicker();
  });

  // Color picker
  const colorInput = document.createElement("input");
  colorInput.type = "color";
  colorInput.value = p.color || "#3b82f6";
  colorInput.className = "participant-color";
  row.appendChild(colorInput);

  colorInput.addEventListener("input", (e) => {
    p.color = e.target.value;
    dot.style.setProperty("--marker-colour", p.color);
    numberlineFeedback.refresh();
  });

  // Value display
  const valueSpan = document.createElement("span");
  valueSpan.id = `value-${p.id}`;
  valueSpan.textContent = p.value;
  row.appendChild(valueSpan);

  const ratingInput = document.createElement("input");
  ratingInput.className = "workspace-only workspace-rating";
  ratingInput.type = "number";
  ratingInput.min = "0";
  ratingInput.max = "100";
  ratingInput.step = "1";
  ratingInput.setAttribute("aria-label", `Lobby rating for ${label}`);
  row.appendChild(ratingInput);

  function reflectRating() {
    valueSpan.textContent = p.value;
    ratingInput.value = p.value;
    dot.dataset.rating = p.value;
    if (dot.hasAttribute("role")) dot.setAttribute("aria-valuenow", p.value);
  }

  function setRating(value) {
    p.value = value;
    reflectRating();
    scheduleCompactLabels();
    updateRolePreview();
    numberlineFeedback.refresh();
  }

  ratingInput.addEventListener("input", () => {
    if (ratingInput.value === "" || !ratingInput.validity.valid) return;
    setRating(ratingInput.valueAsNumber);
    positionDot(dot, p.value);
    updatePlayerPicker();
  });
  ratingInput.addEventListener("blur", reflectRating);
  ratingInput.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      reflectRating();
    }
  });
  nameInput.addEventListener("input", () => {
    const ratingLabel = `Lobby rating for ${nameInput.value}`;
    ratingInput.setAttribute("aria-label", ratingLabel);
    if (dot.hasAttribute("role")) dot.setAttribute("aria-label", ratingLabel);
  });

  dot.addEventListener("keydown", event => {
    if (!dot.hasAttribute("role")) return;
    const updates = {
      ArrowLeft: p.value - 1, ArrowDown: p.value - 1, ArrowRight: p.value + 1,
      ArrowUp: p.value + 1, Home: 0, End: 100
    };
    if (!Object.hasOwn(updates, event.key)) return;
    event.preventDefault();
    numberlineFeedback.keyboardFocus(dot);
    setRating(Math.min(100, Math.max(0, updates[event.key])));
    positionDot(dot, p.value);
    updatePlayerPicker();
  });
  reflectRating();
  configureMarker(dot, document.documentElement.dataset.theme);

  list.appendChild(row);

  // Remove button
  const removeBtn = document.createElement("button");
  removeBtn.textContent = "✕";
  removeBtn.className = "remove-player-btn";

  removeBtn.addEventListener("click", () => removeParticipant(p));
  row.appendChild(removeBtn);

  // Position dot and enable dragging
  positionDot(dot, p.value);
  enableDrag(dot, setRating);

  return dot;
}

// -------------------- Team Display --------------------

function displayTeams(players, solution, adjustedRatings = null) {
  const resultsEl = document.getElementById("results");

  resultsEl.innerHTML = "";
  resultsEl.classList.remove("hidden");

  const teamAName = document.getElementById("teamAName")?.value || "Team A";
  const teamBName = document.getElementById("teamBName")?.value || "Team B";

  const container = document.createElement("div");
  container.className = "teams-container";
  const teams = [["A", teamAName], ["B", teamBName]].map(([team, name]) => {
    const card = document.createElement("div");
    card.className = "team";
    card.innerHTML = `<h2>${escapeHtml(name)}</h2>`;
    const rows = ROLE_KEYS.map(role => {
      const entry = solution.find(item => item.team === team && item.role === role);
      const player = players[entry.playerIndex];
      const row = document.createElement("div");
      row.className = "role-row";
      row.innerHTML = `<span class="role-name">${role}</span><span class="skill"><span class="score-player">${generatedPlayerLabel(player)}</span><span class="score-value"><span class="score-paren"> (</span><span class="score-number"></span><span class="score-paren">)</span></span></span>`;
      const value = document.createTextNode("");
      row.querySelector(".score-number").append(value);
      card.append(row);
      return {
        value,
        base: Math.round(player.ratings?.[role] ?? 0),
        adjusted: adjustedRatings?.[entry.playerIndex]
      };
    });
    const totalRow = document.createElement("div");
    totalRow.className = "role-row total-row";
    totalRow.innerHTML = '<span class="role-name">Total</span><span class="skill"></span>';
    card.append(totalRow);
    container.append(card);
    return { rows, total: totalRow.querySelector(".skill") };
  });
  const adjustedFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

  function showRatings(adjusted) {
    const format = adjusted ? adjustedFormat.format : String;
    for (const { rows, total } of teams) {
      const values = rows.map(row => {
        const rating = adjusted ? row.adjusted : row.base;
        row.value.data = format(rating);
        return rating;
      });
      total.textContent = format(values.reduce((subtotal, rating) => subtotal + rating, 0));
    }
  }

  if (adjustedRatings) {
    const board = document.createElement("div");
    board.className = "generated-team-board";
    board.innerHTML = `
      <div class="role-rating-view" role="group" aria-label="Team board ratings">
        <button type="button" aria-pressed="false">Base</button>
        <button type="button" aria-pressed="true">Adjusted</button>
      </div>
    `;
    const [baseButton, adjustedButton] = board.querySelectorAll("button");
    for (const [button, adjusted] of [[baseButton, false], [adjustedButton, true]]) {
      button.addEventListener("click", () => {
        baseButton.setAttribute("aria-pressed", String(!adjusted));
        adjustedButton.setAttribute("aria-pressed", String(adjusted));
        showRatings(adjusted);
      });
    }
    showRatings(true);
    board.append(container);
    resultsEl.append(board);
  } else {
    showRatings(false);
    resultsEl.append(container);
  }

}

function generatedPlayerLabel(player) {
  const label = escapeHtml(player.nickname || player.name);
  return player.nickname && player.nickname !== player.originalName
    ? `${label} <small>(${escapeHtml(player.originalName)})</small>`
    : label;
}

function parseBanInputs(container, team, championIndex) {
  return [...container.querySelectorAll("[data-ban-input]")]
    .map((input, index) => ({
      rawValue: input.value.trim(),
      banOrder: index + 1
    }))
    .filter(({ rawValue }) => {
      const normalized = rawValue.toLowerCase();

      return (
        rawValue &&
        normalized !== "none" &&
        normalized !== "no ban" &&
        normalized !== "n/a" &&
        normalized !== "na"
      );
    })
    .map(({ rawValue, banOrder }) => {
      const canonical = canonicalizeChampionName(rawValue, championIndex);

      if (!canonical) {
        throw new Error(`Invalid Team ${team} ban: ${rawValue}`);
      }

      return {
        team,
        champion: canonical,
        banOrder
      };
    });
}

function championConflictKey(value) {
  return String(value ?? "").trim().toLowerCase();
}

function validateChampionDraftRules(players, bans) {
  const pickedChampions = new Map();
  const bannedChampions = new Map();

  // Check duplicate picks
  for (const player of players) {
    const key = championConflictKey(player.champion);

    if (!key) continue;

    if (pickedChampions.has(key)) {
      const firstPick = pickedChampions.get(key);

      throw new Error(
        `${player.champion} has been picked more than once. ` +
        `First picked by ${firstPick.playerName} (${firstPick.role}, Team ${firstPick.team}), ` +
        `then by ${player.name} (${player.role}, Team ${player.team}).`
      );
    }

    pickedChampions.set(key, {
      champion: player.champion,
      playerName: player.name,
      team: player.team,
      role: player.role
    });
  }

  // Check duplicate bans
  for (const ban of bans) {
    const key = championConflictKey(ban.champion);

    if (!key) continue;

    if (bannedChampions.has(key)) {
      const firstBan = bannedChampions.get(key);

      throw new Error(
        `${ban.champion} has been banned more than once. ` +
        `First banned by Team ${firstBan.team}, then by Team ${ban.team}.`
      );
    }

    bannedChampions.set(key, {
      champion: ban.champion,
      team: ban.team
    });
  }

  // Check picked + banned conflict
  for (const [key, banned] of bannedChampions.entries()) {
    const picked = pickedChampions.get(key);

    if (picked) {
      throw new Error(
        `${picked.champion} cannot be both banned and picked. ` +
        `Picked by ${picked.playerName} (${picked.role}, Team ${picked.team}) ` +
        `and banned by Team ${banned.team}.`
      );
    }
  }
}

// -------------------- Manual Add Game --------------------

function getDatabasePlayerById(playerId) {
  return databasePlayers.find(player => {
    return String(player.id) === String(playerId);
  });
}

function databasePlayerOptionsHtml() {
  return databasePlayers
    .map(player => {
      const rating = Number.isFinite(Number(player.default_rating))
        ? Number(player.default_rating)
        : 50;

      return `
        <option value="${escapeHtml(player.id)}">
          ${escapeHtml(player.display_name)} (${rating})
        </option>
      `;
    })
    .join("");
}

function createManualGamePlayerRow(team, role) {
  const row = document.createElement("div");

  row.className = "manual-game-row";
  row.dataset.team = team;
  row.dataset.role = role;

  row.innerHTML = `
    <strong>${role}</strong>

    <select data-field="player" required>
      <option value="">Select player</option>
      ${databasePlayerOptionsHtml()}
    </select>

    <input data-field="champion" data-champion-input type="text" placeholder="Champion" required>

    <input data-field="kills" type="number" min="0" placeholder="K">
    <input data-field="deaths" type="number" min="0" placeholder="D">
    <input data-field="assists" type="number" min="0" placeholder="A">
  `;

  return row;
}

function validateUniqueManualPlayers(players) {
  const seen = new Map();

  for (const player of players) {
    const key = player.dbPlayerId
      ? `db:${player.dbPlayerId}`
      : `name:${normalizePlayerName(player.name)}`;

    if (seen.has(key)) {
      const firstPlayer = seen.get(key);

      throw new Error(
        `${player.name} has been selected more than once. ` +
        `First selected as Team ${firstPlayer.team} ${firstPlayer.role}, ` +
        `then as Team ${player.team} ${player.role}.`
      );
    }

    seen.set(key, player);
  }
}

function updateManualPlayerSelectDisabledStates(container) {
  const selects = [...container.querySelectorAll("[data-field='player']")];
  const selectedValues = new Set(
    selects
      .map(select => select.value)
      .filter(Boolean)
  );

  for (const select of selects) {
    for (const option of select.options) {
      if (!option.value) continue;

      option.disabled =
        option.value !== select.value &&
        selectedValues.has(option.value);
    }
  }
}

async function handleManualGameSubmit(form) {
  if (!adminMode) {
    alert("Only the admin login can save completed games.");
    return;
  }

  const button = form.querySelector("[data-manual-submit]");
  if (button.disabled || !form.reportValidity()) return;
  const status = form.querySelector("[data-manual-status]");

  try {
    button.disabled = true;
    status.textContent = "Submitting game...";

    const title = form.querySelector("#manual-game-title").value.trim() || "Manual Game";
    const playedAt = form.querySelector("#manual-game-date").value;
    const winningTeam = form.querySelector("#manual-game-winner").value;
    const notes = form.querySelector("#manual-game-notes").value.trim() || null;

    if (!playedAt) {
      throw new Error("Choose a game date.");
    }

    const championIndex = await getChampionIndex();

    const submittedPlayers = [...form.querySelectorAll(".manual-game-row")].map(row => {
      const playerId = row.querySelector("[data-field='player']").value;
      const dbPlayer = getDatabasePlayerById(playerId);

      if (!dbPlayer) {
        throw new Error(`Missing player for Team ${row.dataset.team} ${row.dataset.role}.`);
      }

      const championInput = row.querySelector("[data-field='champion']");
      const canonicalChampion = canonicalizeChampionName(championInput.value, championIndex);

      if (!canonicalChampion) {
        championInput.focus();
        throw new Error(
          `Invalid champion for ${dbPlayer.display_name}: ${championInput.value || "(empty)"}`
        );
      }

      championInput.value = canonicalChampion;

      return {
        id: dbPlayer.id,
        dbPlayerId: dbPlayer.id,
        stableKey: dbPlayer.stable_key,
        defaultRating: Number(dbPlayer.default_rating ?? 50),
        name: dbPlayer.display_name,
        team: row.dataset.team,
        role: row.dataset.role,
        champion: canonicalChampion,
        kills: readNumberOrNull(row.querySelector("[data-field='kills']")),
        deaths: readNumberOrNull(row.querySelector("[data-field='deaths']")),
        assists: readNumberOrNull(row.querySelector("[data-field='assists']"))
      };
    });

    validateUniqueManualPlayers(submittedPlayers);

    const bans = [
      ...parseBanInputs(form.querySelector("#manual-team-a-bans"), "A", championIndex),
      ...parseBanInputs(form.querySelector("#manual-team-b-bans"), "B", championIndex)
    ];

    validateChampionDraftRules(submittedPlayers, bans);

    await saveCompletedGame({
      title,
      playedAt,
      winningTeam,
      notes,
      players: submittedPlayers,
      bans
    });

    status.textContent = "Game submitted.";
    button.textContent = "Submitted";

    await refreshStats();
  } catch (error) {
    console.error(error);
    status.textContent = `Submit failed: ${error.message}`;
    button.disabled = false;
  }
}

function renderManualGameForm() {
  const container = document.getElementById("manual-game-form");

  if (!container) return;

  if (!adminMode) {
    container.innerHTML = "";
    return;
  }

  if (!databasePlayers.length) {
    container.innerHTML = `<p class="muted">Database players have not loaded yet.</p>`;
    return;
  }

  const today = new Date().toISOString().slice(0, 10);

  container.innerHTML = `
    <form id="manual-submit-game-form" class="manual-game-card">
      <div class="manual-game-meta">
        <label>
          Game title
          <input id="manual-game-title" type="text" value="Manual Game ${today}">
        </label>

        <label>
          Game date
          <input id="manual-game-date" type="date" value="${today}" required>
        </label>

        <label>
          Winning team
          <select id="manual-game-winner">
            <option value="A">Team A</option>
            <option value="B">Team B</option>
          </select>
        </label>

        <label>
          Notes
          <textarea id="manual-game-notes" rows="3" placeholder="Optional notes"></textarea>
        </label>
      </div>

      <div class="manual-game-grid">
        <section class="manual-game-team">
          <h3>Team A</h3>
          <div class="manual-game-table-head">
            <span>Role</span>
            <span>Player</span>
            <span>Champion</span>
            <span>K</span>
            <span>D</span>
            <span>A</span>
          </div>

          <div id="manual-team-a-players"></div>

          <h4>Team A bans</h4>
          <div id="manual-team-a-bans" class="ban-inputs">
            <input data-ban-input data-champion-input type="text" placeholder="Ban 1">
            <input data-ban-input data-champion-input type="text" placeholder="Ban 2">
            <input data-ban-input data-champion-input type="text" placeholder="Ban 3">
            <input data-ban-input data-champion-input type="text" placeholder="Ban 4">
            <input data-ban-input data-champion-input type="text" placeholder="Ban 5">
          </div>
        </section>

        <section class="manual-game-team">
          <h3>Team B</h3>
          <div class="manual-game-table-head">
            <span>Role</span>
            <span>Player</span>
            <span>Champion</span>
            <span>K</span>
            <span>D</span>
            <span>A</span>
          </div>
          <div id="manual-team-b-players"></div>

          <h4>Team B bans</h4>
          <div id="manual-team-b-bans" class="ban-inputs">
            <input data-ban-input data-champion-input type="text" placeholder="Ban 1">
            <input data-ban-input data-champion-input type="text" placeholder="Ban 2">
            <input data-ban-input data-champion-input type="text" placeholder="Ban 3">
            <input data-ban-input data-champion-input type="text" placeholder="Ban 4">
            <input data-ban-input data-champion-input type="text" placeholder="Ban 5">
          </div>
        </section>
      </div>

      <div class="post-game-actions">
        <button data-manual-submit type="button" class="selector">
          Save Game
        </button>
        <span data-manual-status class="submit-status"></span>
      </div>
    </form>
  `;

  const teamAPlayers = container.querySelector("#manual-team-a-players");
  const teamBPlayers = container.querySelector("#manual-team-b-players");

  for (const role of ROLE_KEYS) {
    teamAPlayers.appendChild(createManualGamePlayerRow("A", role));
    teamBPlayers.appendChild(createManualGamePlayerRow("B", role));
  }

  container.querySelectorAll("[data-field='player']").forEach(select => {
    select.addEventListener("change", () => {
      updateManualPlayerSelectDisabledStates(container);
    });
  });

  updateManualPlayerSelectDisabledStates(container);

  getChampionIndex()
    .then(championIndex => {
      attachChampionAutocomplete(container, championIndex);
    })
    .catch(error => {
      console.warn("Champion autocomplete unavailable:", error.message);
    });

  const form = container.querySelector("#manual-submit-game-form");
  form.addEventListener("submit", event => event.preventDefault());
  form.addEventListener("keydown", event => {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
  });
  form.querySelector("[data-manual-submit]").addEventListener("click", () => handleManualGameSubmit(form));
}

// -------------------- Team Generation --------------------

function generatePlayersFromSliders() {
  return participants.map((p) => {
    const identity = getDatabasePlayerById(p.dbPlayerId);
    return {
      id: p.id,
      dbPlayerId: p.dbPlayerId ?? null,
      stableKey: p.stableKey ?? null,
      name: p.name,
      originalName: identity?.display_name,
      nickname: p.nameEdited ? null : identity?.nickname,
      color: p.color,
      value: p.value,
      ratings: ROLE_KEYS.reduce((acc, role) => {
        acc[role] = p.value;
        return acc;
      }, {})
    };
  });
}

// -------------------- Form Submit --------------------
const form = document.querySelector(".form-container");
form.addEventListener("submit", e => {
  e.preventDefault();

  if (participants.length !== 10) {
    alert("You must select exactly 10 players.");
    return;
  }
  
  const players = generatePlayersFromSliders();

  const mode = document.getElementById("topNSelect").value;
  if (mode === "role-aware") {
    if (!rolePreview.modelReady()) {
      alert("Saved role settings are loading or unavailable. Try again shortly, reload the page or choose another mode.");
      return;
    }
    const lineup = players.map(rolePreviewPlayer);
    const generated = generateRoleAwareTeams(players, draw => rolePreview.rateAssignments(lineup, draw));
    if (!generated) {
      alert("Role-aware needs ten valid numberline ratings and access to registered player assessments.");
      return;
    }
    displayTeams(players, generated.solution, generated.adjustedRatings);
    return;
  }
  displayTeams(players, generateOptimalTeams(players, { topN: parseInt(mode, 10) }));
});

// -------------------- Preset Management --------------------

// Toggle preset players list

const presetBtn = document.getElementById("toggle-presets-btn");
const presetList = document.getElementById("saved-presets-list");

presetBtn.addEventListener("click", () => {
  presetList.classList.toggle("expanded");
  if (presetList.classList.contains("expanded")) {
    presetBtn.textContent = "Saved Presets ▲";
  } else {
    presetBtn.textContent = "Saved Presets ▼";
  }
});

const PRESET_KEY = "keam_presets";

function loadSavedPresets() {
  const data = localStorage.getItem(PRESET_KEY);
  return data ? JSON.parse(data) : [];
}

function savePresets(presets) {
  localStorage.setItem(PRESET_KEY, JSON.stringify(presets));
}

function renderSavedPresets() {
  const container = document.getElementById("saved-presets-list");
  container.innerHTML = "";

  const presets = loadSavedPresets();

  presets.forEach((preset, index) => {
    const row = document.createElement("div");
    row.className = "saved-preset-row";

    row.innerHTML = `
      <span>${escapeHtml(preset.name)}</span>
      <span class="preset-controls">
        <button data-index="${index}" type="button" class="load-preset-btn selector">Load</button>
        ${preset.default ? "" : `<button data-index="${index}" type="button" class="delete-preset-btn selector">Delete</button>`}
      </span>
    `;

    container.appendChild(row);
  });
}

// Default Preset
function ensureDefaultPreset() {
  let presets = loadSavedPresets();
  const hasDefault = presets.some(p => p.default);

  if (!hasDefault) {
    // create 10 evenly spaced default players
    const defaultPlayers = Array.from({ length: 10 }, (_, i) => ({
      id: Date.now() + i,
      name: `Player ${i + 1}`,
      value: Math.round((i + 1) * 100 / 11), // evenly spaced from ~9 to ~91
      color: ["#3b82f6","#ef4444","#facc15","#10b981","#8b5cf6","#f97316","#ec4899","#22d3ee","#a3e635","#f43f5e"][i]
    }));

    const defaultPreset = {
      name: "Default Preset",
      default: true,
      players: defaultPlayers
    };

    presets.unshift(defaultPreset);
    savePresets(presets);
  }

  renderSavedPresets();
}

function removeParticipant(participant) {
  const index = participants.indexOf(participant);
  if (index === -1) return;

  participants.splice(index, 1);
  refreshSlider();
  renderSavedPlayers();
}

function clearNumberline() {
  if (!participants.length || !confirm("Are you sure you want to clear the numberline?")) return;

  participants.length = 0;
  refreshSlider();
  renderSavedPlayers();
}

// Save Current Numberline as Preset
document.getElementById("savePresetBtn").addEventListener("click", () => {

  if (participants.length !== 10) {
    alert("You must have exactly 10 players on the numberline to save a preset.");
    return;
  }

  const presetName = prompt("Enter a name for this preset:");
  if (!presetName) return;

  const presetPlayers = participants.map(p => ({
    id: p.id,
    dbPlayerId: p.dbPlayerId ?? null,
    stableKey: p.stableKey ?? null,
    name: p.name,
    value: p.value,
    color: p.color
  }));

  const presets = loadSavedPresets();
  presets.push({ name: presetName, default: false, players: presetPlayers });
  savePresets(presets);

  renderSavedPresets();
});

// Handle Preset Load/Delete
document.addEventListener("click", (e) => {

  // Load preset
  if (e.target.classList.contains("load-preset-btn")) {
    const index = Number(e.target.dataset.index);
    const presets = loadSavedPresets();
    const preset = presets[index];

    if (!preset) return;

    participants.length = 0;
    preset.players.forEach(p => participants.push({ ...p }));
    refreshSlider();
    renderSavedPlayers();
    return;
  }

  // Delete preset
  if (e.target.classList.contains("delete-preset-btn")) {
    const index = Number(e.target.dataset.index);
    let presets = loadSavedPresets();
    presets = presets.filter((_, i) => i !== index);
    savePresets(presets);
    renderSavedPresets();
    return;
  }

});

// -------------------- Initialize --------------------
window.addEventListener("load", () => {
  ensureDefaultPreset();
});

document.querySelector("[data-tab='manual-game']")?.addEventListener("click", () => {
  renderManualGameForm();
});

setupStatsTab({
  canUseAdminFeatures: () => adminMode
});

const ownerLock = setupOwnerLock(document.querySelector(".owner-dialog"), message => {
  playersTab.ownerChanged(message);
  rolePreview.ownerChanged(message);
});
const rolePreview = setupRoleRatingPreview(document.getElementById("role-rating-preview"), ownerLock);
const playersTab = setupPlayersTab({
  isAdmin: () => adminMode,
  owner: ownerLock,
  onPlayerRegistered: loadDatabasePlayers,
  onNicknameSaved(id, nickname) {
    const player = getDatabasePlayerById(id);
    if (player) player.nickname = nickname;
    refreshSlider();
    refreshStats();
  },
  onSaved(profile) {
    playerLoadRequest += 1;
    if (playerLoadState === "loading") {
      loadDatabasePlayers();
      return;
    }
    playerActivity?.set(profile.id, profile.active);
    if (roleAssessments) {
      assessmentLoadRequest += 1;
      roleAssessments.set(profile.id, new Map(profile.roles.map(({ role, proficiency }) => [role, proficiency])));
    } else {
      loadRoleAssessments();
    }
    const player = databasePlayers.find(row => row.id === profile.id);
    if (player) player.default_rating = profile.rating;
    updatePlayerPicker();
  }
});

setupGameImport({
  canUseAdminFeatures: () => adminMode
});

refreshAuthState();

// -------------------- Share Results --------------------
// Todo: implement share results functionality

// -------------------- Import/Export --------------------
// Todo: implement import/export of player data


