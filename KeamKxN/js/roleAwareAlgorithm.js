import { ROLE_KEYS } from "./teamAlgorithm.js";

export function generateRoleAwareTeams(players, rateAssignments, random = Math.random) {
  if (players.length !== 2 * ROLE_KEYS.length) throw new RangeError("Expected ten players.");

  const order = players.map((_, index) => index);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const draw = order.map((playerIndex, index) => ({
    playerIndex, role: ROLE_KEYS[Math.floor(index / 2)]
  }));
  const scores = rateAssignments(draw);
  if (scores.length !== draw.length || !scores.every(Number.isFinite)) return null;

  const adjustedRatings = [];
  draw.forEach(({ playerIndex }, index) => { adjustedRatings[playerIndex] = scores[index]; });
  const arrangements = Array.from({ length: 2 ** ROLE_KEYS.length }, (_, mask) => {
    let totalA = 0;
    let totalB = 0;
    for (const [roleIndex] of ROLE_KEYS.entries()) {
      const pick = (mask >> roleIndex) & 1;
      totalA += scores[2 * roleIndex + pick];
      totalB += scores[2 * roleIndex + (1 - pick)];
    }
    return Math.abs(totalA - totalB);
  });
  const smallestGap = Math.min(...arrangements);
  // Treat floating-point noise as a tie for otherwise equivalent splits.
  const best = arrangements.map((gap, mask) => ({ gap, mask }))
    .filter(({ gap }) => gap - smallestGap <= 1e-9);
  const { mask } = best[Math.floor(random() * best.length)];
  const teamA = [];
  const teamB = [];
  for (const [roleIndex] of ROLE_KEYS.entries()) {
    const pick = (mask >> roleIndex) & 1;
    teamA.push({ ...draw[2 * roleIndex + pick], team: "A" });
    teamB.push({ ...draw[2 * roleIndex + (1 - pick)], team: "B" });
  }
  return { solution: [...teamA, ...teamB], adjustedRatings };
}
