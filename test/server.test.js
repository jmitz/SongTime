const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const WebSocket = require("ws");
const { parseMessage } = require("../lib/ws-message");

const authorization = `Basic ${Buffer.from("admin:test-password").toString("base64")}`;

async function startServer(t, password = "test-password", extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "songlist-server-test-"));
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PUBLIC_ORIGIN: "", PORT: "0", SQLITE_PATH: path.join(dir, "test.db"), ADMIN_PASSWORD: password, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stderr.on("data", (chunk) => { output += chunk; });
  t.after(async () => {
    if (child.exitCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const port = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Server startup timed out: ${output}`)), 5000);
    child.once("exit", (code) => { clearTimeout(timeout); reject(new Error(`Server exited ${code}: ${output}`)); });
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/listening on http:\/\/localhost:(\d+)/);
      if (match) { clearTimeout(timeout); resolve(match[1]); }
    });
  });
  return { url: `http://127.0.0.1:${port}`, wsUrl: `ws://127.0.0.1:${port}` };
}

async function connect(t, url, options = {}) {
  const socket = new WebSocket(url, options);
  t.after(() => socket.terminate());
  // Attach before open to include the initial state.
  socket.messages = [];
  socket.on("message", (data) => socket.messages.push(JSON.parse(data)));
  await once(socket, "open");
  return socket;
}

async function waitFor(predicate) {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for WebSocket state");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("message parser rejects malformed values and unsupported fields", () => {
  for (const input of ["null", "[]", "5", '"register"', "{", '{}', '{"type":"register","role":"admin"}', '{"type":"scroll","scrollRatio":1e999}', '{"type":"set-song","songId":{}}']) {
    assert.equal(parseMessage(Buffer.from(input)), null, input);
  }
  assert.equal(parseMessage(Buffer.from('{"type":"next-section"}')).type, "next-section");
});

test("HTTP administration is protected while audience access stays public", async (t) => {
  const { url } = await startServer(t);
  for (const [method, route] of [
    ["POST", "/api/songs"], ["PUT", "/api/songs/1"], ["DELETE", "/api/songs/1"],
    ["PATCH", "/api/songs/1/lock"], ["PUT", "/api/setlist"], ["POST", "/api/performance/start"],
    ["POST", "/api/performance/stop"], ["DELETE", "/api/performance-log"], ["POST", "/api/shutdown"],
    ["DELETE", "/API/SONGS/1"], ["GET", "/leader.html"], ["GET", "/editor.html"],
  ]) {
    const response = await fetch(url + route, { method });
    assert.equal(response.status, 401, `${method} ${route}`);
  }
  assert.equal((await fetch(url + "/user.html")).status, 200);
  assert.equal((await fetch(url + "/api/user-song-picks")).status, 200);
  assert.equal((await fetch(url + "/leader.html", { headers: { authorization: "Basic invalid" } })).status, 401);
  const login = await fetch(url + "/leader.html", { headers: { authorization } });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/i);
  const cookie = setCookie.split(";")[0];
  const payload = { title: "API test", authors: "Test", sections: { V1: { content: "Lyrics" } }, sectionOrder: ["V1"] };
  const create = await fetch(url + "/api/songs", {
    method: "POST", headers: { cookie, origin: url, "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  assert.equal(create.status, 200);
  const { song } = await create.json();
  assert.equal((await fetch(url + `/api/songs/${song.id}`, { method: "DELETE", headers: { cookie, origin: "http://untrusted.example" } })).status, 403);
  assert.equal((await fetch(url + `/api/songs/${song.id}`, { method: "DELETE", headers: { cookie } })).status, 403);
  assert.equal((await fetch(url + `/api/songs/${song.id}`, { method: "DELETE", headers: { cookie, origin: url } })).status, 200);
});

test("WebSocket malformed input survives and leader control requires authentication", async (t) => {
  const { url, wsUrl } = await startServer(t);
  const audience = await connect(t, wsUrl);
  for (const input of ["null", "[]", "3", "{", '{}']) audience.send(input);
  audience.send(JSON.stringify({ type: "register", role: "user" }));
  await waitFor(() => audience.messages.some((m) => m.payload?.userCount === 1));
  assert.equal((await fetch(url + "/health")).status, 200);
  const closed = once(audience, "close");
  audience.send(JSON.stringify({ type: "register", role: "leader" }));
  assert.equal((await closed)[0], 1008);

  const login = await fetch(url + "/leader.html", { headers: { authorization } });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const leader = await connect(t, wsUrl, { headers: { cookie, origin: url } });
  leader.send(JSON.stringify({ type: "register", role: "leader" }));
  await waitFor(() => leader.messages.some((m) => m.payload?.leaderCount === 1));
  leader.send(JSON.stringify({ type: "set-scroll-speed", scrollSpeed: 9 }));
  await waitFor(() => leader.messages.some((m) => m.type === "scroll-speed" && m.payload.scrollSpeed === 9));
  leader.send('{"type":"set-scroll-speed","scrollSpeed":1e999}');
  leader.send(JSON.stringify({ type: "previous-section" }));
  await waitFor(() => leader.messages.some((m) => m.type === "state" && m.payload.scrollSpeed === 9));

  const crossOrigin = new WebSocket(wsUrl, { headers: { cookie, origin: "http://untrusted.example" } });
  crossOrigin.on("error", () => {});
  const rejected = await new Promise((resolve) => crossOrigin.once("unexpected-response", (_req, res) => { resolve(res.statusCode); res.resume(); crossOrigin.terminate(); }));
  assert.equal(rejected, 401);

  const oversized = await connect(t, wsUrl);
  const oversizedClosed = once(oversized, "close");
  oversized.send("x".repeat(20 * 1024));
  assert.equal((await oversizedClosed)[0], 1009);
  assert.equal((await fetch(url + "/health")).status, 200);
});

test("Wi-Fi settings need the admin login and stay off unless enabled", async (t) => {
  // SONGTIME_WIFI is not "on", so nothing here can touch this machine's Wi-Fi.
  const { url } = await startServer(t, "test-password", { SONGTIME_WIFI: "" });
  for (const [method, route] of [
    ["GET", "/api/wifi"], ["POST", "/api/wifi/scan"], ["POST", "/api/wifi/join"],
    ["POST", "/api/wifi/switch"], ["POST", "/api/wifi/forget"], ["POST", "/api/wifi/hotspot-mode"],
  ]) {
    assert.equal((await fetch(url + route, { method })).status, 401, `${method} ${route}`);
  }
  const status = await fetch(url + "/api/wifi", { headers: { authorization } });
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { available: false });
  const join = await fetch(url + "/api/wifi/join", {
    method: "POST",
    headers: { authorization, origin: url, "Content-Type": "application/json" },
    body: JSON.stringify({ ssid: "Somewhere", password: "password1" }),
  });
  assert.equal(join.status, 400);
  assert.match((await join.json()).error, /only available on the SongTime Pi/);
});

test("missing administrator configuration fails closed", async (t) => {
  const { url } = await startServer(t, "");
  assert.equal((await fetch(url + "/leader.html")).status, 503);
  assert.equal((await fetch(url + "/api/shutdown", { method: "POST" })).status, 503);
  assert.equal((await fetch(url + "/user.html")).status, 200);
});

test("a song's key is saved, kept when a save leaves it out, and cleared on request", async (t) => {
  const { url } = await startServer(t);
  const headers = { authorization, origin: url, "Content-Type": "application/json" };
  const payload = { title: "Key test", authors: "Test", sections: { V1: { content: "[G]Lyrics [D]here" } }, sectionOrder: ["V1"] };
  const create = await fetch(url + "/api/songs", { method: "POST", headers, body: JSON.stringify({ ...payload, key: "G" }) });
  const { song } = await create.json();
  assert.equal(song.key, "G");

  // A save without a key (as an older page would send) keeps the saved key.
  const update = await fetch(url + `/api/songs/${song.id}`, { method: "PUT", headers, body: JSON.stringify(payload) });
  assert.equal((await update.json()).song.key, "G");

  const setKey = await fetch(url + `/api/songs/${song.id}/key`, { method: "PATCH", headers, body: JSON.stringify({ key: "Em" }) });
  assert.equal((await setKey.json()).song.key, "Em");
  assert.equal((await fetch(url + `/api/songs/${song.id}/key`, { method: "PATCH", headers, body: JSON.stringify({ key: "H" }) })).status, 400);
  const cleared = await fetch(url + `/api/songs/${song.id}/key`, { method: "PATCH", headers, body: JSON.stringify({ key: null }) });
  assert.equal((await cleared.json()).song.key, null);
  assert.equal((await fetch(url + `/api/songs/${song.id}/key`, { method: "PATCH", body: "{}", headers: { "Content-Type": "application/json" } })).status, 401);
});

test("a temporary key reaches every screen and resets with the next song", async (t) => {
  const { url, wsUrl } = await startServer(t);
  const login = await fetch(url + "/leader.html", { headers: { authorization } });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const leader = await connect(t, wsUrl, { headers: { cookie, origin: url } });
  leader.send(JSON.stringify({ type: "register", role: "leader" }));
  const audience = await connect(t, wsUrl);
  audience.send(JSON.stringify({ type: "register", role: "user" }));
  await waitFor(() => audience.messages.some((m) => m.type === "state" && m.payload.userCount === 1));
  const firstState = audience.messages.find((m) => m.type === "state").payload;
  assert.equal(firstState.playKey, null);

  leader.send(JSON.stringify({ type: "set-play-key", key: "Bb", songId: String(firstState.currentSongId) }));
  await waitFor(() => audience.messages.some((m) => m.type === "state" && m.payload.playKey === "Bb"));

  // Not a key, or meant for another song: ignored.
  leader.send(JSON.stringify({ type: "set-play-key", key: "H" }));
  leader.send(JSON.stringify({ type: "set-play-key", key: "C", songId: "999999" }));
  // An audience screen cannot change it.
  audience.send(JSON.stringify({ type: "set-play-key", key: "D" }));

  const songs = (await (await fetch(url + "/api/songs")).json()).songs;
  const other = songs.find((song) => song.id !== firstState.currentSongId);
  leader.send(JSON.stringify({ type: "set-song", songId: String(other.id) }));
  await waitFor(() => audience.messages.some((m) => m.type === "state" && m.payload.currentSongId === other.id));
  const states = audience.messages.filter((m) => m.type === "state").map((m) => m.payload);
  assert.ok(!states.some((s) => ["H", "C", "D"].includes(s.playKey)));
  assert.equal(states.at(-1).playKey, null);
});

test("a zipper song is sung through every fill-in", async (t) => {
  const { url, wsUrl } = await startServer(t);
  const login = await fetch(url + "/leader.html", { headers: { authorization } });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const created = await fetch(url + "/api/songs", {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify({
      title: "Zipper test",
      sections: { V1: "[G]{Holi[C]ness} is what I long for", C: "[D]Take my heart", Z: "Faithfulness\nBrokenness" },
      sectionOrder: ["V1", "C"],
    }),
  });
  assert.equal(created.ok, true);
  const { song } = await created.json();
  // Saved as written: the marked verse and the list.
  assert.equal(song.sections.Z.content, "Faithfulness\nBrokenness");

  const leader = await connect(t, wsUrl, { headers: { cookie, origin: url } });
  leader.send(JSON.stringify({ type: "register", role: "leader" }));
  leader.send(JSON.stringify({ type: "set-song", songId: String(song.id) }));
  await waitFor(() => leader.messages.some((m) => m.type === "state" && m.payload.currentSongId === song.id));
  for (let step = 0; step < 8; step += 1) leader.send(JSON.stringify({ type: "next-section" }));
  await waitFor(() => leader.messages.filter((m) => m.type === "state").at(-1).payload.currentSectionIndex === 5);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const states = leader.messages.filter((m) => m.type === "state" && m.payload.currentSongId === song.id).map((m) => m.payload);
  const last = states.at(-1);
  assert.equal(last.currentSectionIndex, 5);
  assert.deepEqual(last.currentSong.sectionOrder, ["V1", "C", "V1-2", "C", "V1-3", "C"]);
  const sung = [...new Set(states.map((s) => `${s.currentSection.label}: ${s.currentSection.content}`))];
  assert.deepEqual(sung, [
    "Verse 1 · Holiness: [G]Holi[C]ness is what I long for",
    "Chorus: [D]Take my heart",
    "Verse 1 · Faithfulness: [G]Fait[C]hfulness is what I long for",
    "Verse 1 · Brokenness: [G]Brok[C]enness is what I long for",
  ]);
});

test("a song is moved to another key for good", async (t) => {
  const { url } = await startServer(t);
  const headers = { authorization, origin: url, "Content-Type": "application/json" };
  const payload = { title: "Move me", authors: "Test", sections: { V1: { content: "[G]Lyrics [D/F#]here [Em]now" } }, sectionOrder: ["V1"] };
  const { song } = await (await fetch(url + "/api/songs", { method: "POST", headers, body: JSON.stringify(payload) })).json();

  const moved = await fetch(url + `/api/songs/${song.id}/transpose`, { method: "POST", headers, body: JSON.stringify({ key: "A" }) });
  assert.equal(moved.status, 200);
  const { song: saved } = await moved.json();
  assert.equal(saved.key, "A");
  assert.equal(saved.sections.V1.content, "[A]Lyrics [E/G#]here [F#m]now");
  assert.equal(saved.authors, "Test");

  assert.equal((await fetch(url + `/api/songs/${song.id}/transpose`, { method: "POST", headers, body: JSON.stringify({ key: "H" }) })).status, 400);
  assert.equal((await fetch(url + "/api/songs/999999/transpose", { method: "POST", headers, body: JSON.stringify({ key: "A" }) })).status, 404);
  assert.equal(
    (await fetch(url + `/api/songs/${song.id}/transpose`, { method: "POST", body: JSON.stringify({ key: "C" }), headers: { "Content-Type": "application/json" } })).status,
    401,
  );
});

test("each song's scroll speed is logged while performing", async (t) => {
  const { url, wsUrl } = await startServer(t, "test-password", { SPEED_LOG_MIN_SECONDS: "1" });
  const login = await fetch(url + "/leader.html", { headers: { authorization } });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const leader = await connect(t, wsUrl, { headers: { cookie, origin: url } });
  leader.send(JSON.stringify({ type: "register", role: "leader" }));
  await waitFor(() => leader.messages.some((m) => m.type === "state"));
  const songs = (await (await fetch(url + "/api/songs")).json()).songs;
  const [first, second, third] = songs;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const send = (message) => leader.send(JSON.stringify(message));

  // Not performing yet: nothing is logged.
  send({ type: "set-song", songId: String(first.id) });
  send({ type: "set-scroll-speed", scrollSpeed: 30 });
  await sleep(1200);
  send({ type: "set-song", songId: String(second.id) });
  await sleep(100);
  assert.deepEqual((await (await fetch(url + "/api/song-speeds")).json()).songSpeeds, []);

  const started = await fetch(url + "/api/performance/start", {
    method: "POST", headers: { authorization, "content-type": "application/json", origin: url }, body: "{}",
  });
  assert.equal(started.ok, true);
  // 20 lines a minute for 1.2 s, paused, then 10 for 1.2 s: average 15.
  send({ type: "set-scroll-speed", scrollSpeed: 20 });
  await sleep(1200);
  send({ type: "set-scroll-speed", scrollSpeed: 0 });
  await sleep(600);
  send({ type: "set-scroll-speed", scrollSpeed: 10 });
  await sleep(1200);
  send({ type: "set-song", songId: String(third.id) });
  // Too short to log.
  send({ type: "set-scroll-speed", scrollSpeed: 40 });
  await sleep(300);
  const stopped = await fetch(url + "/api/performance/stop", { method: "POST", headers: { authorization, origin: url } });
  assert.equal(stopped.ok, true);

  const { songSpeeds } = await (await fetch(url + "/api/song-speeds")).json();
  assert.equal(songSpeeds.length, 1);
  assert.equal(songSpeeds[0].songId, second.id);
  assert.equal(songSpeeds[0].plays, 1);
  assert.ok(Math.abs(songSpeeds[0].averageSpeed - 15) <= 1, `average ${songSpeeds[0].averageSpeed}`);
  assert.ok(songSpeeds[0].scrollSeconds >= 2 && songSpeeds[0].scrollSeconds <= 3, `seconds ${songSpeeds[0].scrollSeconds}`);
});
