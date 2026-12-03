export function renderCompactLabels(line, ratings) {
  const width = line.clientWidth;
  if (!width) return;

  let layer = line.querySelector(".compact-labels");
  if (!layer) {
    layer = document.createElement("div");
    layer.className = "compact-labels";
    layer.setAttribute("aria-hidden", "true");
    line.append(layer);
  }

  const counts = new Map();
  for (const rating of ratings) counts.set(rating, (counts.get(rating) ?? 0) + 1);

  const lanes = [[], [], []];
  const labels = document.createDocumentFragment();
  const groups = [...counts].sort(([a, countA], [b, countB]) => countB - countA || a - b);
  for (const [rating, count] of groups) {
    const size = count === 1 ? 34 : 58;
    const left = Math.max(0, Math.min(width - size, rating * width / 100 - size / 2));
    const right = left + size;
    const lane = lanes.findIndex(intervals =>
      intervals.every(([start, end]) => end + 4 <= left || right + 4 <= start));
    // Keep the track at a fixed height while dragging through dense clusters.
    if (lane < 0) continue;
    lanes[lane].push([left, right]);

    const label = document.createElement("span");
    label.className = "compact-rating-label";
    label.textContent = count === 1 ? String(rating) : `${rating} ×${count}`;
    label.style.setProperty("--label-lane", lane);
    label.style.left = `${left}px`;
    label.style.width = `${size}px`;
    labels.append(label);
  }
  layer.replaceChildren(labels);
}
