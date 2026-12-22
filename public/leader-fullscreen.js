// Full screen for the leader page. Browsers only allow full screen from a tap,
// so on a tablet the first tap anywhere on the page switches it on, and so
// does the next tap after the tablet leaves full screen (swipe or back). The
// "Full screen" switch in the menu turns this off; the choice is remembered.
// On phones and computers the switch works by hand only. iPhone Safari does
// not allow full screen for pages, so the switch is hidden there.
(() => {
  const option = document.getElementById("fullscreen-option");
  const toggle = document.getElementById("fullscreen-toggle");
  const root = document.documentElement;
  const PREF_KEY = "songtime-leader-fullscreen";

  if (!option || !toggle || !(document.fullscreenEnabled || document.webkitFullscreenEnabled)) return;

  const isTablet = () =>
    window.matchMedia("(pointer: coarse)").matches && Math.min(window.screen.width, window.screen.height) >= 600;
  const getFullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  const readPref = () => {
    try {
      return localStorage.getItem(PREF_KEY) !== "off";
    } catch {
      return true;
    }
  };
  const writePref = (on) => {
    try {
      localStorage.setItem(PREF_KEY, on ? "on" : "off");
    } catch {
      // Private mode: keep going without remembering.
    }
  };

  async function enter() {
    if (getFullscreenElement()) return;
    await (root.requestFullscreen ? root.requestFullscreen({ navigationUI: "hide" }) : root.webkitRequestFullscreen());
  }

  async function exit() {
    if (!getFullscreenElement()) return;
    await (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen());
  }

  const sync = () => {
    toggle.checked = Boolean(getFullscreenElement());
  };

  option.hidden = false;
  toggle.addEventListener("change", async () => {
    const on = toggle.checked;
    writePref(on);
    try {
      if (on) {
        await enter();
        window.appMenu?.close();
      } else {
        await exit();
      }
    } catch {
      // The browser refused; show the real state.
    }
    sync();
  });

  // Tablet: any tap enters full screen unless the leader turned it off. The
  // tap still does whatever it was for. Taps on the switch itself are left to
  // its own handler.
  document.addEventListener(
    "pointerup",
    (event) => {
      if (event.pointerType === "mouse" || !isTablet() || !readPref() || getFullscreenElement()) return;
      if (event.target instanceof Element && event.target.closest("#fullscreen-option")) return;
      enter().catch(() => {});
    },
    true
  );

  document.addEventListener("fullscreenchange", sync);
  document.addEventListener("webkitfullscreenchange", sync);
  sync();
})();
