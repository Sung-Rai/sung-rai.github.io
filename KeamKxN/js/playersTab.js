import { ROLE_KEYS } from "./teamAlgorithm.js";
import { searchText } from "./playerPicker.js";
import { fetchPlayerDirectory, fetchPlayerProfile, savePlayerProfile } from "./playerProfilesApi.js";
import { setupOwnerLock } from "./ownerLock.js";

const roleNames = { Top: "Top", Jun: "Jungle", Mid: "Mid", Adc: "ADC", Sup: "Support" };
const proficiencyOptions = [
  ["", "Unassessed"],
  ["strongest", "Strongest or equivalent"],
  ["slightly_weaker", "Slightly weaker"],
  ["noticeably_weaker", "Noticeably weaker"],
  ["much_weaker", "Much weaker"],
  ["cannot_fill", "Cannot comfortably fill"]
];
function assessmentSelect(role) {
  const select = document.createElement("select");
  select.name = `${role}-proficiency`;
  select.setAttribute("aria-label", `${roleNames[role]} proficiency`);
  for (const [value, text] of proficiencyOptions) select.add(new Option(text, value));
  return select;
}

export function setupPlayersTab({ isAdmin, onSaved, onNicknameSaved }) {
  const tab = document.getElementById("players-tab");
  const directory = tab.querySelector("[data-directory-rows]");
  const directoryStatus = tab.querySelector("[data-directory-status]");
  const directoryRetry = tab.querySelector("[data-directory-retry]");
  const search = tab.querySelector("[data-directory-search]");
  const filters = [...tab.querySelectorAll("[data-directory-filter]")];
  const sortButtons = [...tab.querySelectorAll("[data-directory-sort]")];
  const nameHeading = tab.querySelector("[data-profile-name]");
  const profileStatus = tab.querySelector("[data-profile-status]");
  const profileReload = tab.querySelector("[data-reload-profile]");
  const form = tab.querySelector("[data-player-profile]");
  const assessmentRows = tab.querySelector("[data-player-assessments]");
  const submit = form.querySelector("[type='submit']");
  const nicknamePanel = tab.querySelector("[data-nickname-panel]");
  const nicknameLabel = tab.querySelector("[data-nickname-label]");
  const nicknameStatus = tab.querySelector("[data-nickname-status]");
  const nicknameForm = tab.querySelector("[data-nickname-form]");
  const ownerToggle = tab.querySelector("[data-owner-toggle]");
  const names = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

  let records = [];
  let filter = "active";
  let sortKey = "display_name";
  let descending = false;
  let selectedId = null;
  let profile = null;
  let directoryRequest = 0;
  let profileRequest = 0;
  let saving = false;
  let needsReload = false;
  let savingNickname = false;

  const owner = setupOwnerLock(tab.querySelector(".owner-dialog"), message => {
    nicknameStatus.textContent = message;
    renderNickname();
  });

  function renderNickname() {
    const editing = owner.unlocked();
    nicknamePanel.hidden = !profile;
    ownerToggle.textContent = editing ? "Lock Owner" : "Unlock Owner";
    nicknameForm.hidden = !editing || !profile;
    nicknameForm.elements.nickname.value = editing ? profile?.nickname ?? "" : "";
    nicknameLabel.hidden = editing;
    nicknameLabel.textContent = profile?.nickname ? `Nickname: ${profile.nickname}` : "No nickname";
  }

  ownerToggle.addEventListener("click", () => {
    if (owner.unlocked()) owner.lock("Owner mode locked.");
    else if (isAdmin()) owner.open();
  });
  nicknameForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!profile || !isAdmin() || savingNickname) return;
    const id = profile.id;
    const value = nicknameForm.elements.nickname.value.trim();
    if ([...value].length > 32 || /\p{Cc}/u.test(value)) {
      nicknameStatus.textContent = "Use up to 32 characters without control characters.";
      return;
    }
    savingNickname = true;
    try {
      const nickname = await owner.save(id, value || null);
      if (!isAdmin()) return;
      const row = records.find(item => item.player_id === id);
      if (row) row.nickname = nickname;
      if (profile?.id === id) {
        profile.nickname = nickname;
        renderNickname();
        nicknameStatus.textContent = "Nickname saved.";
      }
      renderDirectory();
      onNicknameSaved(id, nickname);
    } catch {
      if (profile?.id === id && owner.unlocked()) nicknameStatus.textContent = "Could not save nickname. Try again.";
    } finally {
      savingNickname = false;
    }
  });

  for (const role of ROLE_KEYS) {
    const row = document.createElement("div");
    row.className = "player-assessment-row";
    const name = document.createElement("span");
    name.textContent = roleNames[role];
    row.append(name, assessmentSelect(role));
    assessmentRows.append(row);
  }

  function renderDirectory() {
    const query = searchText(search.value.trim());
    const visible = records.filter(row =>
      (filter === "all" || row.is_active === (filter === "active")) &&
      (searchText(row.display_name).includes(query) || searchText(row.nickname).includes(query))
    ).sort((a, b) => {
      const lhs = sortKey === "display_name" ? a.nickname ?? a.display_name : a[sortKey];
      const rhs = sortKey === "display_name" ? b.nickname ?? b.display_name : b[sortKey];
      if (lhs == null && rhs != null) return 1;
      if (rhs == null && lhs != null) return -1;
      const difference = typeof lhs === "number" ? lhs - rhs : names.compare(lhs ?? "", rhs ?? "");
      return (descending ? -difference : difference) || names.compare(a.display_name, b.display_name);
    });

    const focused = directory.contains(document.activeElement) ? document.activeElement.dataset.profileId : null;
    const rows = document.createDocumentFragment();
    for (const player of visible) {
      const row = document.createElement("tr");
      const chosen = selectedId === player.player_id;
      row.classList.toggle("current-player", chosen);
      const cell = document.createElement("th");
      cell.scope = "row";
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.profileId = player.player_id;
      button.textContent = player.nickname ?? player.display_name;
      if (player.nickname && player.nickname !== player.display_name) {
        const original = document.createElement("small");
        original.className = "player-original-name";
        original.textContent = player.display_name;
        button.append(original);
      }
      if (chosen) button.setAttribute("aria-current", "true");
      cell.append(button);
      row.append(cell);
      for (const value of [
        player.default_rating, player.games_played, player.last_played ?? "—",
        player.is_active ? "Active" : "Inactive", `${player.assessed_roles}/5`
      ]) row.insertCell().textContent = value;
      rows.append(row);
    }
    if (!visible.length && !directoryStatus.textContent) {
      const row = document.createElement("tr");
      const cell = row.insertCell();
      cell.colSpan = 6;
      cell.textContent = "No matching players.";
      rows.append(row);
    }
    directory.replaceChildren(rows);
    if (focused) {
      const next = [...directory.querySelectorAll("button")].find(button => button.dataset.profileId === focused);
      (next ?? search).focus({ preventScroll: true });
    }

    for (const button of sortButtons) {
      const th = button.closest("th");
      if (button.dataset.directorySort === sortKey) {
        th.setAttribute("aria-sort", descending ? "descending" : "ascending");
      } else th.removeAttribute("aria-sort");
    }
  }

  async function loadDirectory() {
    if (!isAdmin()) return;
    const request = ++directoryRequest;
    directoryStatus.textContent = "Loading players…";
    directoryRetry.hidden = true;
    try {
      const result = await fetchPlayerDirectory();
      if (request !== directoryRequest || !isAdmin()) return;
      records = result;
      directoryStatus.textContent = "";
      renderDirectory();
    } catch (error) {
      if (request !== directoryRequest || !isAdmin()) return;
      directoryStatus.textContent = "Could not load the player directory.";
      directoryRetry.hidden = false;
    }
  }

  function readForm() {
    return {
      rating: form.elements.rating.valueAsNumber,
      active: form.elements.activity.value === "active",
      roles: ROLE_KEYS.map(role => ({
        role,
        proficiency: form.elements[`${role}-proficiency`].value || null
      }))
    };
  }

  function hasChanges() {
    if (!profile) return false;
    const draft = readForm();
    return draft.rating !== profile.rating || draft.active !== profile.active ||
      draft.roles.some((row, i) => row.proficiency !== profile.roles[i].proficiency);
  }

  function showProfile(next) {
    profile = next;
    nameHeading.textContent = next.name;
    renderNickname();
    form.elements.rating.value = next.rating;
    form.elements.activity.value = next.active ? "active" : "inactive";
    for (const { role, proficiency } of next.roles) {
      form.elements[`${role}-proficiency`].value = proficiency ?? "";
    }
    form.hidden = false;
    submit.disabled = true;
  }

  async function openProfile(id) {
    if (!isAdmin() || saving || (hasChanges() && !confirm("Discard unsaved profile changes?"))) return;
    const request = ++profileRequest;
    selectedId = id;
    profile = null;
    nicknameStatus.textContent = "";
    renderNickname();
    needsReload = false;
    nameHeading.textContent = records.find(row => row.player_id === id)?.display_name ?? "Player profile";
    profileStatus.textContent = "Loading profile…";
    profileReload.hidden = true;
    form.hidden = true;
    renderDirectory();
    if (window.matchMedia("(max-width: 840px)").matches) {
      nameHeading.scrollIntoView({ block: "nearest" });
    }

    try {
      const next = await fetchPlayerProfile(id);
      if (request !== profileRequest || !isAdmin()) return;
      showProfile(next);
      profileStatus.textContent = "";
    } catch (error) {
      if (request !== profileRequest || !isAdmin()) return;
      profileStatus.textContent = "Could not load this profile.";
      profileReload.hidden = false;
    }
  }

  directory.addEventListener("click", event => {
    const button = event.target.closest("[data-profile-id]");
    if (button && (button.dataset.profileId !== selectedId || !profile)) openProfile(button.dataset.profileId);
  });
  for (const button of filters) {
    button.addEventListener("click", () => {
      filter = button.dataset.directoryFilter;
      for (const item of filters) item.setAttribute("aria-pressed", String(item === button));
      renderDirectory();
    });
  }
  for (const button of sortButtons) {
    button.addEventListener("click", () => {
      const next = button.dataset.directorySort;
      descending = next === sortKey ? !descending : next !== "display_name";
      sortKey = next;
      renderDirectory();
    });
  }
  search.addEventListener("input", renderDirectory);
  directoryRetry.addEventListener("click", loadDirectory);
  profileReload.addEventListener("click", () => openProfile(selectedId));
  document.querySelector("[data-tab='players']").addEventListener("click", loadDirectory);

  form.addEventListener("input", () => {
    submit.disabled = saving || needsReload || !hasChanges();
    if (!needsReload && !saving) profileStatus.textContent = "";
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!isAdmin() || !profile || submit.disabled || !form.reportValidity()) return;
    const request = profileRequest;
    const draft = readForm();
    saving = true;
    for (const control of form.elements) control.disabled = true;
    profileStatus.textContent = "Saving profile…";
    try {
      const saved = await savePlayerProfile(profile, draft);
      if (request !== profileRequest || !isAdmin()) return;
      showProfile(saved);
      profileStatus.textContent = "Profile saved.";
      const row = records.find(player => player.player_id === saved.id);
      if (row) {
        row.default_rating = saved.rating;
        row.is_active = saved.active;
        row.assessed_roles = saved.roles.filter(role => role.proficiency != null).length;
      }
      renderDirectory();
      onSaved(saved);
    } catch (error) {
      if (request !== profileRequest || !isAdmin()) return;
      needsReload = error.code === "40001";
      profileReload.hidden = !needsReload;
      profileStatus.textContent = needsReload ? error.message :
        "Could not save the profile. Your edits are still here.";
    } finally {
      if (request === profileRequest) {
        saving = false;
        for (const control of form.elements) control.disabled = false;
        submit.disabled = needsReload || !hasChanges();
      }
    }
  });

  return {
    lockOwner: owner.lock,
    reset() {
      directoryRequest += 1;
      profileRequest += 1;
      records = [];
      selectedId = null;
      profile = null;
      owner.lock();
      saving = false;
      needsReload = false;
      for (const control of form.elements) control.disabled = false;
      directory.replaceChildren();
      directoryStatus.textContent = "";
      directoryRetry.hidden = true;
      profileReload.hidden = true;
      form.hidden = true;
      nameHeading.textContent = "Player profile";
      profileStatus.textContent = "Select a player.";
    }
  };
}
