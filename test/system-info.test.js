const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../public/system-info.js"), "utf8");

async function display(location, data, { qr = false } = {}) {
  const element = {};
  let requests = 0;
  const context = vm.createContext({
    document: { querySelectorAll: () => [element], querySelector: () => (qr ? {} : null) },
    window: { location },
    fetch: async () => { requests++; return { ok: true, json: async () => data }; },
  });
  vm.runInContext(source, context);
  const address = await context.window.songtimeAddress;
  return JSON.parse(JSON.stringify({ text: element.textContent, requests, address }));
}

test("address display prefers the working browser address over stale server settings", async () => {
  assert.deepEqual(await display({ hostname: "192.168.1.25", host: "192.168.1.25:8080" }, { ipAddress: "192.168.0.142", port: 3000 }),
    { text: "192.168.1.25:8080", requests: 0, address: { network: null } });
});

test("opened by name, the address the browser reached is shown", async () => {
  assert.deepEqual(await display({ hostname: "songtime.local", host: "songtime.local:3000", port: "3000" },
    { ipAddress: "192.168.0.111", connectionAddress: "10.42.0.1", port: 3000 }), { text: "10.42.0.1:3000", requests: 1,
    address: { origin: "http://10.42.0.1:3000", network: null } });
  assert.equal((await display({ hostname: "rainier.local", host: "rainier.local:3000", port: "3000" },
    { ipAddress: "192.168.0.142", connectionAddress: null, port: 3000 })).text, "192.168.0.142:3000");
  assert.equal((await display({ hostname: "songs.example.org", host: "songs.example.org", port: "" },
    { ipAddress: null, connectionAddress: null, port: 3000 })).text, "songs.example.org");
});

test("localhost uses the configured LAN address and formats IPv6 correctly", async () => {
  assert.equal((await display({ hostname: "localhost" }, { ipAddress: "192.168.1.25", port: 3000 })).text, "192.168.1.25:3000");
  assert.equal((await display({ hostname: "[::1]" }, { ipAddress: "2001:db8::1", port: 3000 })).text, "[2001:db8::1]:3000");
  assert.match((await display({ hostname: "127.0.0.1" }, { ipAddress: null, port: 3000 })).text, /Set PUBLIC_HOST/);
});

test("links for phones use the Pi's Wi-Fi address, even when opened over USB", async () => {
  const network = { ssid: "songtime", password: "secret-pass", open: false, hotspot: true, address: "10.42.0.1" };
  const result = await display({ hostname: "10.12.194.1", host: "10.12.194.1:3000", port: "3000", protocol: "http:" },
    { ipAddress: "10.12.194.1", connectionAddress: "10.12.194.1", port: 3000, network }, { qr: true });
  assert.equal(result.text, "10.12.194.1:3000");
  assert.deepEqual(result.address, { origin: "http://10.42.0.1:3000", network });
});
