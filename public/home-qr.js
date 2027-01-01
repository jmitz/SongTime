// Home page QR codes: one per page ([data-qr-path]), built from the address
// other devices should use (system-info.js). On the Pi, a Wi-Fi QR code for
// the network it is on comes first so phones can join it. The password is
// printed as text only for the Pi's own hotspot.
(function () {
  function svgFor(text) {
    const code = qrcode(0, "M");
    code.addData(text);
    code.make();
    return code.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
  }

  // Wi-Fi QR text: WIFI:T:WPA;S:name;P:password;; with \ ; , : " escaped.
  function wifiText(ssid, password) {
    const escape = (value) => String(value).replace(/([\\;,:"])/g, "\\$1");
    return password
      ? `WIFI:T:WPA;S:${escape(ssid)};P:${escape(password)};;`
      : `WIFI:T:nopass;S:${escape(ssid)};;`;
  }

  async function render() {
    qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];
    const { origin, network } = await window.songtimeAddress;

    document.querySelectorAll("[data-qr-path]").forEach((element) => {
      const url = origin + element.dataset.qrPath;
      element.innerHTML = svgFor(url);
      element.setAttribute("aria-label", `QR code for ${url}`);
    });
    document.querySelectorAll("[data-qr-url]").forEach((element) => {
      const url = origin + element.dataset.qrUrl;
      element.textContent = url.replace(/^https?:\/\//, "");
      if (element.tagName === "A") element.href = url;
    });

    const wifiStep = document.querySelector("[data-qr-wifi]");
    if (!wifiStep || !network || (!network.open && !network.password)) return;
    const wifiCode = wifiStep.querySelector("[data-qr-wifi-code]");
    wifiCode.innerHTML = svgFor(wifiText(network.ssid, network.open ? null : network.password));
    wifiCode.setAttribute("aria-label", `QR code to join the ${network.ssid} Wi-Fi`);
    wifiStep.querySelector("[data-qr-wifi-name]").textContent = network.ssid;
    const passwordLine = wifiStep.querySelector("[data-qr-wifi-password]");
    const showPassword = network.hotspot && Boolean(network.password);
    passwordLine.hidden = !showPassword;
    passwordLine.querySelector("span").textContent = showPassword ? network.password : "";
    wifiStep.hidden = false;
    document.querySelectorAll("[data-qr-step-number]").forEach((element) => {
      element.hidden = false;
    });
  }

  render().catch(() => {
    document.querySelectorAll("[data-qr-path]").forEach((element) => {
      element.textContent = "QR code unavailable";
    });
  });
})();
