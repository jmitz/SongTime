// Shared hamburger menu: a button in the page's upper-left corner opens
// <dialog id="app-menu"> as a modal. It closes with its close button, Escape,
// a click on the backdrop, or after any entry marked data-menu-close is used.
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

  window.appMenu = { open, close, isOpen: () => dialog.open };
})();
