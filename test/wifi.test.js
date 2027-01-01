const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createWifi, splitTerse, HOTSPOT } = require("../lib/wifi");

// A pretend NetworkManager: enough of nmcli to answer what lib/wifi asks.
function fakeNetworkManager({ failUp = [], failRescan = false } = {}) {
  const profiles = new Map([
    ["Lothlorien", { ssid: "Lothlorien", mode: "infrastructure", autoconnect: true, priority: 20 }],
    ["Lothlorien_ext", { ssid: "Lothlorien_ext", mode: "infrastructure", autoconnect: true, priority: 10 }],
    ["songtime-wifi-TempPeoriaSDA", { ssid: "TempPeoriaSDA", mode: "infrastructure", autoconnect: true, priority: 5 }],
    [HOTSPOT, { ssid: "songtime", mode: "ap", autoconnect: false, priority: 0 }],
  ]);
  const nm = {
    profiles,
    connection: "Lothlorien",
    visible: [
      ["Lothlorien", "71", "WPA2"],
      ["Lothlorien", "45", "WPA2"],
      ["Cafe:Guest", "60", ""],
      ["", "30", "WPA2"],
      ["Neighbours", "20", "WPA2 WPA3"],
    ],
    calls: [],
  };
  const esc = (value) => String(value).replace(/\\/g, "\\\\").replace(/:/g, "\\:");
  nm.run = async (args) => {
    nm.calls.push(args);
    const key = args.join(" ");
    if (key === "-t -f NAME,TYPE,AUTOCONNECT,AUTOCONNECT-PRIORITY connection show") {
      return [...profiles].map(([name, p]) => [esc(name), "802-11-wireless", p.autoconnect ? "yes" : "no", p.priority].join(":"))
        .concat(["USB Gadget (shared):802-3-ethernet:yes:10"]).join("\n") + "\n";
    }
    if (args[0] === "-g" && args[1] === "802-11-wireless.ssid,802-11-wireless.mode") {
      const p = profiles.get(args[4]);
      return `${esc(p.ssid)}\n${p.mode}\n`;
    }
    if (args[0] === "-g" && args[1].startsWith("GENERAL.STATE")) {
      return nm.connection ? `100 (connected)\n${esc(nm.connection)}\n192.168.0.111/24\n` : "30 (disconnected)\n\n\n";
    }
    if (args[0] === "-g" && args[1] === "802-11-wireless.ssid") {
      return `${esc(profiles.get(args[4]).ssid)}\n`;
    }
    if (args[0] === "-s" && args[2] === "802-11-wireless-security.key-mgmt,802-11-wireless-security.psk") {
      const p = profiles.get(args[5]);
      if (p.keyMgmt === "none") throw new Error("invalid field '802-11-wireless-security'");
      return `${p.keyMgmt || "wpa-psk"}\n${esc(p.psk || "")}\n`;
    }
    if (args.includes("wifi") && args.includes("list")) {
      if (failRescan && args.at(-1) === "yes") throw new Error("Scanning not allowed while in AP mode");
      return nm.visible.map((row) => row.map(esc).join(":")).join("\n") + "\n";
    }
    if (args[0] === "connection" && args[1] === "modify") {
      const p = profiles.get(args[2]);
      for (let i = 3; i < args.length; i += 2) {
        if (args[i] === "connection.autoconnect") p.autoconnect = args[i + 1] === "yes";
        if (args[i] === "connection.autoconnect-priority") p.priority = Number(args[i + 1]);
        if (args[i] === "wifi-sec.psk") p.psk = args[i + 1];
      }
      return "";
    }
    if (args[0] === "connection" && args[1] === "add") {
      const at = (name) => args[args.indexOf(name) + 1];
      profiles.set(at("con-name"), {
        ssid: at("ssid"), mode: "infrastructure", autoconnect: true,
        priority: Number(at("connection.autoconnect-priority")), psk: args.includes("wifi-sec.psk") ? at("wifi-sec.psk") : null,
      });
      return "";
    }
    if (args[0] === "connection" && args[1] === "delete") {
      profiles.delete(args[2]);
      return "";
    }
    if (args.includes("up")) {
      const name = args.at(-1);
      if (failUp.includes(name)) throw new Error(`Connection activation failed: ${name}`);
      nm.connection = name;
      return "";
    }
    if (args[0] === "connection" && args[1] === "down") {
      nm.connection = null;
      return "";
    }
    if (key === "device wifi rescan ifname wlan0") return "";
    throw new Error(`unexpected nmcli ${key}`);
  };
  return nm;
}

function setup(options) {
  const nm = fakeNetworkManager(options);
  const scheduled = [];
  const logs = [];
  const wifi = createWifi({
    enabled: true,
    run: nm.run,
    schedule: (fn) => scheduled.push(fn),
    sleep: async () => {},
    log: (message) => logs.push(message),
  });
  const runScheduled = async () => {
    while (scheduled.length) await scheduled.shift()();
  };
  return { nm, wifi, scheduled, runScheduled, logs };
}

