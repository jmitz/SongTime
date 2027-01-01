// Wi-Fi control for the SongTime Pi, through NetworkManager's nmcli.
//
// The leader page's Wi-Fi section uses this to show the Pi's networks, join
// a new one, switch, forget, and turn "hotspot mode" on or off. It is off
// unless the server runs with SONGTIME_WIFI=on, which scripts/pi-wifi-admin.sh
// sets on the Pi; elsewhere (Rainier's Docker container, a laptop) the
// section stays hidden and nothing here touches the machine's network.
//
// The Pi has one Wi-Fi radio, so switching networks drops whoever is on the
// current one, the person who asked included. Switches therefore run a moment
// after the request has been answered, and always end on a network: if the
// chosen one can't be joined, the hotspot comes back.
//
// Hotspot mode is kept in NetworkManager itself: the hotspot profile set to
// autoconnect with the highest priority. NetworkManager then starts it at
// boot, and the fallback timer (deploy/songtime-wifi-fallback) leaves it up.
// Wi-Fi passwords go to NetworkManager's root-only profiles; they are never
// returned or logged.

const { execFile } = require("node:child_process");

const HOTSPOT = "SongTime hotspot";
const IFACE = "wlan0";
const PROFILE_PREFIX = "songtime-wifi-";
const JOINED_PRIORITY = 5;
const HOTSPOT_MODE_PRIORITY = 100;
const JOIN_CACHE_MS = 10000;
const SWITCH_DELAY_MS = 1500;

function nmcliRunner(args, { timeout = 45000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile("nmcli", args, { timeout, env: { ...process.env, LC_ALL: "C" } }, (error, stdout, stderr) => {
      if (error) {
        const message = String(stderr || error.message).trim().split("\n").pop();
        reject(new Error(message.replace(/^Error:\s*/, "") || "nmcli failed"));
        return;
      }
      resolve(String(stdout));
    });
  });
}

// One line of nmcli's terse output split into fields. ":" inside a value is
// written "\:" and a backslash "\\".
function splitTerse(line) {
  const fields = [];
  let field = "";
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === "\\" && i + 1 < line.length) {
      field += line[i + 1];
      i += 1;
    } else if (char === ":") {
      fields.push(field);
      field = "";
    } else {
      field += char;
    }
  }
  fields.push(field);
  return fields;
}

function terseLines(output) {
  return String(output).split("\n").filter((line) => line.length > 0).map(splitTerse);
}

function validateSsid(ssid) {
  const value = String(ssid ?? "").trim();
  if (!value) throw new Error("Enter the network's name.");
  if (Buffer.byteLength(value) > 32) throw new Error("A Wi-Fi network name is at most 32 bytes.");
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error("The network name has characters Wi-Fi doesn't allow.");
  return value;
}

function validatePassword(password) {
  const value = String(password ?? "");
  if (value === "") return "";
  if (value.length < 8 || value.length > 63) throw new Error("A Wi-Fi password is 8 to 63 characters.");
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error("The password has characters Wi-Fi doesn't allow.");
  return value;
}

