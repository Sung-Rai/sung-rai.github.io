export function setupNumberlineFeedback(line) {
  const generator = line.closest("#generator-tab");
  const overlay = document.createElement("div");
  overlay.className = "numberline-feedback";
  overlay.setAttribute("aria-hidden", "true");
  overlay.hidden = true;
  overlay.innerHTML = '<span class="numberline-guide"></span><div class="numberline-tooltip"><span class="numberline-tooltip-colour"></span><span class="numberline-tooltip-name"></span><strong></strong></div>';
  document.body.append(overlay);

  const guide = overlay.querySelector(".numberline-guide");
  const tooltip = overlay.querySelector(".numberline-tooltip");
  const tooltipName = tooltip.querySelector(".numberline-tooltip-name");
  const tooltipRating = tooltip.querySelector("strong");
  let hoverKey;
  let focusKey;
  let dragKey;
  let highlighted = [];
  let frame = 0;

  function keyFor(node) {
    const control = node instanceof Element && node.closest("[data-numberline-key], [data-tile-key]");
    if (!control || !generator.contains(control)) return null;
    return control.dataset.numberlineKey ?? control.dataset.tileKey;
  }

  function render() {
    const { theme, numberlineStyle } = document.documentElement.dataset;
    const key = dragKey ?? hoverKey ?? focusKey;
    const marker = key && theme.startsWith("dec-2026-") &&
      line.querySelector(`[data-numberline-key="${CSS.escape(key)}"]`);
    const point = marker ? marker.getBoundingClientRect() : null;
    const next = point?.width
      ? [...generator.querySelectorAll(`[data-numberline-key="${CSS.escape(key)}"], [data-tile-key="${CSS.escape(key)}"]`)]
      : [];
    for (const node of highlighted) if (!next.includes(node)) node.classList.remove("numberline-linked");
    for (const node of next) node.classList.add("numberline-linked");
    highlighted = next;
    const active = point?.width && point.bottom > 0 && point.top < innerHeight;
    overlay.hidden = !active;
    if (!active) return;

    overlay.style.setProperty("--feedback-colour", getComputedStyle(marker).backgroundColor);
    tooltipName.textContent = marker.dataset.name;
    tooltipRating.textContent = marker.dataset.rating;

    const axis = line.closest(".numberline-axis").getBoundingClientRect();
    const leftEdge = axis.width ? Math.max(8, axis.left + 8) : 8;
    const rightEdge = axis.width ? Math.min(innerWidth - 8, axis.right - 8) : innerWidth - 8;
    tooltip.style.maxWidth = `min(24rem, ${rightEdge - leftEdge}px)`;
    const { width, height } = tooltip.getBoundingClientRect();
    const x = point.left + point.width / 2;
    const left = Math.max(leftEdge, Math.min(x - width / 2, rightEdge - width));
    const gap = numberlineStyle === "compact" ? 52 : 16;
    const above = point.top - gap - height;
    const top = Math.max(8, above >= 8 ? above : Math.min(innerHeight - height - 8, point.bottom + gap));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;

    const start = top < point.top ? top + height : point.bottom;
    const end = top < point.top ? point.top : top;
    guide.style.left = `${x}px`;
    guide.style.top = `${start}px`;
    guide.style.height = `${Math.max(0, end - start)}px`;
  }

  function refresh() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      render();
    });
  }

  generator.addEventListener("pointerover", event => {
    hoverKey = keyFor(event.target);
    refresh();
  });
  generator.addEventListener("pointerout", event => {
    hoverKey = keyFor(event.relatedTarget);
    refresh();
  });
  generator.addEventListener("focusin", event => {
    focusKey = event.target.matches(":focus-visible") ? keyFor(event.target) : null;
    if (focusKey) hoverKey = null;
    refresh();
  });
  generator.addEventListener("focusout", () => {
    focusKey = null;
    refresh();
  });
  window.addEventListener("scroll", refresh, { capture: true, passive: true });
  window.addEventListener("resize", refresh);
  window.addEventListener("blur", () => {
    hoverKey = null;
    focusKey = null;
    dragKey = null;
    refresh();
  });

  return {
    refresh,
    startDrag(marker) {
      dragKey = keyFor(marker);
      refresh();
    },
    endDrag(event) {
      dragKey = null;
      hoverKey = event.type === "pointercancel" ? null : keyFor(document.elementFromPoint(event.clientX, event.clientY));
      refresh();
    },
    keyboardFocus(marker) {
      focusKey = keyFor(marker);
      hoverKey = null;
      refresh();
    }
  };
}
