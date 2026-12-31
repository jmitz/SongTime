const songTitle = document.getElementById("song-title");
const songMeta = document.getElementById("song-meta");
const sectionLabel = document.getElementById("section-label");
const songContent = document.getElementById("song-content");
const connectionStatus = document.getElementById("connection-status");
const showChordsToggle = document.getElementById("show-chords");
const pickSongSearch = document.getElementById("pick-song-search");
const pickPanelStatus = document.getElementById("pick-panel-status");
const pickSongList = document.getElementById("pick-song-list");

let socket;
let currentSong = null;
let currentSection = null;
// Paused until the leader starts the song.
let scrollSpeed = 0;
let lastScrollTimestamp = null;
let scrollPosition = 0;
let setList = [];
let eligiblePickSongs = [];
let isSubmittingPick = false;

const STORAGE_KEY = "songlist-show-chords";
const MAX_SCROLL_SPEED = 60;
function getShowChords() {
  return showChordsToggle.checked;
}

// The key the leader is playing the live song in (null = as written).
let playKey = null;

// This screen's own key for the live song, chosen in the menu (null = the
// leader's). It applies to one song only and clears when the song changes.
let viewKey = null;
let viewKeySongId = null;

// The live song as the server sent it, before any key change, and where in
// it the leader is; kept so the song can be redrawn in another key.
let liveSong = null;
let liveSection = null;
let liveSectionIndex = 0;

const viewKeyField = document.getElementById("view-key-field");
const viewKeySelect = document.getElementById("view-key-select");

function getViewKey(song) {
  return viewKey && song && String(song.id) === viewKeySongId ? viewKey : null;
}

// The song as this screen shows it: the chords moved into this screen's key,
// else the leader's.
function getViewSong(song) {
  const key = getViewKey(song) || playKey;
  if (!song || !key || !window.SongChords) return song;
  return window.SongChords.transposeSong(song, key);
}

// The key the leader's chords are in: the play key, else as written.
function getLeaderKey(song) {
  if (!song || !window.SongChords) return null;
  return playKey || window.SongChords.songKey(window.SongZipper.expandSong(song));
}

// The menu lists the twelve keys of the song's kind, measured from the
// leader's key. Hidden while chords are off or the song has none.
function renderViewKeySelect() {
  const leaderKey = getLeaderKey(liveSong);
  viewKeyField.hidden = !leaderKey || !getShowChords();
  if (!leaderKey) return;
  if (viewKeySelect.dataset.for !== leaderKey) {
    const options = window.SongChords.transposeChoices(leaderKey)
      .sort((a, b) => a.semitones - b.semitones)
      .map(({ key, semitones }) =>
        semitones === 0
          ? new Option(`${key} (leader)`, "")
          : new Option(`${key} ${semitones > 0 ? "+" : "\u2212"}${Math.abs(semitones)}`, key));
    viewKeySelect.replaceChildren(...options);
    viewKeySelect.dataset.for = leaderKey;
  }
  const key = getViewKey(liveSong);
  viewKeySelect.value = key && key !== leaderKey ? key : "";
}

// Draw the live song in the current key, keeping the reader's place.
function renderLiveSong() {
  if (!liveSong) return;
  const song = getViewSong(liveSong);
  const section = resolveSection(song, liveSection, liveSectionIndex);
  renderSong(song, section && song?.sections?.[section.id] ? { ...section, content: song.sections[section.id].content } : section);
  renderViewKeySelect();
}

function resolveSection(song, section, sectionIndex = 0) {
  if (section) {
    return section;
  }

  if (song?.sections && song.sectionOrder?.length) {
    const sectionId = song.sectionOrder[sectionIndex];
    if (sectionId && song.sections[sectionId]) {
      return {
        id: sectionId,
        ...song.sections[sectionId],
      };
    }
  }

  if (song?.content) {
    return {
      id: "1",
      type: "verse",
      content: song.content,
    };
  }

  return null;
}

