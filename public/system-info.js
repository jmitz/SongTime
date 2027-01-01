// Shows the server's address in [data-system-ip] elements, and works out the
// address other devices should use (for the home page's QR codes).
// window.songtimeAddress resolves to { origin, network }: origin is what to
// put in links for other devices; network ({ ssid, password, open, hotspot,
// address }) is the Wi-Fi network the Pi is on, when it can tell.
const systemIpDisplays = document.querySelectorAll("[data-system-ip]");
const wantsDetails = Boolean(document.querySelector && document.querySelector("[data-qr-path]"));

function setSystemIpText(value) {
  systemIpDisplays.forEach((element) => {
    element.textContent = value;
  });
}

function isLoopbackHost(hostname) {
  return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname);
}

function isIpAddress(hostname) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith("[");
}

function withPort(address, port) {
  const host = address.includes(":") && !address.startsWith("[") ? `[${address}]` : address;
  return port ? `${host}:${port}` : host;
}

async function loadSystemInfo() {
  const { hostname = "", host = "", port = "", protocol = "http:", origin } = window.location;
  const reachable = hostname && !isLoopbackHost(hostname);

  // Opened by address: that address works, show it as it is.
  if (reachable && isIpAddress(hostname)) {
    setSystemIpText(host);
    if (!wantsDetails) return { origin, network: null };
  }

  if (systemIpDisplays.length === 0 && !wantsDetails) {
    return { origin, network: null };
  }

  let data;
  try {
    const response = await fetch("/api/system-info");
    data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Unable to load system information.");
    }
  } catch (_error) {
    if (!(reachable && isIpAddress(hostname))) setSystemIpText(reachable ? host : "Unavailable");
    return { origin, network: null };
  }

  const network = data.network || null;
  // Phones on the Pi's Wi-Fi reach it at its Wi-Fi address, even when this
  // page was opened over the USB link.
  const networkHost = network && network.address ? withPort(network.address, port || data.port) : null;

  let shown;
  if (reachable && isIpAddress(hostname)) {
    shown = host;
  } else if (reachable) {
    // Opened by name (songtime.local): show the address this browser reached
    // the server on, so it can be typed on devices where the name fails.
    if (data.connectionAddress) shown = withPort(data.connectionAddress, port);
    else if (data.ipAddress) shown = withPort(data.ipAddress, data.port);
    else shown = host;
    setSystemIpText(shown);
  } else {
    shown = data.ipAddress ? withPort(data.ipAddress, data.port) : null;
    setSystemIpText(shown || "Set PUBLIC_HOST to the server's LAN address");
  }

  const linkHost = networkHost || shown;
  return { origin: linkHost ? `${protocol}//${linkHost}` : origin, network };
}

window.songtimeAddress = loadSystemInfo();
