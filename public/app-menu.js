// Shared drawer menu: the button in the page's upper-left corner opens
// <dialog id="app-menu"> as a modal drawer on the left side of the screen.
// It closes with its close button, Escape, a click on the backdrop, or after
// any control marked data-menu-close is used. Collapsible sections
// (<details data-section>) remember whether they were open, per page.
// With data-one-section on the dialog, opening a section closes the others.
(() => {
  const button = document.getElementById("app-menu-button");
  const dialog = document.getElementById("app-menu");
  if (!button || !dialog) return;

  function open() {
    if (!dialog.open) dialog.showModal();
    button.setAttribute("aria-expanded", "true");
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  button.addEventListener("click", open);
  // The browser returns focus to the button when the modal closes.
  dialog.addEventListener("close", () => {
    button.setAttribute("aria-expanded", "false");
  });
  dialog.addEventListener("click", (event) => {
    // A click on the dialog element itself (not its contents) is the backdrop.
    if (event.target === dialog || event.target.closest("[data-menu-close]")) close();
  });

  const here = window.location.pathname.replace(/\/index\.html$/, "/");
  for (const link of dialog.querySelectorAll("a[href]")) {
    if (new URL(link.href).pathname.replace(/\/index\.html$/, "/") === here) {
      link.setAttribute("aria-current", "page");
    }
  }

  const sections = [...dialog.querySelectorAll("details[data-section]")];
  const oneSection = dialog.hasAttribute("data-one-section");

  for (const section of sections) {
    const key = `songtime-drawer:${here}:${section.dataset.section}`;
    try {
      const stored = window.localStorage.getItem(key);
      if (stored !== null) section.open = stored === "open";
    } catch {
      // Storage can be unavailable (private windows); sections keep their defaults.
    }
    section.addEventListener("toggle", () => {
      if (oneSection && section.open) {
        for (const other of sections) if (other !== section) other.open = false;
      }
      try {
        window.localStorage.setItem(key, section.open ? "open" : "closed");
      } catch {
        // Not remembered this time; nothing else depends on it.
      }
    });
  }

  // Saved state from before one-section mode can have several open: keep the first.
  if (oneSection) {
    let seen = false;
    for (const section of sections) {
      if (section.open && seen) section.open = false;
      seen ||= section.open;
    }
  }

  window.appMenu = { open, close, isOpen: () => dialog.open };
})();
