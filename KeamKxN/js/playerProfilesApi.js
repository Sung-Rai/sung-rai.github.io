import { supabase } from "./supabaseClient.js";
import { ROLE_KEYS } from "./teamAlgorithm.js";

async function fetchPages(query) {
  const rows = [];
  const pageSize = 200;
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await query().range(start, start + pageSize - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

export async function fetchPlayerActivity() {
  const rows = await fetchPages(() => supabase.from("player_profiles")
    .select("player_id,is_active").order("player_id"));
  return new Map(rows.map(row => [row.player_id, row.is_active]));
}

export async function fetchRoleAssessments() {
  const rows = await fetchPages(() => supabase.from("player_role_profiles")
    .select("player_id,role,proficiency").order("player_id").order("role"));
  const byPlayer = new Map();
  for (const row of rows) {
    if (!byPlayer.has(row.player_id)) byPlayer.set(row.player_id, new Map());
    byPlayer.get(row.player_id).set(row.role, row.proficiency);
  }
  return byPlayer;
}

export async function fetchPlayerDirectory() {
  const [directory, nicknames] = await Promise.all([
    fetchPages(() => supabase.rpc("get_player_directory").order("player_id")),
    fetchPages(() => supabase.from("player_nicknames").select("player_id,nickname").order("player_id"))
  ]);
  const byId = new Map(nicknames.map(row => [row.player_id, row.nickname]));
  return directory.map(row => ({ ...row, nickname: byId.get(row.player_id) ?? null }));
}

export async function fetchPlayerProfile(id) {
  const { data, error } = await supabase.from("players").select(`
    id, display_name, default_rating,
    player_profiles(is_active,revision), player_nicknames(nickname),
    player_role_profiles(role,proficiency)
  `).eq("id", id).single();
  if (error) throw error;

  const assessments = new Map(data.player_role_profiles.map(row => [row.role, row]));
  return {
    id: data.id,
    name: data.display_name,
    nickname: data.player_nicknames?.nickname ?? null,
    rating: data.default_rating,
    active: data.player_profiles?.is_active ?? true,
    revision: data.player_profiles?.revision ?? 0,
    roles: ROLE_KEYS.map(role => ({
      role,
      proficiency: assessments.get(role)?.proficiency ?? null
    }))
  };
}

export async function savePlayerProfile(previous, changes) {
  const { data, error } = await supabase.rpc("save_player_profile", {
    target_player: previous.id,
    expected_revision: previous.revision,
    expected_rating: previous.rating,
    new_rating: changes.rating === previous.rating ? null : changes.rating,
    active: changes.active,
    role_assessments: changes.roles
  });
  if (error) throw error;
  return { ...previous, ...changes, rating: data.default_rating, revision: data.revision };
}
