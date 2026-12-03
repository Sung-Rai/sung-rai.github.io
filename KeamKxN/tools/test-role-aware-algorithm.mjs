import assert from "node:assert/strict";
import { test } from "node:test";
import { ROLE_KEYS } from "../js/teamAlgorithm.js";
import { generateRoleAwareTeams } from "../js/roleAwareAlgorithm.js";
import { applyRoleImportance, evaluateLobby, calculateRoleRating } from "../js/roleRatings.js";

const players = [0, 20, 28, 37, 45, 55, 63, 72, 80, 100];
const lobby = evaluateLobby(players);
const roleRating = ({ playerIndex, role }) => calculateRoleRating(
  players[playerIndex], lobby, ((playerIndex + ROLE_KEYS.indexOf(role)) % 5) / 8
).rating;

test("balances effective ratings without changing the original role draw", () => {
  const weights = [2, 0.5, 1.2, 1.35, 0.65];
  const effective = row => applyRoleImportance(roleRating(row), lobby.average, weights[ROLE_KEYS.indexOf(row.role)]);
  const deterministic = () => 0.99;
  const v1 = generateRoleAwareTeams(players, draw => draw.map(roleRating), deterministic);
  const neutral = generateRoleAwareTeams(players, draw => draw.map(row =>
    applyRoleImportance(roleRating(row), lobby.average, 1)), deterministic);
  assert.deepEqual(neutral, v1);
  let drawn;
  const weighted = generateRoleAwareTeams(players, draw => {
    drawn = draw;
    return draw.map(effective);
  }, deterministic);
  const byPlayer = result => [...result.solution].sort((a, b) => a.playerIndex - b.playerIndex).map(row => row.role);
  assert.deepEqual(byPlayer(weighted), byPlayer(v1));
  const pairs = ROLE_KEYS.map(role => drawn.filter(row => row.role === role).map(effective));
  assert.ok(Math.abs(observedGap(weighted) - Math.min(...minimumGap(pairs).map(Math.abs))) < 1e-9);
});

function observedGap({ solution, adjustedRatings }) {
  return Math.abs(solution.reduce((gap, row) => gap +
    (row.team === "A" ? 1 : -1) * adjustedRatings[row.playerIndex], 0));
}

function minimumGap(pairs) {
  if (pairs.length === 0) return [0];
  const [[first, second], ...rest] = pairs;
  return minimumGap(rest).flatMap(total => [total + first - second, total + second - first]);
}

test("keeps the draw fixed, uses assigned-role ratings, and minimizes the gap", () => {
  let draw;
  const result = generateRoleAwareTeams(players, assignments => {
    assert.equal(draw, undefined);
    draw = assignments;
    return draw.map(roleRating);
  }, () => 0.99);
  assert.equal(new Set(result.solution.map(row => row.playerIndex)).size, 10);
  for (const team of ["A", "B"]) {
    assert.deepEqual(result.solution.filter(row => row.team === team).map(row => row.role), ROLE_KEYS);
  }
  for (const row of result.solution) {
    assert.equal(row.role, draw.find(item => item.playerIndex === row.playerIndex).role);
    assert.equal(result.adjustedRatings[row.playerIndex], roleRating(row));
  }
  const pairs = ROLE_KEYS.map(role => draw.filter(row => row.role === role).map(roleRating));
  const gaps = minimumGap(pairs);
  assert.equal(gaps.length, 32);
  assert.ok(Math.abs(observedGap(result) - Math.min(...gaps.map(Math.abs))) < 1e-9);
  const negative = generateRoleAwareTeams(players, assignments =>
    assignments.map(({ playerIndex }) => calculateRoleRating(players[playerIndex], lobby, 0.5).rating));
  assert.equal(negative.adjustedRatings[0], -25);
});

test("chooses across all 32 labelled arrangements when they tie", () => {
  const splits = new Set();
  for (let tie = 0; tie < 32; tie++) {
    let draws = 0;
    const { solution } = generateRoleAwareTeams(players, rows => rows.map(() => -2), () =>
      ++draws === 10 ? (tie + 0.5) / 32 : 0.99);
    assert.equal(draws, 10);
    splits.add(solution.filter(row => row.team === "A").map(row => row.playerIndex).join(","));
  }
  assert.equal(splits.size, 32);
});

test("balances without introducing role bias across seeded draws", () => {
  let seed = 17691;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const trials = 25000;
  const counts = players.map(() => ROLE_KEYS.map(() => 0));
  for (let i = 0; i < trials; i++) {
    const { solution } = generateRoleAwareTeams(players, rows => rows.map(roleRating), random);
    for (const { playerIndex, role } of solution) counts[playerIndex][ROLE_KEYS.indexOf(role)]++;
  }
  for (const count of counts.flat()) assert.ok(Math.abs(count / trials - 0.2) < 0.01);
});

test("rejects incomplete lineups and unavailable adjusted ratings", () => {
  assert.throws(() => generateRoleAwareTeams(players.slice(1), () => []), RangeError);
  assert.equal(generateRoleAwareTeams(players, rows => rows.map(() => null)), null);
});
