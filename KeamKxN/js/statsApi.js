import { supabase } from "./supabaseClient.js";
import {
  getChampionIndex,
  canonicalizeChampionName
} from "./champions.js";

const VALID_ROLES = new Set(["Top", "Jun", "Mid", "Adc", "Sup"]);

function normaliseStableKey(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function getPlayerStableKey(player) {
  if (player.stable_key) return normaliseStableKey(player.stable_key);
  if (player.stableKey) return normaliseStableKey(player.stableKey);

  const name = String(player.name ?? player.display_name ?? "").trim();

  if (name) {
    return normaliseStableKey(name);
  }

  if (player.playerId) return normaliseStableKey(player.playerId);
  if (player.id) return normaliseStableKey(player.id);

  throw new Error("Player is missing name/id.");
}

function cleanNullableNumber(value) {
  if (value === "" || value === null || value === undefined) return null;

  const parsed = Number(value);

  if (!Number.isFinite(parsed)) return null;

  return Math.max(0, Math.trunc(parsed));
}

function normaliseRequiredChampion(value, championIndex, context = "champion") {
  const cleaned = String(value ?? "").trim();

  if (!cleaned) {
    throw new Error(`Missing ${context}.`);
  }

  const canonical = canonicalizeChampionName(cleaned, championIndex);

  if (!canonical) {
    throw new Error(`Invalid ${context}: ${cleaned}`);
  }

  return canonical;
}

function normaliseOptionalChampion(value, championIndex, context = "champion") {
  const cleaned = String(value ?? "").trim();

  if (!cleaned) return null;

  const canonical = canonicalizeChampionName(cleaned, championIndex);

  if (!canonical) {
    throw new Error(`Invalid ${context}: ${cleaned}`);
  }

  return canonical;
}

function validateCompletedGame(game) {
  if (!game) throw new Error("Missing game payload.");

  if (!["A", "B"].includes(game.winningTeam)) {
    throw new Error("winningTeam must be either A or B.");
  }

  if (!Array.isArray(game.players) || game.players.length !== 10) {
    throw new Error("A completed game must contain exactly 10 players.");
  }

  for (const player of game.players) {
    if (!["A", "B"].includes(player.team)) {
      throw new Error(`Invalid team for ${player.name}.`);
    }

    if (!VALID_ROLES.has(player.role)) {
      throw new Error(`Invalid role for ${player.name}: ${player.role}`);
    }

    if (!player.name || !String(player.name).trim()) {
      throw new Error("Every player needs a name.");
    }
  }
}

async function resolvePlayerIds(players) {
  const ids = [...new Set(players.flatMap(player => player.dbPlayerId ? [player.dbPlayerId] : []))];
  const keys = [...new Set(players.filter(player => !player.dbPlayerId).map(getPlayerStableKey))];
  const lookup = async (column, values) => {
    if (!values.length) return new Map();
    const { data, error } = await supabase.from("players").select("id, stable_key").in(column, values);
    if (error) throw error;
    return new Map(data.map(row => [row[column], row.id]));
  };
  const [byId, byKey] = await Promise.all([lookup("id", ids), lookup("stable_key", keys)]);
  return players.map(player => {
    const match = player.dbPlayerId ? byId.get(player.dbPlayerId) : byKey.get(getPlayerStableKey(player));
    if (!match) throw new Error(`Register ${player.name} in Players before saving this match.`);
    return match;
  });
}

export async function saveCompletedGame(game) {
  validateCompletedGame(game);

  const championIndex = await getChampionIndex();
  const playerIds = await resolvePlayerIds(game.players);
  if (new Set(playerIds).size !== playerIds.length) throw new Error("Each participant must be a different registered player.");

  const gamePlayerRows = game.players.map((player, index) => {
    return {
      player_id: playerIds[index],
      team: player.team,
      role: player.role,
      champion: normaliseRequiredChampion(
        player.champion,
        championIndex,
        `${player.name}'s champion`
      ),
      kills: cleanNullableNumber(player.kills),
      deaths: cleanNullableNumber(player.deaths),
      assists: cleanNullableNumber(player.assists)
    };
  });

  const bans = Array.isArray(game.bans) ? game.bans : [];

  const banRows = bans
  .map((ban, index) => ({
    team: ["A", "B"].includes(ban.team) ? ban.team : null,
    champion: normaliseOptionalChampion(
      ban.champion,
      championIndex,
      `ban ${index + 1}`
    ),
    ban_order: Number.isFinite(Number(ban.banOrder))
      ? Number(ban.banOrder)
      : index + 1
  }))
  .filter(row => row.champion);

  const { data: insertedGame, error: gameError } = await supabase
    .from("games")
    .insert({
      played_at: game.playedAt || new Date().toISOString().slice(0, 10),
      title: game.title || null,
      winning_team: game.winningTeam,
      notes: game.notes || null,
      source: game.source || "manual"
    })
    .select("id, played_at, title, winning_team")
    .single();

  if (gameError) throw gameError;

  const { error: gamePlayersError } = await supabase
    .from("game_players")
    .insert(gamePlayerRows.map(row => ({ ...row, game_id: insertedGame.id })));

  if (gamePlayersError) throw gamePlayersError;

  if (banRows.length > 0) {
    const { error: bansError } = await supabase
      .from("game_bans")
      .insert(banRows.map(row => ({ ...row, game_id: insertedGame.id })));

    if (bansError) throw bansError;
  }

  return insertedGame;
}

export async function fetchGames() {
  const { data, error } = await supabase
    .from("games")
    .select(`
      id,
      played_at,
      title,
      winning_team,
      notes,
      source,
      created_at,
      game_players (
        team,
        role,
        champion,
        kills,
        deaths,
        assists,
        players (
          stable_key,
          display_name,
          player_nicknames(nickname)
        )
      ),
      game_bans (
        team,
        champion,
        ban_order
      )
    `)
    .order("played_at", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) throw error;

  return data ?? [];
}

export async function fetchPlayers() {
  const { data, error } = await supabase
    .from("players")
    .select("id, stable_key, display_name, default_rating, player_nicknames(nickname)")
    .order("display_name", { ascending: true });

  if (error) throw error;

  return (data ?? []).map(({ player_nicknames, ...player }) => ({
    ...player, nickname: player_nicknames?.nickname ?? null
  }));
}

export async function importCompletedGames(games) {
  if (!Array.isArray(games)) {
    throw new Error("Import payload must be an array of games.");
  }

  const results = [];

  for (const game of games) {
    const saved = await saveCompletedGame({
      ...game,
      source: game.source || "import"
    });

    results.push(saved);
  }

  return results;
}