test("splitTerse undoes nmcli's escaping", () => {
  assert.deepEqual(splitTerse("Cafe\\:Guest:60:"), ["Cafe:Guest", "60", ""]);
  assert.deepEqual(splitTerse("a\\\\b:c"), ["a\\b", "c"]);
});

test("Wi-Fi control stays off unless enabled", async () => {
  const nm = fakeNetworkManager();
  const wifi = createWifi({ enabled: false, run: nm.run });
  assert.deepEqual(await wifi.status(), { available: false });
  await assert.rejects(wifi.join({ ssid: "Somewhere", password: "password1" }), /only available on the SongTime Pi/);
  await assert.rejects(wifi.setHotspotMode(true), /only available on the SongTime Pi/);
  assert.equal(nm.calls.length, 0, "nmcli is never run");
});

test("status lists saved and visible networks", async () => {
  const { wifi } = setup();
  const status = await wifi.status();
  assert.equal(status.available, true);
  assert.equal(status.connection, "Lothlorien");
  assert.equal(status.address, "192.168.0.111");
  assert.equal(status.onHotspot, false);
  assert.equal(status.hotspotSsid, "songtime");
  assert.equal(status.hotspotMode, false);
  assert.deepEqual(status.saved.map((n) => [n.ssid, n.active, n.inRange]), [
    ["Lothlorien", true, true],
    ["Lothlorien_ext", false, false],
    ["TempPeoriaSDA", false, false],
  ]);
  assert.deepEqual(status.visible, [
    { ssid: "Lothlorien", signal: 71, secure: true, saved: true },
    { ssid: "Cafe:Guest", signal: 60, secure: false, saved: false },
    { ssid: "Neighbours", signal: 20, secure: true, saved: false },
  ]);
});

test("a scan that fails on the hotspot falls back to the last list", async () => {
  const { nm, wifi } = setup({ failRescan: true });
  nm.connection = HOTSPOT;
  const status = await wifi.status({ rescan: true });
  assert.equal(status.onHotspot, true);
  assert.match(status.scanNote, /last list/);
  assert.equal(status.visible.length, 3);
});

test("joining a new network saves it, then switches after answering", async () => {
  const { nm, wifi, scheduled, runScheduled, logs } = setup();
  const result = await wifi.join({ ssid: "Church Guest", password: "hymnal-123" });
  assert.deepEqual(result, { switchingTo: "Church Guest", added: true });
  const profile = nm.profiles.get("songtime-wifi-Church Guest");
  assert.equal(profile.psk, "hymnal-123");
  assert.equal(profile.priority, 5);
  assert.equal(nm.connection, "Lothlorien", "nothing switches before the response");
  assert.equal(scheduled.length, 1);
  assert.equal((await wifi.status()).pending, "Church Guest");
  await assert.rejects(wifi.switchTo("Lothlorien_ext"), /already switching/);
  await runScheduled();
  assert.equal(nm.connection, "songtime-wifi-Church Guest");
  assert.equal((await wifi.status()).pending, null);
  assert.ok(!JSON.stringify(logs).includes("hymnal-123"), "the password is never logged");
});

test("an open network is saved without a password", async () => {
  const { nm, wifi } = setup();
  await wifi.join({ ssid: "Cafe:Guest", password: "" });
  const add = nm.calls.find((args) => args[1] === "add");
  assert.ok(!add.includes("wifi-sec.psk"));
  assert.equal(add[add.indexOf("ssid") + 1], "Cafe:Guest");
});

test("joining a saved network updates its password instead of adding a copy", async () => {
  const { nm, wifi, runScheduled } = setup();
  const result = await wifi.join({ ssid: "TempPeoriaSDA", password: "new-password" });
  assert.equal(result.added, false);
  assert.equal(nm.profiles.get("songtime-wifi-TempPeoriaSDA").psk, "new-password");
  assert.ok(!nm.calls.some((args) => args[1] === "add"));
  await runScheduled();
  assert.equal(nm.connection, "songtime-wifi-TempPeoriaSDA");
});

test("a network that can't be joined brings the hotspot back", async () => {
  const { nm, wifi, runScheduled } = setup({ failUp: ["songtime-wifi-Church Guest"] });
  await wifi.join({ ssid: "Church Guest", password: "wrong-password" });
  await runScheduled();
  assert.equal(nm.connection, HOTSPOT);
});

