import assert from "node:assert/strict";
import { test } from "node:test";
import { applyRoleImportance, calculateRoleRating, evaluateLobby, PROFICIENCY_LEVELS } from "../js/roleRatings.js";

const uniform = (average, fraction) => evaluateLobby(Array(10).fill(average), fraction);
const tolerance = 1e-10;

test("neutral role importance preserves V1 exactly; other weights scale both sides", () => {
  for (const mean of [0, 2, 50, 99, 100]) {
    const lobby = uniform(mean);
    for (const baseline of [0, 2, 5, 50, 100]) {
      const { rating } = calculateRoleRating(baseline, lobby, 0.5);
      assert.equal(applyRoleImportance(rating, mean, 1), rating);
      assert.equal(applyRoleImportance(rating, mean, 0.5), mean + (rating - mean) / 2);
      assert.equal(applyRoleImportance(rating, mean, 2), mean + 2 * (rating - mean));
    }
  }
  assert.equal(applyRoleImportance(60, 50, 1.5), 65);
  assert.equal(applyRoleImportance(40, 50, 1.5), 35);
  assert.equal(applyRoleImportance(-25, 50, 2), -100);
  assert.equal(applyRoleImportance(100, 0, 2), 200);
});

test("reference ratings, zero penalties, and distinct unassessed defaults", () => {
  const lobby = uniform(50, 0.5);
  assert.deepEqual([lobby.lower, lobby.upper], [25, 75]);
  for (const [baseline, expected] of [
    [100, 75], [90, 70], [75, 62.5], [60, 40], [50, 25], [40, 20],
    [25, 12.5], [10, -10], [5, -17.5], [2, -22], [0, -25]
  ]) {
    assert.equal(calculateRoleRating(baseline, lobby, 0.5).rating, expected);
    assert.equal(calculateRoleRating(baseline, lobby, 0).rating, baseline);
  }
  assert.equal(calculateRoleRating(75, uniform(75), 0.5).rating, 37.5);
  assert.deepEqual(PROFICIENCY_LEVELS.map(({ key, penalty }) => [key, penalty]), [
    ["strongest", 0], ["slightly_weaker", 0.125], ["noticeably_weaker", 0.25],
    ["much_weaker", 0.375], ["cannot_fill", 0.5], ["", 0]
  ]);
});

test("ten baselines, parameter limits, identical lobbies and zero-width sides", () => {
  assert.throws(() => evaluateLobby(Array(9).fill(50)), RangeError);
  assert.throws(() => evaluateLobby(Array(11).fill(50)), RangeError);
  assert.throws(() => evaluateLobby(Array(10).fill(NaN)), RangeError);
  assert.throws(() => uniform(50, 0.49), RangeError);
  assert.throws(() => uniform(50, 1.01), RangeError);
  assert.throws(() => calculateRoleRating(50, uniform(50), -0.01), RangeError);
  assert.throws(() => calculateRoleRating(50, uniform(50), 1.01), RangeError);
  assert.equal(evaluateLobby([0, 2, 5, 25, 40, 50, 60, 75, 90, 100]).average, 44.7);
  for (const average of [0, 2, 5, 50, 75, 100]) {
    const lobby = uniform(average);
    const result = calculateRoleRating(average, lobby, 0.5);
    assert.equal(result.region, "average");
    assert.equal(result.weight, null);
    assert.equal(result.rating, average / 2);
  }
  assert.equal(calculateRoleRating(5, uniform(0), 0.5).rating, 2.5);
  assert.equal(calculateRoleRating(95, uniform(100), 0.5).rating, 47.5);
});

test("continuous at thresholds and the mean, monotone in baseline and penalty", () => {
  for (let mean = 0; mean <= 100; mean++) {
    for (let step = 0; step <= 10; step++) {
      const lobby = uniform(mean, 0.5 + step / 20);
      const points = [...new Set([
        ...Array.from({ length: 201 }, (_, index) => index / 2),
        lobby.lower, mean, lobby.upper
      ])].sort((a, b) => a - b);
      const previously = points.map(baseline => baseline);
      const steepestSlope = lobby.upperDistance > 0 ? Math.max(2, 1 + mean / lobby.upperDistance) : 2;
      for (let i = 0; i <= 10; i++) {
        const penalty = i / 10;
        let previousRating = -Infinity;
        for (const [index, baseline] of points.entries()) {
          const { rating } = calculateRoleRating(baseline, lobby, penalty);
          assert.ok(rating >= previousRating - tolerance, "rating decreased as baseline increased");
          assert.ok(rating <= previously[index] + tolerance, "rating increased as penalty increased");
          previousRating = rating;
          previously[index] = rating;
        }
        for (const boundary of [lobby.lower, mean, lobby.upper]) {
          const at = calculateRoleRating(boundary, lobby, penalty).rating;
          for (const delta of [-1e-7, 1e-7]) {
            const adjacent = boundary + delta;
            if (adjacent < 0 || adjacent > 100) continue;
            const nearby = calculateRoleRating(adjacent, lobby, penalty).rating;
            assert.ok(Math.abs(at - nearby) <= steepestSlope * Math.abs(adjacent - boundary) + tolerance,
              "rating jumped at a boundary");
          }
        }
      }
    }
  }
  const lobby = uniform(50);
  assert.equal(calculateRoleRating(25, lobby, 1).rating, 0);
  assert.equal(calculateRoleRating(40, lobby, 1).rating, 0);
  assert.equal(calculateRoleRating(50, lobby, 1).rating, 0);
});
