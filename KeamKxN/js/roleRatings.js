export const PROFICIENCY_LEVELS = [
  { key: "strongest", label: "Strongest or equivalent", short: "Strongest", penalty: 0 },
  { key: "slightly_weaker", label: "Slightly weaker", short: "Slightly weaker", penalty: 0.125 },
  { key: "noticeably_weaker", label: "Noticeably weaker", short: "Noticeably weaker", penalty: 0.25 },
  { key: "much_weaker", label: "Much weaker", short: "Much weaker", penalty: 0.375 },
  { key: "cannot_fill", label: "Cannot comfortably fill", short: "Cannot fill", penalty: 0.5 },
  { key: "", label: "Unassessed", short: "Unassessed", penalty: 0 }
];

function inRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

export function evaluateLobby(baselines, fraction = 0.5) {
  if (baselines.length !== 10 || !baselines.every(rating => inRange(rating, 0, 100))) {
    throw new RangeError("A lobby needs ten numberline ratings from 0 to 100.");
  }
  if (!inRange(fraction, 0.5, 1)) throw new RangeError("Threshold fraction must be from 0.5 to 1.");
  const average = baselines.reduce((sum, rating) => sum + rating, 0) / baselines.length;
  const lowerDistance = fraction * average;
  const upperDistance = fraction * (100 - average);
  return {
    average, fraction, lowerDistance, upperDistance,
    lower: average - lowerDistance,
    upper: average + upperDistance
  };
}

export function calculateRoleRating(baseline, lobby, penalty) {
  if (!inRange(baseline, 0, 100) || !inRange(penalty, 0, 1)) {
    throw new RangeError("Expected a baseline from 0 to 100 and a penalty from 0 to 1.");
  }
  const { average, lowerDistance, upperDistance } = lobby;
  const distance = Math.abs(baseline - average);
  const thresholdDistance = baseline < average ? lowerDistance : upperDistance;
  let basis = distance;
  let weight = null;
  let region = "outside";
  if (distance === 0) {
    basis = average;
    region = "average";
  } else if (thresholdDistance > 0 && distance < thresholdDistance) {
    weight = distance / thresholdDistance;
    basis = (1 - weight) * average + weight * thresholdDistance;
    region = "interpolated";
  }
  return {
    rating: baseline - penalty * basis, distance,
    thresholdDistance: region === "average" ? null : thresholdDistance,
    weight, basis, region
  };
}

export function applyRoleImportance(rating, average, weight) {
  return weight === 1 ? rating : average + weight * (rating - average);
}
