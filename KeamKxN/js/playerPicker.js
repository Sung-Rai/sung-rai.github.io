export const ROSTER_LIMIT = 10;

export function searchText(value) {
  return String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

function savedRating(player) {
  if (player?.default_rating == null) return null;
  const rating = Number(player.default_rating);
  return Number.isFinite(rating) ? rating : null;
}

export function setupPlayerPicker(root, { addPlayer, removePlayer, clearRoster, retry }) {
  const count = root.querySelector("[data-roster-count]");
  const clear = root.querySelector("[data-clear-roster]");
  const search = root.querySelector("[data-player-search]");
  const sort = root.querySelector("[data-player-sort]");
  const filters = [...root.querySelectorAll("[data-player-filter]")];
  const grid = root.querySelector("[data-player-tiles]");
  const status = root.querySelector("[data-picker-status]");
  const retryButton = root.querySelector("[data-retry-player-picker]");
  const names = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  let filter = "active";
  let players = [];
  let roster = [];
  let canBrowse = false;
  let activity = null;
  let loadState = "loading";

  function setFilter(value) {
    filter = value;
    for (const button of filters) {
      button.setAttribute("aria-pressed", String(button.dataset.playerFilter === value));
    }
  }

  function render() {
    const countText = `${roster.length} / ${ROSTER_LIMIT} selected`;
    if (count.textContent !== countText) count.textContent = countText;
    clear.disabled = roster.length === 0;
    if (!canBrowse) {
      grid.replaceChildren();
      return;
    }

    const loadMessages = {
      loading: "Loading players and activity…",
      playersError: "Could not load registered players.",
      activityError: "Could not load activity. Choose All to see registered players."
    };
    status.hidden = loadState === "ready";
    status.querySelector("[role='status']").textContent = loadMessages[loadState] ?? "";
    retryButton.hidden = !loadState.endsWith("Error");

    const playerById = new Map(players.map(player => [String(player.id), player]));
    const selectedById = new Map(roster.filter(row => row.dbPlayerId != null)
      .map(row => [String(row.dbPlayerId), row]));
    const entries = filter === "selected"
      ? roster.map(participant => ({
          participant, player: playerById.get(String(participant.dbPlayerId))
        }))
      : players.filter(player => filter === "all" || (activity && activity.get(player.id) !== false))
        .map(player => ({ player, participant: selectedById.get(String(player.id)) }));
    const query = searchText(search.value.trim());
    const visible = entries.map(({ player, participant }) => {
      const base = savedRating(player);
      return {
        player,
        participant,
        base,
        name: (!participant?.nameEdited && player?.nickname) || participant?.name || player?.display_name || "Unnamed player",
        rating: Number(participant?.value ?? base ?? 50),
        inactive: activity?.get(player?.id ?? participant?.dbPlayerId) === false,
        key: player ? `player-${player.id}` : `participant-${participant.id}`
      };
    }).filter(entry =>
      searchText(entry.name).includes(query) ||
      searchText(entry.participant?.name).includes(query) ||
      (entry.player && searchText(entry.player.display_name).includes(query))
    );
    visible.sort((a, b) => {
      if (sort.value === "rating-high" && a.rating !== b.rating) return b.rating - a.rating;
      if (sort.value === "rating-low" && a.rating !== b.rating) return a.rating - b.rating;
      return names.compare(a.name, b.name);
    });

    const focused = grid.contains(document.activeElement) ? document.activeElement.dataset.tileKey : null;
    let restoreFocus;
    const next = document.createDocumentFragment();
    for (const entry of visible) {
      const selected = Boolean(entry.participant);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "player-picker-tile";
      button.dataset.tileKey = entry.key;
      button.setAttribute("aria-pressed", String(selected));
      button.disabled = !selected && roster.length >= ROSTER_LIMIT;

      const name = document.createElement("span");
      name.className = "player-picker-name";
      name.textContent = entry.name;
      if (entry.inactive) {
        const badge = document.createElement("small");
        badge.className = "player-picker-inactive";
        badge.textContent = "Inactive";
        name.append(badge);
      }
      const rating = document.createElement("span");
      rating.className = "player-picker-rating";
      rating.textContent = entry.rating;
      const adjusted = entry.base != null && selected && entry.rating !== entry.base;
      const label = adjusted
        ? `${entry.name}, numberline rating ${entry.rating}, saved rating ${entry.base}`
        : `${entry.name}, rating ${entry.rating}`;
      const original = entry.player?.display_name;
      const originalLabel = original && original !== entry.name ? `, original username ${original}` : "";
      if (originalLabel) button.title = original;
      button.setAttribute("aria-label", `${label}${originalLabel}${entry.inactive ? ", inactive" : ""}`);
      if (adjusted) {
        const saved = document.createElement("small");
        saved.textContent = `Base ${entry.base}`;
        rating.append(saved);
      }

      const check = document.createElement("span");
      check.className = "player-picker-check";
      check.setAttribute("aria-hidden", "true");
      check.textContent = selected ? "✓" : "";
      button.append(name, rating, check);
      button.addEventListener("click", () => {
        if (selected) removePlayer(entry.participant);
        else addPlayer(entry.player);
      });
      if (entry.key === focused && !button.disabled) restoreFocus = button;
      next.append(button);
    }

    if (!visible.length && (loadState === "ready" || (filter === "selected" && loadState !== "loading"))) {
      const empty = document.createElement("p");
      empty.className = "player-picker-empty";
      empty.textContent = query ? "No matching players." : filter === "selected"
        ? "No players selected." : filter === "active" ? "No active players." : "No registered players.";
      next.append(empty);
    }
    grid.replaceChildren(next);
    if (focused) {
      (restoreFocus ?? grid.querySelector("button:not(:disabled)") ?? search).focus({ preventScroll: true });
    }
  }

  search.addEventListener("input", render);
  sort.addEventListener("change", render);
  clear.addEventListener("click", clearRoster);
  retryButton.addEventListener("click", retry);
  for (const button of filters) {
    button.addEventListener("click", () => {
      setFilter(button.dataset.playerFilter);
      render();
    });
  }

  return {
    update(databasePlayers, participants, adminMode, activitySnapshot, state) {
      players = databasePlayers;
      roster = participants;
      canBrowse = adminMode;
      activity = activitySnapshot;
      loadState = state;
      render();
    },
    reset() {
      search.value = "";
      sort.value = "name";
      setFilter("active");
    }
  };
}