test("names and passwords Wi-Fi can't use are refused before anything changes", async () => {
  const { nm, wifi } = setup();
  await assert.rejects(wifi.join({ ssid: "  ", password: "password1" }), /network's name/);
  await assert.rejects(wifi.join({ ssid: "x".repeat(33), password: "password1" }), /32 bytes/);
  await assert.rejects(wifi.join({ ssid: "Somewhere", password: "short" }), /8 to 63/);
  await assert.rejects(wifi.join({ ssid: "Bad\nName", password: "password1" }), /doesn't allow/);
  assert.ok(!nm.calls.some((args) => args[0] === "connection" && ["add", "modify"].includes(args[1])));
});

test("switching to a saved network", async () => {
  const { nm, wifi, runScheduled } = setup();
  assert.deepEqual(await wifi.switchTo("Lothlorien_ext"), { switchingTo: "Lothlorien_ext" });
  await runScheduled();
  assert.equal(nm.connection, "Lothlorien_ext");
  await assert.rejects(wifi.switchTo(HOTSPOT), /isn't saved/);
  await assert.rejects(wifi.switchTo("Nowhere"), /isn't saved/);
});

test("forgetting a network", async () => {
  const { nm, wifi } = setup();
  await assert.rejects(wifi.forget("Lothlorien"), /using that network now/);
  await assert.rejects(wifi.forget(HOTSPOT), /isn't saved/);
  assert.deepEqual(await wifi.forget("songtime-wifi-TempPeoriaSDA"), { forgotten: "TempPeoriaSDA" });
  assert.equal(nm.profiles.has("songtime-wifi-TempPeoriaSDA"), false);
});

test("hotspot mode on starts the hotspot and makes it the first choice", async () => {
  const { nm, wifi, runScheduled } = setup();
  assert.deepEqual(await wifi.setHotspotMode(true), { hotspotMode: true, switching: true });
  const hotspot = nm.profiles.get(HOTSPOT);
  assert.equal(hotspot.autoconnect, true);
  assert.equal(hotspot.priority, 100);
  await runScheduled();
  assert.equal(nm.connection, HOTSPOT);
  assert.equal((await wifi.status()).hotspotMode, true);
});

test("hotspot mode off goes back to the best saved network in range", async () => {
  const { nm, wifi, runScheduled } = setup();
  nm.connection = HOTSPOT;
  nm.profiles.get(HOTSPOT).autoconnect = true;
  nm.profiles.get(HOTSPOT).priority = 100;
  assert.deepEqual(await wifi.setHotspotMode(false), { hotspotMode: false, switching: true });
  assert.equal(nm.profiles.get(HOTSPOT).autoconnect, false);
  await runScheduled();
  assert.equal(nm.connection, "Lothlorien");
});

test("hotspot mode off with no saved network in range keeps the hotspot", async () => {
  const { nm, wifi, runScheduled } = setup();
  nm.connection = HOTSPOT;
  nm.visible = [["Neighbours", "20", "WPA2"]];
  await wifi.setHotspotMode(false);
  await runScheduled();
  assert.equal(nm.connection, HOTSPOT);
});

test("joining a network turns hotspot mode off", async () => {
  const { nm, wifi } = setup();
  nm.profiles.get(HOTSPOT).autoconnect = true;
  await wifi.join({ ssid: "Church Guest", password: "hymnal-123" });
  assert.equal(nm.profiles.get(HOTSPOT).autoconnect, false);
});

test("join details describe whichever network the Pi is on", async () => {
  const nm = fakeNetworkManager();
  const details = () => createWifi({ enabled: true, run: nm.run, log: () => {} }).networkJoin();
  nm.profiles.get(HOTSPOT).psk = "sing:along";
  nm.profiles.get("Lothlorien").psk = "home-pass";
  assert.equal(await createWifi({ enabled: false, run: nm.run }).networkJoin(), null);

  assert.deepEqual(await details(),
    { ssid: "Lothlorien", password: "home-pass", open: false, hotspot: false, address: "192.168.0.111" });

  nm.connection = HOTSPOT;
  const onHotspot = createWifi({ enabled: true, run: nm.run, log: () => {} });
  assert.deepEqual(await onHotspot.networkJoin(),
    { ssid: "songtime", password: "sing:along", open: false, hotspot: true, address: "192.168.0.111" });
  const calls = nm.calls.length;
  await onHotspot.networkJoin();
  assert.equal(nm.calls.length, calls, "a second page load within seconds reuses the answer");

  nm.profiles.set("Cafe", { ssid: "Cafe:Guest", mode: "infrastructure", autoconnect: true, priority: 5, keyMgmt: "none" });
  nm.connection = "Cafe";
  assert.deepEqual(await details(), { ssid: "Cafe:Guest", password: null, open: true, hotspot: false, address: "192.168.0.111" });

  nm.profiles.get("Cafe").keyMgmt = "wpa-eap";
  assert.equal(await details(), null, "no QR code for networks that need a user name");

  nm.connection = null;
  assert.equal(await details(), null);
});
