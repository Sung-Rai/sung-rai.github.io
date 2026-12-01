export const ROSTER_LIMIT = 10;

function searchText(value) {
  return String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

function savedRating(player) {
  if (player?.default_rating == null) return null;
  const rating = Number(player.default_rating);
  return Number.isFinite(rating) ? rating : null;
}

export function setupPlayerPicker(root, { addPlayer, removePlayer, clearRoster }) {
  const count = root.querySelector("[data-roster-count]");
  const clear = root.querySelector("[data-clear-roster]");
  const search = root.querySelector("[data-player-search]");
  const sort = root.querySelector("[data-player-sort]");
  const filters = [...root.querySelectorAll("[data-player-filter]")];
  const grid = root.querySelector("[data-player-tiles]");
  const names = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  let filter = "all";
  let players = [];
  let roster = [];
  let canBrowse = false;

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

    const playerById = new Map(players.map(player => [String(player.id), player]));
    const selectedById = new Map(roster.filter(row => row.dbPlayerId != null)
      .map(row => [String(row.dbPlayerId), row]));
    const entries = filter === "selected"
      ? roster.map(participant => ({
          participant, player: playerById.get(String(participant.dbPlayerId))
        }))
      : players.map(player => ({ player, participant: selectedById.get(String(player.id)) }));
    const query = searchText(search.value.trim());
    const visible = entries.map(({ player, participant }) => {
      const base = savedRating(player);
      return {
        player,
        participant,
        base,
        name: participant?.name || player?.display_name || "Unnamed player",
        rating: Number(participant?.value ?? base ?? 50),
        key: player ? `player-${player.id}` : `participant-${participant.id}`
      };
    }).filter(entry =>
      searchText(entry.name).includes(query) ||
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
      const rating = document.createElement("span");
      rating.className = "player-picker-rating";
      rating.textContent = entry.rating;
      const adjusted = entry.base != null && selected && entry.rating !== entry.base;
      button.setAttribute("aria-label", adjusted
        ? `${entry.name}, numberline rating ${entry.rating}, saved rating ${entry.base}`
        : `${entry.name}, rating ${entry.rating}`);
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

    if (!visible.length) {
      const empty = document.createElement("p");
      empty.className = "player-picker-empty";
      empty.textContent = query ? "No matching players." : filter === "selected"
        ? "No players selected." : "No database players available.";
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
  for (const button of filters) {
    button.addEventListener("click", () => {
      setFilter(button.dataset.playerFilter);
      render();
    });
  }

  return {
    update(databasePlayers, participants, adminMode) {
      players = databasePlayers;
      roster = participants;
      canBrowse = adminMode;
      render();
    },
    reset() {
      search.value = "";
      sort.value = "name";
      setFilter("all");
    }
  };
}