function createWifi({
  enabled = process.env.SONGTIME_WIFI === "on",
  run = nmcliRunner,
  schedule = (fn, ms) => setTimeout(fn, ms),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log = (message) => console.log(`[wifi] ${message}`),
} = {}) {
  let pending = null; // what the Pi is switching to right now, if anything

  async function savedProfiles() {
    const rows = terseLines(await run(["-t", "-f", "NAME,TYPE,AUTOCONNECT,AUTOCONNECT-PRIORITY", "connection", "show"]));
    const profiles = [];
    for (const [name, type, autoconnect, priority] of rows) {
      if (type !== "802-11-wireless") continue;
      const [ssid = "", mode = ""] = String(
        await run(["-g", "802-11-wireless.ssid,802-11-wireless.mode", "connection", "show", name]),
      ).split("\n").map((value) => splitTerse(value).join(":"));
      profiles.push({ name, ssid, mode, autoconnect: autoconnect === "yes", priority: Number(priority) || 0 });
    }
    return profiles;
  }

  async function visibleNetworks(rescan) {
    const args = ["-t", "-f", "SSID,SIGNAL,SECURITY", "device", "wifi", "list", "ifname", IFACE, "--rescan", rescan ? "yes" : "no"];
    const bySsid = new Map();
    for (const [ssid, signal, security] of terseLines(await run(args))) {
      if (!ssid) continue;
      const entry = { ssid, signal: Number(signal) || 0, secure: Boolean(security && security !== "--") };
      if (!bySsid.has(ssid) || bySsid.get(ssid).signal < entry.signal) bySsid.set(ssid, entry);
    }
    return [...bySsid.values()].sort((a, b) => b.signal - a.signal);
  }

  async function deviceInfo() {
    const [stateLine = "", connection = "", address = ""] = String(
      await run(["-g", "GENERAL.STATE,GENERAL.CONNECTION,IP4.ADDRESS", "device", "show", IFACE]),
    ).split("\n").map((value) => splitTerse(value).join(":"));
    return {
      connected: Number.parseInt(stateLine, 10) === 100,
      connection: connection || null,
      address: address.split(" | ")[0].replace(/\/\d+$/, "") || null,
    };
  }

  async function status({ rescan = false } = {}) {
    if (!enabled) return { available: false };
    const device = await deviceInfo();
    const profiles = await savedProfiles();
    const hotspot = profiles.find((profile) => profile.name === HOTSPOT) || null;
    let visible = [];
    let scanNote = null;
    try {
      visible = await visibleNetworks(rescan);
    } catch (error) {
      // The Pi's chip may not scan while it runs the hotspot; show what it saw last.
      if (rescan) {
        scanNote = "The Pi can't look for networks while it runs the hotspot; this is the last list it saw.";
        visible = await visibleNetworks(false).catch(() => []);
      } else {
        log(`network list failed: ${error.message}`);
      }
    }
    const savedSsids = new Set(profiles.filter((p) => p.name !== HOTSPOT).map((p) => p.ssid));
    return {
      available: true,
      connection: device.connection,
      connected: device.connected,
      onHotspot: device.connection === HOTSPOT,
      address: device.address,
      hotspotSsid: hotspot?.ssid || null,
      hotspotMode: Boolean(hotspot?.autoconnect),
      pending,
      scanNote,
      saved: profiles
        .filter((profile) => profile.name !== HOTSPOT)
        .sort((a, b) => b.priority - a.priority)
        .map(({ name, ssid, priority }) => ({
          name,
          ssid,
          priority,
          active: name === device.connection,
          inRange: visible.some((network) => network.ssid === ssid),
        })),
      visible: visible.map((network) => ({ ...network, saved: savedSsids.has(network.ssid) })),
    };
  }

  // How to join the network the Pi's Wi-Fi is on (for the home page's Wi-Fi
  // QR code): its own hotspot or a saved network. Only people already on that
  // network (or the USB link) can load the page. Reading the password needs
  // the polkit rule from scripts/pi-wifi-admin.sh. Networks that need a user
  // name (WPA Enterprise) have no QR code. Kept for a few seconds so page
  // loads don't each run nmcli.
  let joinCache = null;
  async function networkJoin() {
    if (!enabled) return null;
    if (joinCache && Date.now() - joinCache.at < JOIN_CACHE_MS) return joinCache.value;
    let value = null;
    try {
      const device = await deviceInfo();
      if (device.connected && device.connection) {
        const lines = (output) => String(output).split("\n").map((line) => splitTerse(line).join(":"));
        const [ssid = ""] = lines(await run(["-g", "802-11-wireless.ssid", "connection", "show", device.connection]));
        // Open networks have no security settings; nmcli may refuse to show them.
        const [keyMgmt = "", password = ""] = await run([
          "-s", "-g", "802-11-wireless-security.key-mgmt,802-11-wireless-security.psk", "connection", "show", device.connection,
        ]).then(lines, () => []);
        const open = !keyMgmt || keyMgmt === "none";
        const personal = ["wpa-psk", "sae"].includes(keyMgmt);
        if (ssid && (open || personal)) {
          value = {
            ssid,
            password: open ? null : password || null,
            open,
            hotspot: device.connection === HOTSPOT,
            address: device.address,
          };
        }
      }
    } catch (error) {
      log(`network details failed: ${error.message}`);
    }
    joinCache = { at: Date.now(), value };
    return value;
  }

  function requireEnabled() {
    if (!enabled) throw new Error("Wi-Fi settings are only available on the SongTime Pi.");
    if (pending) throw new Error(`The Pi is already switching to ${pending}. Wait a minute and try again.`);
  }

  async function setHotspotAutoconnect(on) {
    await run([
      "connection", "modify", HOTSPOT,
      "connection.autoconnect", on ? "yes" : "no",
      "connection.autoconnect-priority", String(on ? HOTSPOT_MODE_PRIORITY : 0),
    ]);
  }

  // Run a switch after the response has gone out. `steps` are tried in order
  // until one works.
  function switchLater(label, steps) {
    pending = label;
    schedule(async () => {
      try {
        for (const step of steps) {
          try {
            await step();
            log(`now on ${label}`);
            return;
          } catch (error) {
            log(`${label}: ${error.message}`);
          }
        }
      } finally {
        pending = null;
      }
    }, SWITCH_DELAY_MS);
  }

  const upHotspot = () => run(["-w", "20", "connection", "up", HOTSPOT]);

  // Back to the best saved network in range, else the hotspot.
  async function upBestKnown() {
    await run(["connection", "down", HOTSPOT]).catch(() => {});
    await sleep(3000);
    await run(["device", "wifi", "rescan", "ifname", IFACE]).catch(() => {});
    await sleep(8000);
    const visible = new Set((await visibleNetworks(false).catch(() => [])).map((network) => network.ssid));
    const candidates = (await savedProfiles())
      .filter((profile) => profile.name !== HOTSPOT && profile.autoconnect && visible.has(profile.ssid))
      .sort((a, b) => b.priority - a.priority);
    for (const profile of candidates) {
      try {
        await run(["-w", "30", "connection", "up", profile.name]);
        return;
      } catch (error) {
        log(`${profile.name}: ${error.message}`);
      }
    }
    throw new Error("no saved network in range");
  }

  async function findProfile(name) {
    const profile = (await savedProfiles()).find((p) => p.name === name && p.name !== HOTSPOT);
    if (!profile) throw new Error("That network isn't saved on the Pi.");
    return profile;
  }

  async function join({ ssid, password } = {}) {
    requireEnabled();
    const name = validateSsid(ssid);
    const secret = validatePassword(password);
    const profiles = await savedProfiles();
    const existing = profiles.find((profile) => profile.name !== HOTSPOT && profile.ssid === name);
    let profileName;
    if (existing) {
      profileName = existing.name;
      if (secret) {
        await run(["connection", "modify", profileName, "wifi-sec.key-mgmt", "wpa-psk", "wifi-sec.psk", secret]);
      }
    } else {
      profileName = `${PROFILE_PREFIX}${name}`;
      await run([
        "connection", "add", "type", "wifi", "ifname", IFACE, "con-name", profileName, "ssid", name,
        "connection.autoconnect", "yes", "connection.autoconnect-priority", String(JOINED_PRIORITY),
        "802-11-wireless.powersave", "2",
        ...(secret ? ["wifi-sec.key-mgmt", "wpa-psk", "wifi-sec.psk", secret] : []),
      ]);
    }
    await setHotspotAutoconnect(false);
    switchLater(name, [() => run(["-w", "30", "connection", "up", profileName]), upHotspot]);
    return { switchingTo: name, added: !existing };
  }

  async function switchTo(name) {
    requireEnabled();
    const profile = await findProfile(String(name ?? ""));
    await setHotspotAutoconnect(false);
    switchLater(profile.ssid, [() => run(["-w", "30", "connection", "up", profile.name]), upHotspot]);
    return { switchingTo: profile.ssid };
  }

  async function forget(name) {
    if (!enabled) throw new Error("Wi-Fi settings are only available on the SongTime Pi.");
    const profile = await findProfile(String(name ?? ""));
    const device = await deviceInfo();
    if (device.connection === profile.name) {
      throw new Error("The Pi is using that network now. Switch to another one first.");
    }
    await run(["connection", "delete", profile.name]);
    return { forgotten: profile.ssid };
  }

  async function setHotspotMode(on) {
    requireEnabled();
    await setHotspotAutoconnect(Boolean(on));
    const device = await deviceInfo();
    if (on && device.connection !== HOTSPOT) {
      switchLater("the hotspot", [upHotspot]);
      return { hotspotMode: true, switching: true };
    }
    if (!on && device.connection === HOTSPOT) {
      switchLater("a saved network", [upBestKnown, upHotspot]);
      return { hotspotMode: false, switching: true };
    }
    return { hotspotMode: Boolean(on), switching: false };
  }

  return { enabled, status, join, switchTo, forget, setHotspotMode, networkJoin };
}

module.exports = { createWifi, splitTerse, HOTSPOT };
