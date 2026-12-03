import { applyRoleImportance, calculateRoleRating, evaluateLobby, PROFICIENCY_LEVELS } from "./roleRatings.js";
import { ROLE_KEYS } from "./teamAlgorithm.js";
import { supabase } from "./supabaseClient.js";

const roles = ["Top", "Jungle", "Mid", "ADC", "Support"];
const levels = new Map(PROFICIENCY_LEVELS.map(level => [level.key, level]));
const display = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const changeDisplay = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, signDisplay: "exceptZero" });
const fmt = value => display.format(value);
const defaultModel = () => ({
  revision: 0, fraction: 0.5, penalties: PROFICIENCY_LEVELS.map(level => level.penalty),
  weights: ROLE_KEYS.map(() => 1), overrides: []
});

export function setupRoleRatingPreview(root, owner) {
  const summary = root.querySelector("[data-lobby-summary]");
  const output = root.querySelector("[data-role-output]");
  const rows = root.querySelector("[data-role-rows]");
  const matrix = rows.closest("table");
  const views = root.querySelectorAll("button[data-role-view]");
  const ownerButton = root.querySelector("[data-preview-owner]");
  const ownerStatus = root.querySelector("[data-preview-owner-status]");
  const ownerIndicator = root.querySelector("[data-role-owner-indicator]");
  const ownerHint = root.querySelector("[data-role-owner-hint]");
  const diagnostics = root.querySelector("[data-role-diagnostics]");
  const modelStatus = root.querySelector("[data-model-status]");
  const reloadButton = root.querySelector("[data-reload-parameters]");
  const saveButton = root.querySelector("[data-save-parameters]");
  const resetButton = root.querySelector("[data-reset-parameters]");
  const matrixPanel = root.querySelector(".role-rating-matrix");
  const inspector = root.querySelector(".role-rating-inspector");
  const settings = root.querySelector("[data-role-parameters]");
  const defaults = root.querySelector("[data-default-penalties]");
  const fractionInput = settings.querySelector("[name='fraction']");
  const inspectPlayer = root.querySelector("[data-inspect-player]");
  const inspectRole = root.querySelector("[data-inspect-role]");
  const calculation = root.querySelector("[data-calculation]");
  const overrideLabel = root.querySelector("[data-role-override]");
  const overrideInput = overrideLabel.querySelector("input");

  let lineup = [];
  let assessments = null;
  let admin = false;
  let lobby = null;
  let fraction = 0.5;
  let saved = defaultModel();
  let loadState = "ready";
  let saving = false;
  let dirty = false;
  let requestId = 0;
  let authGeneration = 0;
  let notice = "";
  const penalties = new Map();
  const overrides = new Map();
  const inputs = new Map();
  let weights = defaultModel().weights;
  const weightFields = root.querySelector("[data-role-weights]");
  const weightInputs = roles.map((role, index) => {
    const label = document.createElement("label");
    label.textContent = role;
    const input = document.createElement("input");
    Object.assign(input, { type: "number", min: "0.5", max: "2", step: "0.05", required: true });
    label.append(input);
    weightFields.append(label);
    input.addEventListener("input", () => {
      if (!canEdit() || !input.validity.valid) return;
      weights[index] = input.valueAsNumber;
      dirty = true;
      notice = "";
      render();
    });
    return input;
  });
  const canView = () => admin && owner.unlocked();
  const canEdit = () => canView() && loadState === "ready" && !saving;

  for (const level of PROFICIENCY_LEVELS) {
    const label = document.createElement("label");
    label.textContent = level.label;
    const input = document.createElement("input");
    Object.assign(input, { type: "number", min: "0", max: "1", step: "any", required: true });
    label.append(input);
    defaults.append(label);
    inputs.set(level.key, input);
    input.addEventListener("input", () => {
      if (!canEdit() || !input.validity.valid) return;
      penalties.set(level.key, input.valueAsNumber);
      dirty = true;
      notice = "";
      render();
    });
  }
  for (const button of views) {
    button.addEventListener("click", () => {
      matrix.dataset.roleView = button.dataset.roleView;
      for (const view of views) view.setAttribute("aria-pressed", String(view === button));
    });
  }
  for (const [index, role] of ROLE_KEYS.entries()) inspectRole.add(new Option(roles[index], role));

  function applyModel(model) {
    fraction = model.fraction;
    weights = [...model.weights];
    weightInputs.forEach((input, index) => { input.value = weights[index]; });
    fractionInput.value = fraction;
    for (const [index, level] of PROFICIENCY_LEVELS.entries()) {
      penalties.set(level.key, model.penalties[index]);
      inputs.get(level.key).value = model.penalties[index];
    }
    overrides.clear();
    for (const row of model.overrides) {
      if (!overrides.has(row.player_id)) overrides.set(row.player_id, new Map());
      overrides.get(row.player_id).set(row.role, row.penalty);
    }
    dirty = false;
  }

  async function loadSaved() {
    const request = ++requestId;
    loadState = "loading";
    notice = "";
    render();
    try {
      const { data, error } = await supabase.rpc("get_role_rating_settings");
      if (error) throw error;
      if (!admin || request !== requestId) return;
      saved = data ?? defaultModel();
      applyModel(saved);
      loadState = "ready";
    } catch {
      if (request !== requestId) return;
      loadState = "error";
    }
    render();
  }

  async function saveModel() {
    if (!canEdit() || !dirty) return;
    const invalid = [fractionInput, ...inputs.values(), ...weightInputs, overrideInput]
      .find(input => !input.closest("[hidden]") && !input.validity.valid);
    if (invalid) {
      if (invalid === overrideInput) inspector.open = true;
      invalid.reportValidity();
      return;
    }
    const generation = authGeneration;
    const model = {
      fraction, penalties: Array.from(penalties.values()), weights: [...weights],
      overrides: Array.from(overrides, ([player_id, changes]) =>
        Array.from(changes, ([role, penalty]) => ({ player_id, role, penalty }))).flat()
    };
    saving = true;
    notice = "Saving role settings…";
    render();
    try {
      const revision = await owner.saveRoleRatingSettings(saved.revision, model);
      if (generation !== authGeneration) return;
      saved = { ...model, revision };
      applyModel(saved);
      notice = "Role settings saved.";
    } catch (error) {
      if (generation !== authGeneration) return;
      if (error.code === "40001") loadState = "conflict";
      else notice = "Could not save role settings. Reload to confirm the saved version before retrying.";
    } finally {
      if (generation === authGeneration) {
        saving = false;
        render();
      }
    }
  }

  function roleResult(player, role, evaluatedLobby) {
    if (player.dbId && assessments === null) return null;
    const key = assessments?.get(player.dbId)?.get(role) ?? "";
    const level = levels.get(key) ?? levels.get("");
    const override = overrides.get(player.dbId)?.get(role);
    const penalty = override ?? penalties.get(level.key);
    const result = calculateRoleRating(player.baseline, evaluatedLobby, penalty);
    const importance = weights[ROLE_KEYS.indexOf(role)];
    return {
      ...result, level, penalty, override, importance,
      effective: applyRoleImportance(result.rating, evaluatedLobby.average, importance)
    };
  }

  function renderInspector(syncOverride = true) {
    if (!canView()) return;
    const player = lineup.find(item => item.key === inspectPlayer.value);
    if (!lobby || !player) return;
    const result = roleResult(player, inspectRole.value, lobby);
    overrideLabel.hidden = !player.dbId || result === null;
    overrideInput.disabled = !canEdit();
    if (syncOverride) overrideInput.value = result?.override ?? "";
    if (!result) {
      calculation.textContent = "Registered player assessments could not be loaded.";
      return;
    }
    const { distance, thresholdDistance, weight, basis, penalty, rating, region,
      level, override, importance, effective } = result;
    const method = region === "average" ? "D = M at the lobby average."
      : region === "outside" ? `D = d at or beyond the threshold (T = ${fmt(thresholdDistance)}).`
        : `T = ${fmt(thresholdDistance)}, w = d ÷ T = ${fmt(weight)}. D = (1 − w) × M + w × T.`;
    calculation.textContent = `${level.label}. Baseline B = ${fmt(player.baseline)}, M = ${fmt(lobby.average)}, d = ${fmt(distance)}, p = ${penalty}${override === undefined ? "" : " (override)"}. ${method} D = ${fmt(basis)}. Proficiency deduction = ${fmt(penalty * basis)}. R = B − p × D = ${fmt(rating)}. Role importance = ${fmt(importance)}. Importance adjustment = ${changeDisplay.format(effective - rating)}. Effective rating E = ${fmt(effective)}.`;
  }

  function render(syncOverride = true) {
    const unlocked = canView();
    const restoreFocus = !unlocked && diagnostics.contains(document.activeElement);
    ownerButton.hidden = !admin;
    ownerButton.textContent = unlocked ? "Lock Owner" : "Unlock Owner";
    ownerIndicator.textContent = unlocked ? "Owner unlocked" : "Owner locked";
    ownerHint.textContent = admin ? "Unlock Owner mode to view and edit role ratings." : "Sign in to access Owner Lock.";
    ownerHint.hidden = unlocked;
    diagnostics.hidden = !unlocked;
    if (!unlocked) {
      lobby = null;
      output.hidden = true;
      matrixPanel.open = false;
      inspector.open = false;
      rows.replaceChildren();
      inspectPlayer.replaceChildren();
      calculation.textContent = "";
      if (restoreFocus) (admin ? ownerButton : root.querySelector("summary")).focus();
      return;
    }

    settings.hidden = loadState !== "ready";
    settings.disabled = saving;
    reloadButton.disabled = saving || loadState === "loading";
    saveButton.disabled = !canEdit() || !dirty;
    resetButton.disabled = !canEdit();
    const messages = {
      loading: "Loading saved role settings…",
      error: "Could not load saved role settings. Reload to use Role-aware.",
      conflict: "Another session saved role settings. Reload to use the latest version."
    };
    modelStatus.textContent = messages[loadState] ?? (notice || (dirty ? "Unsaved changes." : ""));
    modelStatus.hidden = !modelStatus.textContent;
    if (!root.open) return;
    lobby = null;
    if (loadState !== "ready") {
      output.hidden = true;
      summary.textContent = "";
      return;
    }
    if (lineup.length !== 10) {
      output.hidden = true;
      summary.textContent = `Select 10 players to preview role ratings (${lineup.length} selected).`;
      return;
    }
    try {
      lobby = evaluateLobby(lineup.map(player => player.baseline), fraction);
    } catch (error) {
      output.hidden = true;
      summary.textContent = error.message;
      return;
    }
    output.hidden = false;
    summary.textContent = `Lobby average ${fmt(lobby.average)} · Lower threshold ${fmt(lobby.lower)} · Upper threshold ${fmt(lobby.upper)}`;
    const selected = inspectPlayer.value;
    inspectPlayer.replaceChildren(...lineup.map(player => new Option(player.name, player.key)));
    if (lineup.some(player => player.key === selected)) inspectPlayer.value = selected;
    const next = document.createDocumentFragment();
    for (const player of lineup) {
      const row = document.createElement("tr");
      const heading = document.createElement("th");
      heading.scope = "row";
      heading.textContent = player.name;
      row.append(heading);
      row.insertCell().textContent = fmt(player.baseline);
      for (const role of ROLE_KEYS) {
        const cell = row.insertCell();
        const result = roleResult(player, role, lobby);
        if (result) {
          const rating = document.createElement("span");
          rating.className = "role-matrix-rating";
          rating.textContent = fmt(result.effective);
          const points = result.effective - player.baseline;
          const change = document.createElement("span");
          change.className = "role-matrix-change";
          change.textContent = changeDisplay.format(points);
          if (change.textContent !== fmt(0)) change.dataset.direction = points > 0 ? "up" : "down";
          cell.append(rating, change);
        } else {
          cell.textContent = "—";
        }
        const assessment = document.createElement("small");
        assessment.textContent = result ? result.level.short + (result.override === undefined ? "" : " · Override") : "Unavailable";
        if (result) assessment.title = result.level.label;
        assessment.toggleAttribute("data-unassessed", result?.level.key === "");
        cell.append(assessment);
      }
      next.append(row);
    }
    rows.replaceChildren(next);
    renderInspector(syncOverride);
  }

  ownerButton.addEventListener("click", () => {
    if (owner.unlocked()) owner.lock("Owner mode locked.");
    else if (admin) owner.open();
  });
  fractionInput.addEventListener("input", () => {
    if (!canEdit() || !fractionInput.validity.valid) return;
    fraction = fractionInput.valueAsNumber;
    dirty = true;
    notice = "";
    render();
  });
  overrideInput.addEventListener("input", () => {
    const playerId = lineup.find(player => player.key === inspectPlayer.value)?.dbId;
    const role = inspectRole.value;
    if (!canEdit() || !lobby || !playerId || !overrideInput.validity.valid) return;
    if (overrideInput.value === "") overrides.get(playerId)?.delete(role);
    else {
      if (!overrides.has(playerId)) overrides.set(playerId, new Map());
      overrides.get(playerId).set(role, overrideInput.valueAsNumber);
    }
    dirty = true;
    notice = "";
    render(false);
  });
  resetButton.addEventListener("click", () => {
    if (!canEdit()) return;
    applyModel(defaultModel());
    dirty = true;
    notice = "Defaults restored in the preview. Save settings to apply them for everyone.";
    render();
  });
  saveButton.addEventListener("click", saveModel);
  reloadButton.addEventListener("click", () => {
    if (canView() && !saving && (!dirty || confirm("Discard unsaved role settings?"))) loadSaved();
  });
  inspectPlayer.addEventListener("change", () => renderInspector());
  inspectRole.addEventListener("change", () => renderInspector());
  root.addEventListener("toggle", () => render());
  applyModel(saved);

  return {
    modelReady: () => loadState === "ready",
    rateAssignments(players, assignments) {
      let generatedLobby;
      try {
        generatedLobby = evaluateLobby(players.map(player => player.baseline), fraction);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return assignments.map(() => null);
      }
      return assignments.map(({ playerIndex, role }) =>
        roleResult(players[playerIndex], role, generatedLobby)?.effective ?? null);
    },
    update(next, roleAssessments, isAdmin) {
      lineup = next;
      assessments = roleAssessments;
      if (admin !== isAdmin) {
        admin = isAdmin;
        authGeneration++;
        requestId++;
        saving = false;
        if (admin) loadSaved();
        else {
          saved = defaultModel();
          applyModel(saved);
          loadState = "ready";
          notice = "";
        }
      }
      render();
    },
    ownerChanged(message) {
      if (!owner.unlocked()) {
        applyModel(saved);
        if (!saving) notice = "";
      }
      ownerStatus.textContent = admin ? message : "";
      render();
    }
  };
}
