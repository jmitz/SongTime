const path = require("path");
const http = require("http");
const fs = require("fs");
const os = require("os");
const express = require("express");
const { WebSocketServer } = require("ws");
const { initializeDatabase } = require("./db/sqlite");
const { createAuth } = require("./lib/auth");
const { parseMessage } = require("./lib/ws-message");
const { createWifi } = require("./lib/wifi");
const { isValidKey, songKey, transposeSong } = require("./public/chords");
const { expandSong } = require("./public/zipper");

const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_HOST = (process.env.PUBLIC_HOST || "").trim();
const PUBLIC_PORT = Number(process.env.PUBLIC_PORT || PORT);
const { db, dbPath, repository } = initializeDatabase();

const app = express();
const auth = createAuth();
const wifi = createWifi();
app.use((req, res, next) => {
  const adminPage = /^\/(leader|editor)\.html$/i.test(req.path);
  const mutation = /^\/api\//i.test(req.path) && !["GET", "HEAD", "OPTIONS"].includes(req.method);
  const audiencePick = req.method === "POST" && /^\/api\/user-song-picks\/?$/i.test(req.path);
  if (adminPage || (mutation && !audiencePick)) return auth.requireAdmin(req, res, next);
  next();
});
app.use(express.json());
app.use(express.static(PUBLIC_DIR));

if (repository.songs.length === 0) {
  throw new Error(`No songs found in SQLite database at ${dbPath}`);
}

const state = {
  currentSongId: repository.songs[0].id,
  currentSectionIndex: 0,
  currentSectionPartIndex: 0,
  scrollRatio: 0,
  // Lines a minute. Paused until the leader presses Down, which starts at
  // the leader page's starting speed.
  scrollSpeed: 0,
  // Temporary key the live song is played in (null = as written). Every
  // screen shows the chords in this key; it resets when the song changes.
  playKey: null,
  leaderCount: 0,
  userCount: 0,
};

function getCurrentSong() {
  return repository.getSong(state.currentSongId) || repository.songs[0];
}

// The current song as it is sung: zipper verses built out, so section
// numbers match what every screen shows.
function getLiveSong() {
  return expandSong(getCurrentSong());
}

function getCurrentSection(song = getLiveSong()) {
  const sectionId = song.sectionOrder[state.currentSectionIndex];
  return sectionId
    ? {
        id: sectionId,
        label: repository.getSectionLabel(sectionId),
        ...song.sections[sectionId],
      }
    : null;
}

function serializeState() {
  const currentSong = getLiveSong();
  return {
    currentSongId: currentSong.id,
    currentSectionIndex: state.currentSectionIndex,
    currentSectionPartIndex: state.currentSectionPartIndex,
    scrollRatio: state.scrollRatio,
    scrollSpeed: state.scrollSpeed,
    playKey: state.playKey,
    currentSong,
    currentSection: getCurrentSection(currentSong),
    setList: repository.listSetlist(),
    performanceLog: repository.getPerformanceLog(),
    leaderCount: state.leaderCount,
    userCount: state.userCount,
  };
}

// Song speed log: while a performance is running, add up speed x time for
// the song on screen, and log its average when the song changes or the
// performance stops. Plays that scrolled only briefly are not logged.
const SPEED_LOG_MIN_SECONDS = Number(process.env.SPEED_LOG_MIN_SECONDS) || 10;
const speedTracker = { songId: null, speed: 0, since: null, weighted: 0, seconds: 0 };

function isPerforming() {
  return Boolean(repository.getPerformanceLog()?.active);
}

// Close the running stretch at the speed it had, then carry on at the
// current speed.
function updateSpeedTracker(now = Date.now()) {
  if (speedTracker.songId === state.currentSongId && speedTracker.since !== null && speedTracker.speed > 0) {
    const seconds = (now - speedTracker.since) / 1000;
    speedTracker.weighted += speedTracker.speed * seconds;
    speedTracker.seconds += seconds;
  }
  speedTracker.songId = state.currentSongId;
  speedTracker.speed = isPerforming() ? state.scrollSpeed : 0;
  speedTracker.since = now;
}

