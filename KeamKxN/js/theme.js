(() => {
  const storageKey = "keamkxn-theme";
  let theme = "original";
  try {
    if (localStorage.getItem(storageKey) === "dark") theme = "dark";
  } catch {
    // The current page still works when browser storage is blocked.
  }
  document.documentElement.dataset.theme = theme;

  document.addEventListener("DOMContentLoaded", () => {
    const selector = document.getElementById("site-theme");
    selector.value = theme;
    selector.addEventListener("change", () => {
      document.documentElement.dataset.theme = selector.value;
      try {
        localStorage.setItem(storageKey, selector.value);
      } catch {
        // Keep the selection for this page.
      }
    });
  }, { once: true });
})();