function formatSectionLabel(section) {
  if (!section) {
    return "";
  }

  if (section.label) {
    return section.label;
  }

  if (/^\d+$/.test(section.id)) {
    return `Verse ${section.id}`;
  }

  const match = section.id.match(/^([A-Za-z]+)(\d*)$/);
  if (!match) {
    return section.id;
  }

  const lookup = {
    V: "Verse",
    C: "Chorus",
    B: "Bridge",
    E: "Ending",
  };
  const description = lookup[match[1].toUpperCase()] || match[1].toUpperCase();
  return match[2] ? `${description} ${match[2]}` : description;
}

function formatSongMeta(song) {
  const parts = [];

  if (song?.authors) {
    parts.push(song.authors);
  }

  if (song?.ccliNum) {
    parts.push(`CCLI ${song.ccliNum}`);
  }

  if (getShowChords()) {
    const ownKey = getViewKey(liveSong);
    const leaderKey = getLeaderKey(liveSong);
    if (ownKey && ownKey !== leaderKey) {
      parts.push(`Key ${ownKey} (leader in ${leaderKey})`);
    } else if (playKey) {
      parts.push(`Key ${playKey}`);
    }
  }

  return parts.join(" • ");
}

function toLyricsOnly(content) {
  return content
    .replace(/\[[^[\]]+\]/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function updateChordlessLayout(content = songContent.textContent || "") {
  if (getShowChords()) {
    songContent.style.removeProperty("--user-lyrics-font-size");
    songContent.style.removeProperty("--user-lyrics-max-width");
    return;
  }

  // Reset the lyric block to the full stage width before measuring so repeated
  // updates do not compound a previously shrunken max-width.
  songContent.style.setProperty("--user-lyrics-max-width", "100%");
  songContent.style.setProperty("--user-lyrics-font-size", "clamp(1.5rem, 3vw, 3rem)");
}

function parseChordSegments(line) {
  const segments = [];
  const pattern = /\[([^[\]]+)\]/g;
  let lastIndex = 0;
  let pendingChord = "";
  let match;

  while ((match = pattern.exec(line)) !== null) {
    const lyricText = line.slice(lastIndex, match.index);
    if (lyricText || pendingChord) {
      segments.push({
        chord: pendingChord,
        lyric: lyricText,
      });
    }

    pendingChord = match[1];
    lastIndex = pattern.lastIndex;
  }

  const trailingLyric = line.slice(lastIndex);
  if (trailingLyric || pendingChord || segments.length === 0) {
    segments.push({
      chord: pendingChord,
      lyric: trailingLyric,
    });
  }

  return segments;
}

function addSpacingToTrailingChordSegments(segments) {
  let lastLyricIndex = -1;

  for (let index = 0; index < segments.length; index += 1) {
    if ((segments[index].lyric || "").trim()) {
      lastLyricIndex = index;
    }
  }

  if (lastLyricIndex < 0 || lastLyricIndex >= segments.length - 1) {
    return segments;
  }

  return segments.map((segment, index) => {
    if (index <= lastLyricIndex || !segment.chord) {
      return segment;
    }

    return {
      ...segment,
      trailingChord: true,
    };
  });
}

function renderChordContent(content) {
  const fragment = document.createDocumentFragment();
  const lines = String(content || "").split("\n");

  for (const line of lines) {
    const row = document.createElement("div");
    row.className = "chord-row";

    if (line === "") {
      row.append(document.createElement("br"));
      fragment.append(row);
      continue;
    }

    const segments = addSpacingToTrailingChordSegments(parseChordSegments(line));
    const hasChords = segments.some((segment) => segment.chord);

    if (!hasChords) {
      row.textContent = line;
      fragment.append(row);
      continue;
    }

    for (const segment of segments) {
      const wrapper = document.createElement("span");
      wrapper.className = "chord-segment";
      if (segment.trailingChord) {
        wrapper.classList.add("chord-segment-trailing");
      }

      const chord = document.createElement("span");
      chord.className = "chord-marker";
      chord.textContent = segment.chord || " ";
      if (!segment.chord) {
        chord.classList.add("chord-marker-empty");
      }

      const lyric = document.createElement("span");
      lyric.className = "lyric-segment";
      lyric.textContent = segment.lyric || " ";

      wrapper.append(chord, lyric);
      row.append(wrapper);
    }

    fragment.append(row);
  }

  return fragment;
}

function renderSong(song, section) {
  // Zipper verses built out; the server sends songs built already.
  song = window.SongZipper.expandSong(song);
  currentSong = song;
  currentSection = section;
  songTitle.textContent = song.title;
  songMeta.textContent = formatSongMeta(song);
  sectionLabel.textContent = "";

  if (!section) {
    songContent.replaceChildren();
    songContent.textContent = "";
    songContent.classList.toggle("with-chords", getShowChords());
    songContent.classList.toggle("with-inline-chords", getShowChords());
    updateChordlessLayout("");
    return;
  }

  const fragment = document.createDocumentFragment();
  song.sectionOrder.forEach((sectionId) => {
    const songSection = song.sections?.[sectionId];
    if (!songSection) {
      return;
    }

    const sectionCard = document.createElement("section");
    sectionCard.className = "user-section-card";
    sectionCard.dataset.sectionId = sectionId;
    if (section.id === sectionId) {
      sectionCard.classList.add("user-section-card-active");
    }

    const heading = document.createElement("h2");
    heading.className = "user-section-heading";
    heading.textContent = formatSectionLabel({ id: sectionId, ...songSection });
    sectionCard.append(heading);

    const body = document.createElement("div");
    body.className = "user-section-body";
    if (getShowChords()) {
      body.append(renderChordContent(songSection.content));
    } else {
      body.textContent = toLyricsOnly(songSection.content);
    }
    sectionCard.append(body);
    fragment.append(sectionCard);
  });

  songContent.replaceChildren(fragment);
  updateChordlessLayout();

  songContent.classList.toggle("with-chords", getShowChords());
  songContent.classList.toggle("with-inline-chords", getShowChords());
  if (getShowChords()) {
    updateChordlessLayout("");
  }
}

function setScrollSpeed(nextSpeed) {
  if (!Number.isFinite(nextSpeed)) {
    return;
  }

  scrollSpeed = Math.round(Math.max(0, Math.min(MAX_SCROLL_SPEED, nextSpeed)) * 10) / 10;
}

function applyScroll(scrollRatio) {
  const maxScroll = Math.max(0, songContent.scrollHeight - songContent.clientHeight);
  scrollPosition = maxScroll * Math.max(0, Math.min(1, scrollRatio));
  songContent.scrollTop = scrollPosition;
}

// One line as shown: with chords, a chord-and-lyric row (average of the
// first few); without, one line of text.
function getScrollLineHeight() {
  const rows = [...songContent.querySelectorAll(".chord-row")].slice(0, 20);
  const heights = rows.map((row) => row.getBoundingClientRect().height).filter((height) => height > 0);
  if (heights.length) {
    return heights.reduce((total, height) => total + height, 0) / heights.length;
  }

  const line = songContent.querySelector(".user-section-body");
  if (!line) {
    return 0;
  }

  const styles = window.getComputedStyle(line);
  const lineHeight = Number.parseFloat(styles.lineHeight);
  return Number.isFinite(lineHeight) ? lineHeight : Number.parseFloat(styles.fontSize) * 1.8;
}

function animateSongScroll(timestamp) {
  if (lastScrollTimestamp !== null && scrollSpeed > 0) {
    const elapsedSeconds = Math.min((timestamp - lastScrollTimestamp) / 1000, 0.25);
    const maxScroll = Math.max(0, songContent.scrollHeight - songContent.clientHeight);
    if (maxScroll > 0 && songContent.scrollTop < maxScroll) {
      if (Math.abs(songContent.scrollTop - scrollPosition) > 1) {
        scrollPosition = songContent.scrollTop;
      }
      const pixelsPerSecond = (getScrollLineHeight() * scrollSpeed) / 60;
      scrollPosition = Math.min(maxScroll, scrollPosition + pixelsPerSecond * elapsedSeconds);
      songContent.scrollTop = scrollPosition;
    }
  }

  lastScrollTimestamp = timestamp;
  window.requestAnimationFrame(animateSongScroll);
}

function setStatus(text) {
  connectionStatus.textContent = text;
}

function setPickStatus(text, isError = false) {
  pickPanelStatus.textContent = text;
  pickPanelStatus.hidden = !text;
  pickPanelStatus.classList.toggle("pill-error", isError);
}

function isSongAlreadyPicked(songId) {
  return setList.some((entry) => entry.songId === songId);
}

function getFilteredPickSongs() {
  const query = (pickSongSearch.value || "").trim().toLowerCase();
  if (!query) {
    return eligiblePickSongs;
  }

  return eligiblePickSongs.filter((song) => {
    const haystack = `${song.title} ${song.authors || ""}`.toLowerCase();
    return haystack.includes(query);
  });
}

// Tapping a song in the suggest list shows its first verse and chorus under
// it. Each song is fetched on the first tap and kept for later taps.
let expandedPickSongId = null;
const pickPreviews = new Map(); // song id -> { status: "loading" | "ready" | "error", parts }

function isVerseId(id) {
  return /^(V|\d)/i.test(id);
}

// The first verse and the chorus (in that order), lyrics only. Zipper
// songs are built first so the first verse has its fill-in.
function buildPickPreview(rawSong) {
  const song = window.SongZipper.expandSong(rawSong);
  const order = (song.sectionOrder || []).filter((id) => song.sections?.[id]);
  const verseId = order.find(isVerseId);
  const chorusId = order.find((id) => /^C/i.test(id));
  const ids = [verseId, chorusId].filter(Boolean);
  if (ids.length === 0 && order.length) ids.push(order[0]);
  return ids.map((id) => ({
    label: formatSectionLabel({ id, ...song.sections[id] }),
    text: toLyricsOnly(String(song.sections[id].content || "")),
  }));
}

async function loadPickPreview(songId) {
  pickPreviews.set(songId, { status: "loading" });
  try {
    const response = await fetch(`/api/songs/${encodeURIComponent(songId)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load the song.");
    pickPreviews.set(songId, { status: "ready", parts: buildPickPreview(data.song) });
  } catch {
    pickPreviews.set(songId, { status: "error" });
  }
  if (expandedPickSongId === songId) {
    renderPickSongList();
    scrollOpenPickToTop();
  }
}

function togglePickPreview(songId) {
  expandedPickSongId = expandedPickSongId === songId ? null : songId;
  const preview = pickPreviews.get(songId);
  if (expandedPickSongId === songId && (!preview || preview.status === "error")) {
    loadPickPreview(songId);
  }
  renderPickSongList();
  if (expandedPickSongId === songId) scrollOpenPickToTop();
}

// Bring the opened song to the top of the list so its words are in view.
function scrollOpenPickToTop() {
  const openItem = pickSongList.querySelector(".user-pick-item-open");
  if (!openItem) return;
  pickSongList.scrollTop += openItem.getBoundingClientRect().top - pickSongList.getBoundingClientRect().top;
}

// The open song closes once it has been scrolled entirely out of sight, so
// it can be scrolled up and down while it is read.
function closePickPreviewOnScroll() {
  if (expandedPickSongId === null) return;
  const openItem = pickSongList.querySelector(".user-pick-item-open");
  if (openItem) {
    const list = pickSongList.getBoundingClientRect();
    const item = openItem.getBoundingClientRect();
    if (item.bottom > list.top && item.top < list.bottom) return;
  }

  // Keep the song at the top of the view in place while the open one
  // above it shrinks.
  const listTop = pickSongList.getBoundingClientRect().top;
  const anchor = [...pickSongList.querySelectorAll(".user-pick-item")].find(
    (item) => item.getBoundingClientRect().bottom > listTop,
  );
  const anchorId = anchor?.dataset.songId;
  const anchorOffset = anchor ? anchor.getBoundingClientRect().top - listTop : 0;
  expandedPickSongId = null;
  renderPickSongList();
  const sameItem = anchorId && pickSongList.querySelector(`.user-pick-item[data-song-id="${CSS.escape(anchorId)}"]`);
  if (sameItem) {
    pickSongList.scrollTop += sameItem.getBoundingClientRect().top - pickSongList.getBoundingClientRect().top - anchorOffset;
  }
}

pickSongList.addEventListener("scroll", closePickPreviewOnScroll, { passive: true });

function renderPickPreview(songId) {
  const box = document.createElement("div");
  box.className = "user-pick-preview";
  box.id = `pick-preview-${songId}`;
  const preview = pickPreviews.get(songId);
  if (!preview || preview.status === "loading") {
    box.classList.add("muted");
    box.textContent = "Loading...";
  } else if (preview.status === "error") {
    box.classList.add("muted");
    box.textContent = "Couldn't load this song. Tap the title to try again.";
  } else {
    for (const part of preview.parts) {
      const heading = document.createElement("p");
      heading.className = "user-pick-preview-label";
      heading.textContent = part.label;
      const text = document.createElement("p");
      text.className = "user-pick-preview-text";
      text.textContent = part.text;
      box.append(heading, text);
    }
  }
  return box;
}

function renderPickSongList() {
  // Keep the list where it was scrolled when it is redrawn.
  const listScroll = pickSongList.scrollTop;
  pickSongList.innerHTML = "";
  const visibleSongs = getFilteredPickSongs();

  if (eligiblePickSongs.length === 0) {
    const emptyState = document.createElement("p");
    emptyState.className = "muted";
    emptyState.textContent = "No audience-ready songs are available right now.";
    pickSongList.append(emptyState);
    return;
  }

  if (visibleSongs.length === 0) {
    const emptyState = document.createElement("p");
    emptyState.className = "muted";
    emptyState.textContent = "No songs match that search.";
    pickSongList.append(emptyState);
    return;
  }

  visibleSongs.forEach((song) => {
    const item = document.createElement("div");
    item.className = "user-pick-item";
    item.dataset.songId = String(song.id);

    const expanded = expandedPickSongId === song.id;
    const meta = document.createElement("button");
    meta.type = "button";
    meta.className = "user-pick-meta";
    meta.setAttribute("aria-expanded", String(expanded));
    meta.setAttribute("aria-controls", `pick-preview-${song.id}`);
    meta.title = expanded ? "Hide the words" : "Show the first verse and chorus";
    meta.addEventListener("click", () => togglePickPreview(song.id));

    const title = document.createElement("strong");
    title.textContent = song.title;
    meta.append(title);

    if (song.authors) {
      const authors = document.createElement("span");
      authors.className = "muted";
      authors.textContent = song.authors;
      meta.append(authors);
    }

    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button-secondary";

    if (isSongAlreadyPicked(song.id)) {
      button.textContent = "In set list";
      button.disabled = true;
    } else {
      button.textContent = "Suggest";
      button.disabled = isSubmittingPick;
      button.addEventListener("click", () => {
        suggestSong(song.id);
      });
    }

    item.append(meta, button);
    if (expanded) {
      item.classList.add("user-pick-item-open");
      item.append(renderPickPreview(song.id));
    }
    pickSongList.append(item);
  });
  pickSongList.scrollTop = listScroll;
}

function applyPickPayload(payload) {
  setList = Array.isArray(payload?.setList) ? payload.setList : setList;
  eligiblePickSongs = Array.isArray(payload?.eligibleSongs) ? payload.eligibleSongs : eligiblePickSongs;
  renderPickSongList();
}

async function loadPickableSongs() {
  const response = await fetch("/api/user-song-picks");
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Unable to load songs.");
  }

  applyPickPayload(data);
  setPickStatus(eligiblePickSongs.length > 0 ? "" : "No audience-ready songs");
}

async function suggestSong(songId) {
  isSubmittingPick = true;
  setPickStatus("Adding your song...");
  renderPickSongList();

  try {
    const response = await fetch("/api/user-song-picks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ songId }),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Unable to add song.");
    }

    applyPickPayload(data);
    setPickStatus("Song added to the set list");
  } catch (error) {
    setPickStatus(error.message, true);
  } finally {
    isSubmittingPick = false;
    renderPickSongList();
  }
}

showChordsToggle.checked = window.localStorage.getItem(STORAGE_KEY) === "true";

showChordsToggle.addEventListener("change", () => {
  window.localStorage.setItem(STORAGE_KEY, String(showChordsToggle.checked));
  if (currentSong && currentSection) {
    renderSong(currentSong, currentSection);
  }
  renderViewKeySelect();
});

viewKeySelect.addEventListener("change", () => {
  if (!liveSong) return;
  viewKey = viewKeySelect.value || null;
  viewKeySongId = String(liveSong.id);
  const maxScroll = songContent.scrollHeight - songContent.clientHeight;
  const ratio = maxScroll > 0 ? songContent.scrollTop / maxScroll : 0;
  renderLiveSong();
  const nextMax = songContent.scrollHeight - songContent.clientHeight;
  songContent.scrollTop = ratio * Math.max(0, nextMax);
});

// Full screen hides the browser's bars. Browsers only allow it from a tap,
// and iPhone Safari does not allow it for pages at all, so the option is
// hidden there (Add to Home Screen gives the same result on iPhone).
const fullscreenOption = document.getElementById("fullscreen-option");
const fullscreenToggle = document.getElementById("fullscreen-toggle");
const root = document.documentElement;

function getFullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function syncFullscreenToggle() {
  fullscreenToggle.checked = Boolean(getFullscreenElement());
}

if (document.fullscreenEnabled || document.webkitFullscreenEnabled) {
  fullscreenOption.hidden = false;
  fullscreenToggle.addEventListener("change", async () => {
    try {
      if (fullscreenToggle.checked) {
        await (root.requestFullscreen ? root.requestFullscreen() : root.webkitRequestFullscreen());
        window.appMenu?.close();
      } else if (getFullscreenElement()) {
        await (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen());
      }
    } catch {
      // The browser refused; show the real state.
    }
    syncFullscreenToggle();
  });
  document.addEventListener("fullscreenchange", syncFullscreenToggle);
  document.addEventListener("webkitfullscreenchange", syncFullscreenToggle);
}

window.addEventListener("resize", () => {
  if (currentSong && currentSection && !getShowChords()) {
    updateChordlessLayout();
  }
});

pickSongSearch.addEventListener("input", () => {
  renderPickSongList();
});

function connect() {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${protocol}://${window.location.host}`);

  socket.addEventListener("open", () => {
    setStatus("Live");
    socket.send(JSON.stringify({ type: "register", role: "user" }));
  });

  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "state") {
      if (Array.isArray(message.payload.setList)) {
        setList = message.payload.setList;
        renderPickSongList();
      }
      playKey = message.payload.playKey ?? null;
      liveSong = message.payload.currentSong;
      liveSection = message.payload.currentSection;
      liveSectionIndex = message.payload.currentSectionIndex;
      if (liveSong && String(liveSong.id) !== viewKeySongId) {
        viewKey = null;
        viewKeySongId = null;
      }
      renderLiveSong();
      setScrollSpeed(message.payload.scrollSpeed);
      applyScroll(message.payload.scrollRatio);
    }

    if (message.type === "scroll" && scrollSpeed > 0) {
      applyScroll(message.payload.scrollRatio);
    }

    if (message.type === "scroll-speed") {
      setScrollSpeed(message.payload.scrollSpeed);
    }

    if (message.type === "setlist") {
      applyPickPayload({
        setList: message.payload.setList,
        eligibleSongs: message.payload.eligibleSongs?.filter(
          (song) => Boolean(song?.audit?.initial) && Boolean(song?.audit?.chordPlay),
        ),
      });
    }
  });

  socket.addEventListener("close", () => {
    setStatus("Reconnecting...");
    window.setTimeout(connect, 1000);
  });
}

loadPickableSongs().catch((error) => {
  setPickStatus(error.message, true);
});

connect();
window.requestAnimationFrame(animateSongScroll);