function logSongSpeed() {
  updateSpeedTracker();
  const { songId, weighted, seconds } = speedTracker;
  if (songId != null && seconds >= SPEED_LOG_MIN_SECONDS && isPerforming()) {
    try {
      repository.recordSongSpeed({ songId, averageSpeed: weighted / seconds, scrollSeconds: seconds });
    } catch (error) {
      console.error(`Could not log the song speed: ${error.message}`);
    }
  }
  speedTracker.weighted = 0;
  speedTracker.seconds = 0;
}

function recordSongForActivePerformance(songId = state.currentSongId) {
  const performanceLog = repository.getPerformanceLog();
  if (!performanceLog?.active) {
    return performanceLog;
  }

  return repository.recordPerformanceSong(songId);
}

function getSystemInterfaceIpAddress() {
  const interfaces = os.networkInterfaces();
  let firstExternalAddress = null;

  for (const networkInterface of Object.values(interfaces)) {
    for (const address of networkInterface || []) {
      if (address.internal) {
        continue;
      }

      if (!firstExternalAddress) {
        firstExternalAddress = address.address;
      }

      if (address.family === "IPv4") {
        return address.address;
      }
    }
  }

  return firstExternalAddress;
}

function getSystemIpAddress() {
  // Container interfaces and host.docker.internal describe Docker networking,
  // not the host's LAN address that audience devices can reach.
  if (fs.existsSync("/.dockerenv") || fs.existsSync("/run/.containerenv")) {
    return null;
  }
  return getSystemInterfaceIpAddress();
}

app.get("/api/songs", (req, res) => {
  const initialQuery = req.query.initial;
  const initialFilter =
    initialQuery === "true" ? true : initialQuery === "false" ? false : null;

  res.json({
    songs: repository.listSongSummaries({ initial: initialFilter }),
  });
});

app.get("/api/songs/:id", (req, res) => {
  const song = repository.getSong(req.params.id);
  if (!song) {
    res.status(404).json({ error: "Song not found." });
    return;
  }

  res.json({
    song,
    sectionTypes: repository.sectionTypes,
  });
});

app.get("/api/setlist", (_req, res) => {
  res.json({
    setList: repository.listSetlist(),
    eligibleSongs: repository.listSongSummaries({ initial: true }),
    performanceLog: repository.getPerformanceLog(),
  });
});

app.get("/api/performance-log", (_req, res) => {
  res.json({
    performanceLog: repository.getPerformanceLog(),
  });
});

// Each song's logged speed: plays, and the average over them in lines a minute.
app.get("/api/song-speeds", (_req, res) => {
  res.json({ songSpeeds: repository.listSongSpeeds() });
});

app.get("/api/user-song-picks", (_req, res) => {
  res.json({
    setList: repository.listSetlist(),
    eligibleSongs: repository.listSongSummaries({ initial: true, chordPlay: true }),
  });
});

app.get("/api/section-types", (_req, res) => {
  res.json({ sectionTypes: repository.sectionTypes });
});

