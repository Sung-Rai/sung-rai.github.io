(() => {
  const storageKey = "keamkxn-theme";
  const supportedThemes = new Set(["original", "dark", "dec-2026-light", "dec-2026-dark"]);
  let theme = "original";
  try {
    const saved = localStorage.getItem(storageKey);
    if (supportedThemes.has(saved)) theme = saved;
  } catch {
    // The current page still works when browser storage is blocked.
  }
  document.documentElement.dataset.theme = theme;

  document.addEventListener("DOMContentLoaded", () => {
    const selector = document.getElementById("site-theme");
    const appearance = document.querySelector(".appearance-menu");
    for (const [id, key] of [
      ["dec-accent", "decAccent"],
      ["workspace-layout", "workspaceLayout"],
      ["scoreboard-style", "scoreboardStyle"],
      ["scoreboard-colour", "scoreboardColour"],
      ["numberline-style", "numberlineStyle"]
    ]) {
      const control = document.getElementById(id);
      control.addEventListener("change", () => {
        document.documentElement.dataset[key] = control.value;
      });
    }
    appearance.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !appearance.open) return;
      appearance.open = false;
      appearance.querySelector("summary").focus();
    });
    document.addEventListener("pointerdown", event => {
      if (appearance.open && !appearance.contains(event.target)) appearance.open = false;
    });
    selector.value = theme;
    selector.addEventListener("change", () => {
      document.documentElement.dataset.theme = selector.value;
      if (!selector.value.startsWith("dec-2026-")) appearance.open = false;
      try {
        localStorage.setItem(storageKey, selector.value);
      } catch {
        // Keep the selection for this page.
      }
    });
  }, { once: true });
})();