function handleSongMutation(req, res, saveSong) {
  try {
    const song = saveSong(req.body);
    if (!song) {
      res.status(404).json({ error: "Song not found." });
      return;
    }

    if (song.id === state.currentSongId) {
      const maxIndex = Math.max(0, expandSong(song).sectionOrder.length - 1);
      state.currentSectionIndex = Math.min(maxIndex, state.currentSectionIndex);
      state.currentSectionPartIndex = 0;
      broadcastState();
    }

    broadcastSongs();
    broadcastSetlist();

    res.json({
      song,
      songs: repository.listSongSummaries(),
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
}

app.post("/api/songs", (req, res) => {
  handleSongMutation(req, res, (payload) => repository.createSong(payload));
});

app.put("/api/songs/:id", (req, res) => {
  handleSongMutation(req, res, (payload) => repository.updateSong(req.params.id, payload));
});

app.patch("/api/songs/:id/key", (req, res) => {
  try {
    const song = repository.setSongKey(req.params.id, req.body?.key ?? null);
    if (!song) {
      res.status(404).json({ error: "Song not found." });
      return;
    }
    if (song.id === state.currentSongId) {
      broadcastState();
    }
    broadcastSongs();
    res.json({ song });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Rewrite every chord of the song into another key and save that key with it.
app.post("/api/songs/:id/transpose", (req, res) => {
  const key = req.body?.key;
  if (typeof key !== "string" || !isValidKey(key)) {
    res.status(400).json({ error: "Choose a key to move the song to." });
    return;
  }
  const song = repository.getSong(req.params.id);
  if (!song) {
    res.status(404).json({ error: "Song not found." });
    return;
  }
  if (!songKey(song)) {
    res.status(400).json({ error: "This song has no chords to move." });
    return;
  }
  if (song.id === state.currentSongId) {
    state.playKey = null;
  }
  handleSongMutation(req, res, () => repository.updateSong(song.id, transposeSong(song, key)));
});

app.patch("/api/songs/:id/lock", (req, res) => {
  try {
    const song = repository.setSongLocked(req.params.id, Boolean(req.body?.locked));
    if (!song) {
      res.status(404).json({ error: "Song not found." });
      return;
    }

    if (song.id === state.currentSongId) {
      broadcastState();
    }

    broadcastSongs();
    broadcastSetlist();

    res.json({
      song,
      songs: repository.listSongSummaries(),
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.put("/api/setlist", (req, res) => {
  try {
    const setList = repository.saveSetlist(req.body?.songIds || []);
    broadcastSetlist();
    broadcastState();
    res.json({
      setList,
      eligibleSongs: repository.listSongSummaries({ initial: true }),
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/performance/start", (req, res) => {
  try {
    const performanceLog = repository.startPerformanceEvent(req.body?.songId ?? state.currentSongId);
    // Speeds count from the start of the performance.
    speedTracker.weighted = 0;
    speedTracker.seconds = 0;
    updateSpeedTracker();
    broadcastState();
    res.json({ performanceLog });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/performance/stop", (_req, res) => {
  try {
    logSongSpeed();
    const performanceLog = repository.stopPerformanceEvent();
    updateSpeedTracker();
    broadcastState();
    res.json({ performanceLog });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.delete("/api/performance-log", (_req, res) => {
  try {
    const performanceLog = repository.clearPerformanceLog();
    broadcastState();
    res.json({ performanceLog });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/user-song-picks", (req, res) => {
  try {
    const setList = repository.addSongToSetlist(req.body?.songId);
    broadcastSetlist();
    broadcastState();
    res.json({
      setList,
      eligibleSongs: repository.listSongSummaries({ initial: true, chordPlay: true }),
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.delete("/api/songs/:id", (req, res) => {
  try {
    const deletedSong = repository.deleteSong(req.params.id);
    if (!deletedSong) {
      res.status(404).json({ error: "Song not found." });
      return;
    }

    if (deletedSong.id === state.currentSongId) {
      const fallbackSong = repository.songs[0];
      state.currentSongId = fallbackSong.id;
      state.currentSectionIndex = 0;
      state.currentSectionPartIndex = 0;
      state.scrollRatio = 0;
      broadcastState();
    }

    broadcastSongs();
    broadcastSetlist();

    res.json({
      deletedSongId: deletedSong.id,
      songs: repository.listSongSummaries(),
      currentSongId: state.currentSongId,
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get("/api/state", (_req, res) => {
  res.json(serializeState());
});

// The server's address on the connection this request came in on: the
// address the browser actually reached, whichever network it is on (home
// Wi-Fi, the Pi's hotspot, the USB link). Not useful inside a container
// (a Docker address) or from the same machine (loopback).
function connectionAddress(req) {
  if (fs.existsSync("/.dockerenv") || fs.existsSync("/run/.containerenv")) return null;
  const address = String(req.socket.localAddress || "").replace(/^::ffff:/, "");
  if (!address || address === "::1" || address.startsWith("127.")) return null;
  return address;
}

app.get("/api/system-info", async (req, res) => {
  const ipAddress = PUBLIC_HOST || (await getSystemIpAddress()) || null;

  res.json({
    ipAddress,
    connectionAddress: connectionAddress(req),
    port: PUBLIC_PORT,
    // The Pi's Wi-Fi network, for a join QR code (the Pi only):
    // { ssid, password, open, hotspot, address }.
    network: await wifi.networkJoin(),
  });
});

// Wi-Fi settings for the Pi (leader menu). Admin only, reads included:
// they list the networks the Pi knows. Off unless SONGTIME_WIFI=on.
function sendWifiError(res, error) {
  res.status(400).json({ error: error.message });
}

app.get("/api/wifi", auth.requireAdmin, async (_req, res) => {
  try {
    res.json(await wifi.status());
  } catch (error) {
    sendWifiError(res, error);
  }
});

app.post("/api/wifi/scan", async (_req, res) => {
  try {
    res.json(await wifi.status({ rescan: true }));
  } catch (error) {
    sendWifiError(res, error);
  }
});

app.post("/api/wifi/join", async (req, res) => {
  try {
    res.json(await wifi.join({ ssid: req.body?.ssid, password: req.body?.password }));
  } catch (error) {
    sendWifiError(res, error);
  }
});

app.post("/api/wifi/switch", async (req, res) => {
  try {
    res.json(await wifi.switchTo(req.body?.name));
  } catch (error) {
    sendWifiError(res, error);
  }
});

app.post("/api/wifi/forget", async (req, res) => {
  try {
    res.json(await wifi.forget(req.body?.name));
  } catch (error) {
    sendWifiError(res, error);
  }
});

app.post("/api/wifi/hotspot-mode", async (req, res) => {
  try {
    res.json(await wifi.setHotspotMode(req.body?.on === true));
  } catch (error) {
    sendWifiError(res, error);
  }
});

app.post("/api/shutdown", (_req, res) => {
  res.json({ ok: true });
  setImmediate(() => shutdown("editor request"));
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, songs: repository.songs.length, dbPath });
});

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  maxPayload: 16 * 1024,
  verifyClient: ({ req }) => !req.headers.origin || auth.sameOrigin(req),
});
let isShuttingDown = false;
let isDatabaseClosed = false;

function closeDatabase() {
  if (isDatabaseClosed) {
    return;
  }

  isDatabaseClosed = true;
  db.close();
}

function broadcast(payload) {
  const message = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) {
      client.send(message);
    }
  }
}

function broadcastState() {
  broadcast({ type: "state", payload: serializeState() });
}

function broadcastSongs() {
  broadcast({
    type: "songs",
    payload: {
      songs: repository.listSongSummaries(),
    },
  });
}

function broadcastSetlist() {
  broadcast({
    type: "setlist",
    payload: {
      setList: repository.listSetlist(),
      eligibleSongs: repository.listSongSummaries({ initial: true }),
    },
  });
}

wss.on("connection", (socket, req) => {
  socket.role = null;
  socket.on("error", () => socket.terminate());
  socket.send(JSON.stringify({ type: "state", payload: serializeState() }));

  socket.on("message", (buffer) => {
    const message = parseMessage(buffer);
    if (!message) return;

    if ((message.type === "register" && message.role === "leader") || socket.role === "leader") {
      if (!auth.isAdmin(req) || (req.headers.cookie && !auth.sameOrigin(req))) {
        socket.close(1008, "Administrator sign-in required");
        return;
      }
    }

    if (message.type === "register" && (message.role === "leader" || message.role === "user")) {
      if (socket.role === "leader") {
        state.leaderCount = Math.max(0, state.leaderCount - 1);
      } else if (socket.role === "user") {
        state.userCount = Math.max(0, state.userCount - 1);
      }

      socket.role = message.role;
      if (socket.role === "leader") {
        state.leaderCount += 1;
      } else {
        state.userCount += 1;
      }
      broadcastState();
      return;
    }

    if (socket.role !== "leader") {
      return;
    }

    if (message.type === "set-song" && typeof message.songId === "string") {
      const song = repository.getSong(message.songId);
      if (!song) {
        return;
      }

      const songChanged = state.currentSongId !== song.id;
      if (songChanged) {
        logSongSpeed();
      }
      state.currentSongId = song.id;
      state.currentSectionIndex = 0;
      state.currentSectionPartIndex = 0;
      state.scrollRatio = 0;
      state.scrollSpeed = 0;
      updateSpeedTracker();
      if (songChanged) {
        state.playKey = null;
        recordSongForActivePerformance(song.id);
      }
      broadcastState();
      return;
    }

    if (message.type === "next-section") {
      const song = getLiveSong();
      const maxIndex = Math.max(0, song.sectionOrder.length - 1);
      if (state.currentSectionIndex < maxIndex) {
        state.currentSectionIndex += 1;
      }
      state.currentSectionPartIndex = 0;
      state.scrollRatio = 0;
      broadcastState();
      return;
    }

    if (message.type === "previous-section") {
      state.currentSectionIndex = Math.max(0, state.currentSectionIndex - 1);
      state.currentSectionPartIndex = 0;
      state.scrollRatio = 0;
      broadcastState();
      return;
    }

    if (message.type === "scroll" && typeof message.scrollRatio === "number") {
      if (state.scrollSpeed <= 0) {
        return;
      }

      const scrollRatio = Math.max(0, Math.min(1, message.scrollRatio));
      state.scrollRatio = scrollRatio;
      broadcast({ type: "scroll", payload: { scrollRatio } });
      return;
    }

    if (message.type === "set-play-key") {
      const key = typeof message.key === "string" && message.key ? message.key : null;
      const song = getCurrentSong();
      if (message.songId !== undefined && message.songId !== String(song.id)) {
        return;
      }
      if (key && !isValidKey(key)) {
        return;
      }
      // Choosing the written key again clears the temporary key.
      state.playKey = key && key !== songKey(song) ? key : null;
      broadcastState();
      return;
    }

    if (message.type === "set-scroll-speed" && typeof message.scrollSpeed === "number") {
      state.scrollSpeed = Math.max(0, Math.min(60, message.scrollSpeed));
      updateSpeedTracker();
      broadcast({ type: "scroll-speed", payload: { scrollSpeed: state.scrollSpeed } });
    }
  });

  socket.on("close", () => {
    if (socket.role === "leader") {
      state.leaderCount = Math.max(0, state.leaderCount - 1);
    } else if (socket.role === "user") {
      state.userCount = Math.max(0, state.userCount - 1);
    }
    broadcastState();
  });
});

server.listen(PORT, () => {
  console.log(`SongTime app listening on http://localhost:${server.address().port} using SQLite at ${dbPath}`);
});

function shutdown(signal) {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  console.log(`Received ${signal}; shutting down SongTime.`);
  // A sync or deploy restarts the server mid-performance; keep the song's speed.
  logSongSpeed();

  for (const client of wss.clients) {
    client.close();
  }

  const forceShutdownTimer = setTimeout(() => {
    closeDatabase();
    process.exit(1);
  }, 5000);
  forceShutdownTimer.unref();

  wss.close(() => {
    server.close((error) => {
      clearTimeout(forceShutdownTimer);
      closeDatabase();
      process.exit(error ? 1 : 0);
    });
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("exit", closeDatabase);
