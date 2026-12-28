const songSelect = document.getElementById("song-select");
const songTitle = document.getElementById("song-title");
const songMeta = document.getElementById("song-meta");
const songContent = document.getElementById("song-content");
const scrollSpeedValue = document.getElementById("scroll-speed-value");
const nextSongLabel = document.getElementById("next-song-label");
const addCurrentSongButton = document.getElementById("add-current-song-button");
const setlistGenerateButton = document.getElementById("setlist-generate-button");
const setlistClearButton = document.getElementById("setlist-clear-button");
const setlistPerformingToggle = document.getElementById("setlist-performing-toggle");
const setlistStopPerformingButton = document.getElementById("setlist-stop-performing-button");
const setlistStatus = document.getElementById("setlist-status");
const setlistList = document.getElementById("setlist-list");
const ccliLogStatus = document.getElementById("ccli-log-status");
const ccliLogList = document.getElementById("ccli-log-list");
const copyCcliLogButton = document.getElementById("copy-ccli-log-button");
const clearCcliLogButton = document.getElementById("clear-ccli-log-button");
const leaderCount = document.getElementById("leader-count");
const userCount = document.getElementById("user-count");
const editModeButton = document.getElementById("edit-mode-button");
const songLockedToggle = document.getElementById("song-locked-toggle");
const songFilter = document.getElementById("song-filter");
const songPicker = document.getElementById("song-picker");
const songLockError = document.getElementById("song-lock-error");
const leaderAlert = document.getElementById("leader-alert");
const leaderEditPanel = document.getElementById("leader-edit-panel");
const editStatus = document.getElementById("edit-status");
const closeEditPanelButton = document.getElementById("close-edit-panel-button");
const leaderEditActions = document.getElementById("leader-edit-actions");
const newChordInput = document.getElementById("new-chord-input");
const songKeySelect = document.getElementById("song-key-select");
const playKeySelect = document.getElementById("play-key-select");
const editPlayKeySelect = document.getElementById("edit-play-key-select");
const savePlayKeyButton = document.getElementById("save-play-key-button");
const copyChordsSourceSelect = document.getElementById("copy-chords-source-select");
const copyChordsButton = document.getElementById("copy-chords-button");
const chordRowKey = document.getElementById("chord-row-key");
const chordRowCommon = document.getElementById("chord-row-common");
const chordRowChange = document.getElementById("chord-row-change");
const chordRowBass = document.getElementById("chord-row-bass");
const chordOther = document.getElementById("chord-other");
const insertChordButton = document.getElementById("insert-chord-button");
const deleteChordButton = document.getElementById("delete-chord-button");
const saveChordsButton = document.getElementById("save-chords-button");
const resetChordsButton = document.getElementById("reset-chords-button");
const songStage = document.querySelector(".song-stage");

let socket;
// Scroll speeds are in lines a minute: one chord-and-lyric line as shown.
const DEFAULT_SCROLL_SPEED = 10;
// Paused until Down is pressed (or the server says the song is scrolling).
let scrollSpeed = 0;
let lastScrollTimestamp = null;
let lastScrollBroadcastTimestamp = 0;
let scrollPosition = 0;
let selectedSongId = null;
let currentSong = null;
let currentSection = null;
// Temporary key the live song is played in (from the server; null = as written).
let playKey = null;
let isTransposing = false;
let currentSectionIndex = 0;
let currentSectionPartIndex = 0;
let isSaving = false;
let draftSectionKey = null;
let draftSectionLines = null;
let draftDirty = false;
const draftSections = new Map();
let dragState = null;
let measuredCharacterWidth = null;
let selectedChord = null;
let insertMode = false;
// The picker chord waiting to be placed; insertMode is true while one is set.
let armedChord = null;
let showBassNotes = false;
let isSavingKey = false;
let isUpdatingLock = false;
let editModeEnabled = false;
let setList = [];
let eligibleSetlistSongs = [];
let isSavingSetlist = false;
let performanceLog = null;
let isUpdatingPerformance = false;
let draggedSetlistSongId = null;
let suppressSetlistClickSongId = null;
const MAX_LEADER_SECTION_LINES = 6;
const MIN_SWIPE_DISTANCE = 48;
const MAX_SWIPE_OFF_AXIS = 42;
const SCROLL_SPEED_STEP = 2;
const MAX_SCROLL_SPEED = 60;
// Down arrow: tap to start (or go faster), hold to stop, double tap to jump
// ahead a few lines and carry on one step faster.
const DOWN_HOLD_MS = 500;
const DOUBLE_TAP_MS = 350;
const QUICK_SCROLL_LINES = 4;
const QUICK_SCROLL_MS = 600;
// Speed to start again at after a stop: the last speed used on this song.
let resumeScrollSpeed = DEFAULT_SCROLL_SPEED;
let downKeyPress = null;
let lastDownTap = null;
let quickScroll = null;
let quickScrollEndedAt = 0;
// Left arrow: stop; when stopped, back to the top of the song; when stopped
// at the top, the previous song.
let swipeState = null;

const SIGN_IN_EXPIRED = "Your sign-in has expired. Reload the page to sign in again.";

// Reads a JSON reply. A refused sign-in, or a reply that is not JSON (an
// error page), becomes a readable error instead of a parse failure.
async function readResponse(response) {
  if (response.status === 401) {
    throw new Error(SIGN_IN_EXPIRED);
  }
  try {
    return await response.json();
  } catch {
    if (!response.ok) {
      throw new Error(`The server refused the request (${response.status}).`);
    }
    throw new Error("The server sent an unreadable reply.");
  }
}

function showLeaderAlert(message) {
  leaderAlert.textContent = message || "";
  leaderAlert.hidden = !message;
}

function getSongStatusColor(song) {
  if (!song?.audit?.initial) {
    return "#9c3d27";
  }

  if (!song?.audit?.chordPlay) {
    return "#2455b5";
  }

  return "#2a2118";
}

function isSongLocked(song = currentSong) {
  return Boolean(song?.audit?.chordPlay);
}

function setSetlistStatus(message, isError = false) {
  setlistStatus.textContent = message;
  setlistStatus.classList.toggle("pill-error", isError);
}

function setCcliLogStatus(message, isError = false) {
  ccliLogStatus.textContent = message;
  ccliLogStatus.classList.toggle("pill-error", isError);
}

function getActiveSetlistIndex(songId = currentSong?.id) {
  return setList.findIndex((entry) => entry.songId === songId);
}

function updateSetlistControls() {
  const hasEligibleSongs = eligibleSetlistSongs.length > 0;
  const currentSongId = currentSong?.id;
  const currentSongEligible = eligibleSetlistSongs.some((song) => song.id === currentSongId);
  const alreadyIncluded = setList.some((entry) => entry.songId === currentSongId);

  addCurrentSongButton.disabled =
    isSavingSetlist || !currentSongEligible || !Number.isInteger(currentSongId) || alreadyIncluded;
  setlistGenerateButton.disabled = isSavingSetlist || !hasEligibleSongs;
  setlistClearButton.disabled = isSavingSetlist || setList.length === 0;
  setlistPerformingToggle.disabled = isSavingSetlist || isUpdatingPerformance || !currentSong;
  setlistStopPerformingButton.disabled = isUpdatingPerformance;
  copyCcliLogButton.disabled = isUpdatingPerformance || !performanceLog || performanceLog.songs.length === 0;
  clearCcliLogButton.disabled = isUpdatingPerformance || !performanceLog;
}

function isPerformingMode() {
  return Boolean(performanceLog?.active);
}

function applyPerformingMode() {
  const active = isPerformingMode();
  setlistPerformingToggle.checked = active;
  // Performing hides the set-list controls, so this is the way back out.
  setlistStopPerformingButton.hidden = !active;
  document.body.classList.toggle("performing-mode", active);
  renderNextSong();
}

function getNextSetlistSongId(currentSongId = currentSong?.id) {
  const activeIndex = getActiveSetlistIndex(currentSongId);
  if (activeIndex < 0 || activeIndex >= setList.length - 1) {
    return null;
  }

  return setList[activeIndex + 1]?.songId ?? null;
}

function getPreviousSetlistSongId(currentSongId = currentSong?.id) {
  const activeIndex = getActiveSetlistIndex(currentSongId);
  if (activeIndex <= 0) {
    return null;
  }

  return setList[activeIndex - 1]?.songId ?? null;
}

function renderNextSong() {
  if (!isSetlistNavigationActive()) {
    nextSongLabel.hidden = true;
    return;
  }

  const activeIndex = getActiveSetlistIndex();
  const next = activeIndex < 0 ? setList[0] : setList[activeIndex + 1];
  nextSongLabel.textContent = next ? `Next: ${next.title}` : "Last song in the set";
  nextSongLabel.hidden = false;
}

function goLiveToSong(songId) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    return;
  }

  const normalizedSongId = String(songId);
  songSelect.value = normalizedSongId;
  syncSongSelectColor(normalizedSongId);
  selectLiveSong(normalizedSongId);
}

function selectLiveSong(songId) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    return;
  }

  setScrollSpeed(0);
  lastScrollTimestamp = null;
  socket.send(JSON.stringify({ type: "set-scroll-speed", scrollSpeed: 0 }));
  socket.send(JSON.stringify({ type: "set-song", songId: String(songId) }));
}

function syncSongSelectColor(songId = songSelect.value) {
  const song = currentSong && String(currentSong.id) === String(songId) ? currentSong : null;
  const selectedSong = song || Array.from(songSelect.options).find((option) => option.value === String(songId));
  songSelect.style.color = selectedSong?.dataset?.color || getSongStatusColor(song);
  if (song) {
    // The live song's lock may have just changed; recolour its entry.
    const item = songPicker.querySelector(`[data-song-id="${CSS.escape(String(song.id))}"]`);
    if (item) item.style.color = getSongStatusColor(song);
  }
  markPickedSong(songId);
}

function markPickedSong(songId) {
  for (const item of songPicker.children) {
    const selected = item.dataset.songId === String(songId);
    item.setAttribute("aria-selected", String(selected));
  }
}

// Scroll the song list (not the whole menu) so the live song is in view.
function scrollPickedSongIntoView() {
  const item = songPicker.querySelector('[aria-selected="true"]');
  if (!item || item.hidden) return;
  songPicker.scrollTop = item.offsetTop - (songPicker.clientHeight - item.offsetHeight) / 2;
}

function filterSongPicker() {
  const query = songFilter.value.trim().toLowerCase();
  for (const item of songPicker.children) {
    item.hidden = Boolean(query) && !item.textContent.toLowerCase().includes(query);
  }
}

function disableEditMode() {
  if (!editModeEnabled) {
    return;
  }

  editModeEnabled = false;
  disarmChord();
  clearSelectedChord();
  cancelDrag();
}

function enableEditMode() {
  if (editModeEnabled || isSongLocked() || !currentSong) {
    syncEditPanel();
    return;
  }

  editModeEnabled = true;
  ensureDraftForCurrentSection();
  disarmChord();
  clearSelectedChord();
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

  const writtenKey = song && window.SongChords?.songKey(song);
  if (playKey && writtenKey && song?.id === currentSong?.id) {
    parts.push(`Key ${playKey} (written in ${writtenKey})`);
  }

  return parts.join(" • ");
}

// The song as everyone is playing it: chords moved into the temporary key.
// Chord editing always works on the song as written.
function getPlaySong(song) {
  return playKey && window.SongChords ? window.SongChords.transposeSong(song, playKey) : song;
}

// Both key menus (the menu's and the chord editor's) list the twelve keys of
// the song's kind with their distance from the written key.
function renderPlayKeySelects() {
  const writtenKey = currentSong && window.SongChords ? window.SongChords.songKey(currentSong) : null;
  for (const select of [playKeySelect, editPlayKeySelect]) {
    const signature = `${writtenKey}`;
    if (select.dataset.for !== signature) {
      if (!writtenKey) {
        select.replaceChildren(new Option("No chords", ""));
      } else {
        const options = window.SongChords.transposeChoices(writtenKey)
          .sort((a, b) => a.semitones - b.semitones)
          .map(({ key, semitones }) =>
            semitones === 0
              ? new Option(`${key} (written)`, "")
              : new Option(`${key} ${semitones > 0 ? "+" : "−"}${Math.abs(semitones)}`, key));
        select.replaceChildren(...options);
      }
      select.dataset.for = signature;
    }
    select.value = playKey && writtenKey ? playKey : "";
    select.disabled = !writtenKey || isTransposing || !socket || socket.readyState !== WebSocket.OPEN;
  }
  updatePlayKeyButton();
}

function updatePlayKeyButton() {
  const locked = isSongLocked();
  savePlayKeyButton.textContent = playKey ? `Save in ${playKey}` : "Save in key";
  savePlayKeyButton.title = playKey
    ? `Rewrite the song's chords in ${playKey} and keep that key`
    : "Choose a key under Play in first";
  savePlayKeyButton.disabled =
    !playKey || !isEditModeEnabled() || locked || isSaving || isTransposing || hasUnsavedChords();
}

// A section's chord lines as the editor holds them: the unsaved draft if
// there is one, otherwise the saved content.
function getSectionDraftLines(sectionId, song = currentSong) {
  const draft = draftSections.get(`${song?.id}:${sectionId}`);
  return draft ? draft.lines : parseChordContent(song?.sections?.[sectionId]?.content);
}

function sectionType(sectionId) {
  const id = String(sectionId).replace(/-\d+$/, "");
  return /^\d+$/.test(id) ? "V" : id.replace(/\d+$/, "").toUpperCase();
}

// "Chords from": the song's other sections that have chords. Starts on the
// nearest earlier section of the same kind (Verse 1 when on Verse 2).
function renderCopySourceSelect() {
  const enabled = isEditModeEnabled();
  const currentId = currentSection?.id;
  const ids = currentSong?.sections
    ? [...new Set([...(currentSong.sectionOrder || []), ...Object.keys(currentSong.sections)])]
        .filter((id) => id !== currentId && currentSong.sections[id])
        .filter((id) => getSectionDraftLines(id).some((line) => line.chords.length))
    : [];
  const signature = `${currentSong?.id}:${currentId}:${ids.join(",")}`;
  if (copyChordsSourceSelect.dataset.for !== signature) {
    const previous = copyChordsSourceSelect.dataset.for?.split(":").slice(0, 2).join(":") ===
      `${currentSong?.id}:${currentId}` ? copyChordsSourceSelect.value : "";
    copyChordsSourceSelect.replaceChildren(
      ...(ids.length
        ? ids.map((id) => new Option(formatSectionLabel({ id, ...currentSong.sections[id] }), id))
        : [new Option("No other chords", "")]),
    );
    const order = currentSong?.sectionOrder || [];
    const here = order.indexOf(currentId);
    const sameKind = ids.filter((id) => currentId && sectionType(id) === sectionType(currentId));
    const earlier = sameKind.filter((id) => order.indexOf(id) < here);
    const preferred = ids.includes(previous) ? previous : earlier.at(-1) || sameKind[0] || ids[0] || "";
    copyChordsSourceSelect.value = preferred;
    copyChordsSourceSelect.dataset.for = signature;
  }
  const blocked = !enabled || isSaving || isTransposing || isSongLocked() || !currentSection || isZipRepeat();
  copyChordsSourceSelect.disabled = blocked || !ids.length;
  copyChordsButton.disabled = blocked || !copyChordsSourceSelect.value;
}

// Replace this section's chords with another section's, word for word. The
// result is an unsaved draft: drag to adjust, Save to keep, Reset to undo.
function copyChordsFromSection(sourceId) {
  if (!sourceId || !currentSection || !isEditModeEnabled() || isSongLocked() || isZipRepeat()) return;
  ensureDraftForCurrentSection();
  if (!draftSectionLines) return;
  const { lines, copied, dropped } = window.SongChords.copyChordsByWord(
    getSectionDraftLines(sourceId),
    draftSectionLines,
  );
  draftSectionLines = lines;
  setDraftDirty(true);
  disarmChord();
  clearSelectedChord();
  renderSong(currentSong, currentSection);
  const from = formatSectionLabel({ id: sourceId, ...currentSong.sections[sourceId] });
  const extra = dropped ? `; ${dropped} had no line here` : "";
  setEditStatus(`Copied ${copied} chord${copied === 1 ? "" : "s"} from ${from}${extra}. Drag to adjust, Save to keep`);
}

function sendPlayKey(key) {
  if (!currentSong || socket?.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify({ type: "set-play-key", key: key || null, songId: String(currentSong.id) }));
}

// Rewrite every chord in the temporary key and save it as the song's key.
async function saveSongInPlayKey() {
  if (!currentSong || !playKey || hasUnsavedChords()) return;
  const key = playKey;
  isTransposing = true;
  updateEditControls();
  setEditStatus(`Moving the song to ${key}...`);
  try {
    const response = await fetch(`/api/songs/${currentSong.id}/transpose`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
    });
    const data = await readResponse(response);
    if (!response.ok) {
      throw new Error(data.error || "Unable to move the song to another key.");
    }
    // The server's state update may arrive before or after this reply, so
    // redraw from the saved song here as well.
    playKey = null;
    const saved = window.SongZipper.expandSong(data.song);
    currentSong = saved;
    clearDraftsForSong(saved.id);
    currentSection = getSectionById(saved, currentSection?.id) || resolveSection(saved, null, currentSectionIndex);
    resetDraft(currentSection?.content || "");
    disarmChord();
    clearSelectedChord();
    renderSong(saved, currentSection);
    setEditStatus(`Saved in ${key}`);
  } catch (error) {
    setEditStatus(error instanceof TypeError ? "SongTime could not be reached; the song was not changed" : error.message, true);
  } finally {
    isTransposing = false;
    renderPlayKeySelects();
    updateEditControls();
  }
}

function getCurrentSectionKey(song = currentSong, section = currentSection) {
  if (!song || !section) {
    return null;
  }

  return `${song.id}:${section.id}`;
}

function getSectionById(song, sectionId) {
  if (!song || !sectionId || !song.sections?.[sectionId]) {
    return null;
  }

  return {
    id: sectionId,
    ...song.sections[sectionId],
  };
}

function getNextSection(song, sectionIndex = currentSectionIndex) {
  if (!song?.sectionOrder?.length) {
    return null;
  }

  const nextSectionId = song.sectionOrder[sectionIndex + 1];
  return getSectionById(song, nextSectionId);
}

function parseChordLine(line) {
  const chords = [];
  const pattern = /\[([^[\]]+)\]/g;
  let lyricLine = "";
  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(line)) !== null) {
    lyricLine += line.slice(lastIndex, match.index);
    chords.push({
      text: match[1],
      position: lyricLine.length,
      order: chords.length,
    });
    lastIndex = pattern.lastIndex;
  }

  lyricLine += line.slice(lastIndex);

  return {
    lyrics: lyricLine,
    chords,
  };
}

function parseChordContent(content) {
  return String(content || "").split("\n").map(parseChordLine);
}

function splitSectionLines(lines, maxLines = MAX_LEADER_SECTION_LINES) {
  const safeLines = Array.isArray(lines) ? lines : [];
  const limit = Math.max(1, maxLines);
  const partCount = Math.max(1, Math.ceil(safeLines.length / limit));
  const baseSize = Math.floor(safeLines.length / partCount);
  const remainder = safeLines.length % partCount;
  const parts = [];
  let startIndex = 0;

  for (let index = 0; index < partCount; index += 1) {
    const size = baseSize + (index < remainder ? 1 : 0);
    parts.push({
      startIndex,
      lines: safeLines.slice(startIndex, startIndex + size),
    });
    startIndex += size;
  }

  if (parts.length === 0) {
    parts.push({
      startIndex: 0,
      lines: [],
    });
  }

  return parts;
}

function formatSectionPartLabel(label, partNumber, totalParts) {
  if (totalParts <= 1) {
    return label;
  }

  return `${label} Part ${partNumber}`;
}

function getRenderedSectionLines(song, section, selected = false) {
  const sectionKey = getCurrentSectionKey(song, section);
  if (selected && draftSectionKey === sectionKey) {
    return draftSectionLines;
  }

  return parseChordContent(section?.content || "");
}

function getSectionParts(section, song = currentSong, { selected = false } = {}) {
  return splitSectionLines(getRenderedSectionLines(song, section, selected));
}

function clampSectionPartIndex(section = currentSection, song = currentSong) {
  const sectionParts = getSectionParts(section, song);
  currentSectionPartIndex = Math.max(0, Math.min(currentSectionPartIndex, sectionParts.length - 1));
  return sectionParts;
}

function getCurrentSectionPart(section = currentSection, song = currentSong) {
  const sectionParts = clampSectionPartIndex(section, song);
  return {
    sectionParts,
    currentPart: sectionParts[currentSectionPartIndex] || sectionParts[0],
  };
}

function getAdjacentSectionPart(song, sectionIndex, partIndex, direction) {
  if (!song?.sectionOrder?.length) {
    return null;
  }

  const step = direction >= 0 ? 1 : -1;
  let targetSectionIndex = sectionIndex;
  let targetPartIndex = partIndex + step;

  while (targetSectionIndex >= 0 && targetSectionIndex < song.sectionOrder.length) {
    const targetSection = getSectionById(song, song.sectionOrder[targetSectionIndex]);
    if (!targetSection) {
      return null;
    }

    const sectionParts = getSectionParts(targetSection, song);
    if (targetPartIndex >= 0 && targetPartIndex < sectionParts.length) {
      return {
        section: targetSection,
        sectionIndex: targetSectionIndex,
        partIndex: targetPartIndex,
        part: sectionParts[targetPartIndex],
        partCount: sectionParts.length,
      };
    }

    targetSectionIndex += step;
    if (step > 0) {
      targetPartIndex = 0;
    } else {
      if (targetSectionIndex < 0) {
        break;
      }
      const previousSection = getSectionById(song, song.sectionOrder[targetSectionIndex]);
      const previousParts = getSectionParts(previousSection, song);
      targetPartIndex = previousParts.length - 1;
    }
  }

  return null;
}

function serializeChordLine(line) {
  const lyrics = line?.lyrics || "";
  const chords = Array.isArray(line?.chords) ? [...line.chords] : [];
  const normalized = chords
    .map((chord, index) => ({
      text: chord.text,
      position: Math.max(0, Math.min(lyrics.length, Number(chord.position) || 0)),
      order: chord.order ?? index,
    }))
    .sort((left, right) => left.position - right.position || left.order - right.order);

  let result = "";
  let cursor = 0;

  for (const chord of normalized) {
    result += lyrics.slice(cursor, chord.position);
    result += `[${chord.text}]`;
    cursor = chord.position;
  }

  result += lyrics.slice(cursor);
  return result;
}

function serializeChordContent(lines) {
  return (lines || []).map(serializeChordLine).join("\n");
}

function getCharacterWidth() {
  if (measuredCharacterWidth) {
    return measuredCharacterWidth;
  }

  const probe = document.createElement("span");
  probe.textContent = "0000000000";
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.whiteSpace = "pre";
  probe.style.font = window.getComputedStyle(songContent).font;
  songContent.append(probe);
  measuredCharacterWidth = probe.getBoundingClientRect().width / 10 || 10;
  probe.remove();
  return measuredCharacterWidth;
}

function invalidateCharacterWidth() {
  measuredCharacterWidth = null;
}

function resetDraft(content = currentSection?.content || "", song = currentSong, section = currentSection) {
  draftSectionKey = getCurrentSectionKey(song, section);
  draftSectionLines = parseChordContent(content);
  draftDirty = false;
  if (draftSectionKey) {
    draftSections.set(draftSectionKey, {
      lines: draftSectionLines,
      dirty: false,
    });
  }
}

function ensureDraftForCurrentSection() {
  const currentKey = getCurrentSectionKey();
  if (!currentKey) {
    draftSectionKey = null;
    draftSectionLines = null;
    draftDirty = false;
    return;
  }

  if (draftSectionKey === currentKey && draftSectionLines) {
    return;
  }

  const existingDraft = draftSections.get(currentKey);
  if (existingDraft) {
    draftSectionKey = currentKey;
    draftSectionLines = existingDraft.lines;
    draftDirty = existingDraft.dirty;
    return;
  }

  resetDraft();
}

function setDraftDirty(nextDirty) {
  draftDirty = nextDirty;
  if (draftSectionKey && draftSectionLines) {
    draftSections.set(draftSectionKey, {
      lines: draftSectionLines,
      dirty: nextDirty,
    });
  }
}

// Sections of the song with unsaved chord changes: [sectionId, lines].
function getDirtyDrafts(song = currentSong) {
  if (!song) return [];
  const dirty = [];
  for (const [key, draft] of draftSections) {
    const [songId, ...rest] = key.split(":");
    if (songId === String(song.id) && draft.dirty) dirty.push([rest.join(":"), draft.lines]);
  }
  return dirty;
}

function hasUnsavedChords(song = currentSong) {
  return getDirtyDrafts(song).length > 0;
}

function clearDraftsForSong(songId = currentSong?.id) {
  if (!songId) {
    draftSections.clear();
    return;
  }

  for (const key of draftSections.keys()) {
    if (key.startsWith(`${songId}:`)) {
      draftSections.delete(key);
    }
  }
}

function setCurrentSectionById(sectionId) {
  const section = getSectionById(currentSong, sectionId);
  if (!section) {
    return;
  }

  currentSection = section;
  currentSectionIndex = Math.max(0, currentSong.sectionOrder.indexOf(sectionId));
  currentSectionPartIndex = 0;
  ensureDraftForCurrentSection();
  // An armed chord stays armed, so the same chord can be placed in the next section.
  clearSelectedChord();
}

function setEditStatus(message, isError = false) {
  editStatus.textContent = message;
  editStatus.classList.toggle("pill-error", isError);
}

function clearSelectedChord() {
  selectedChord = null;
}

function findChordIndex(lineIndex, chordOrder) {
  return draftSectionLines?.[lineIndex]?.chords.findIndex((chord) => chord.order === chordOrder) ?? -1;
}

function getRenderedChords(line) {
  const visibleLyricsLength = (line?.lyrics || "").replace(/\s+$/u, "").length;
  let trailingCursor = visibleLyricsLength;

  return [...(line?.chords || [])]
    .sort((left, right) => left.position - right.position || left.order - right.order)
    .map((chord) => {
      let renderPosition = chord.position;

      // Keep end-of-line chords from stacking on top of each other when the lyric
      // text has already ended and the stored spacing is narrower than the label width.
      if (renderPosition >= visibleLyricsLength) {
        renderPosition = Math.max(renderPosition, trailingCursor);
        trailingCursor = renderPosition + chord.text.length + 1;
      }

      return {
        ...chord,
        renderPosition,
      };
    });
}

function getNextChordOrder(line) {
  if (!line?.chords?.length) {
    return 0;
  }

  return Math.max(...line.chords.map((chord) => chord.order)) + 1;
}

// A zipper verse after the first time through: built from the marked verse,
// so its chords are edited there (on the first time through), not here.
function isZipRepeat(sectionId = currentSection?.id, song = currentSong) {
  return (song?.zip?.built?.[sectionId]?.round || 1) > 1;
}

function getZipFirstLabel(sectionId = currentSection?.id, song = currentSong) {
  const template = song?.zip?.built?.[sectionId]?.template;
  return template ? formatSectionLabel({ id: template, ...song.sections[template] }) : "";
}

function isEditModeEnabled() {
  return editModeEnabled;
}

function cancelDrag() {
  if (!dragState) {
    return;
  }

  dragState.marker.classList.remove("leader-chord-marker-active");
  dragState = null;
  window.removeEventListener("pointermove", handleDragMove);
  window.removeEventListener("pointerup", finishDrag);
  window.removeEventListener("pointercancel", finishDrag);
}

function updateEditControls() {
  const enabled = isEditModeEnabled();
  const locked = isSongLocked();

  editModeButton.hidden = locked;
  editModeButton.disabled = locked || isSaving || !currentSong;
  editModeButton.textContent = enabled ? "Editing" : "Edit";
  editModeButton.setAttribute("aria-pressed", String(enabled));
  editModeButton.classList.toggle("button-toggle-active", enabled);
  songLockedToggle.disabled = enabled || isSaving || isUpdatingLock || !currentSong;
  songLockedToggle.checked = locked;
  leaderEditPanel.hidden = !enabled;
  if (enabled && leaderEditPanel.style.left) {
    // A dragged panel may be off screen after the window changed size.
    placeEditPanel(leaderEditPanel.offsetLeft, leaderEditPanel.offsetTop);
  }
  leaderEditActions.hidden = !enabled;
  closeEditPanelButton.disabled = isSaving;
  // Chords on a zipper repeat are not edited; Save still works for changes
  // made elsewhere in the song.
  const zipRepeat = isZipRepeat();
  newChordInput.disabled = !enabled || isSaving || locked || zipRepeat;
  insertChordButton.disabled = !enabled || isSaving || locked || zipRepeat;
  deleteChordButton.disabled = !enabled || isSaving || locked || zipRepeat || !selectedChord;
  saveChordsButton.disabled = !enabled || !hasUnsavedChords() || isSaving || locked;
  resetChordsButton.disabled = !enabled || isSaving || locked || zipRepeat || !draftSectionLines;
  songKeySelect.disabled = !enabled || isSaving || isSavingKey || locked;
  updatePlayKeyButton();
  renderCopySourceSelect();
  renderChordPicker();
}

function syncEditPanel() {
  const enabled = isEditModeEnabled();
  const locked = isSongLocked();

  if (enabled && locked) {
    disableEditMode();
    setEditStatus("Song locked");
    updateEditControls();
    return;
  }

  if (!enabled) {
    disarmChord();
    clearSelectedChord();
    setEditStatus(locked ? "Song locked" : "Edit mode off");
    updateEditControls();
    return;
  }

  if (!currentSection) {
    setEditStatus("No section selected", true);
    updateEditControls();
    return;
  }

  ensureDraftForCurrentSection();

  if (isSaving) {
    setEditStatus("Saving...");
  } else if (isZipRepeat()) {
    setEditStatus(`Zipper verse: edit chords on ${getZipFirstLabel()}`);
  } else if (insertMode) {
    setEditStatus(`Tap the lyrics to place ${armedChord}`);
  } else if (selectedChord) {
    setEditStatus(`${getSelectedChordText() || "Chord"} selected: tap a chord to change it`);
  } else if (hasUnsavedChords()) {
    const count = getDirtyDrafts().length;
    setEditStatus(count > 1 ? `Unsaved changes in ${count} sections` : "Unsaved changes");
  } else if (playKey) {
    // Editing works on the song as written; the band still sees the play key.
    setEditStatus(`Chords as written (${window.SongChords.songKey(currentSong)}); playing in ${playKey}`);
  } else {
    setEditStatus(`${formatSectionLabel(currentSection)}: pick a chord, tap the lyrics`);
  }

  updateEditControls();
}

function createChordRow(line, lineIndex, editable, sectionId = "") {
  const row = document.createElement("div");
  row.className = "leader-chord-row";

  if (!line.lyrics && line.chords.length === 0) {
    row.append(document.createElement("br"));
    return row;
  }

  const track = document.createElement("div");
  track.className = "leader-chord-track";
  track.dataset.lineIndex = String(lineIndex);
  track.dataset.sectionId = sectionId;
  if (editable && insertMode) {
    track.classList.add("leader-chord-track-insert");
  }

  const renderedChords = getRenderedChords(line);
  const columns = Math.max(
    1,
    line.lyrics.length,
    ...renderedChords.map((chord) => chord.renderPosition + chord.text.length),
  );
  track.style.width = `${columns * getCharacterWidth()}px`;

  const lyric = document.createElement("span");
  lyric.className = "leader-lyric-line";
  lyric.textContent = line.lyrics || " ";
  track.append(lyric);

  renderedChords.forEach((chord) => {
    const marker = document.createElement(editable ? "button" : "span");
    marker.className = "leader-chord-marker";
    marker.textContent = chord.text;
    marker.style.left = `${chord.renderPosition * getCharacterWidth()}px`;
    marker.dataset.lineIndex = String(lineIndex);
    marker.dataset.chordOrder = String(chord.order);
    marker.dataset.sectionId = sectionId;
    if (
      editable &&
      selectedChord &&
      selectedChord.lineIndex === lineIndex &&
      selectedChord.chordOrder === chord.order
    ) {
      marker.classList.add("leader-chord-marker-selected");
    }

    if (editable) {
      marker.type = "button";
      marker.classList.add("leader-chord-marker-draggable");
      marker.setAttribute("aria-label", `Drag chord ${chord.text}`);
    }

    track.append(marker);
  });

  row.append(track);
  return row;
}

function renderChordContent(lines, editable = false, sectionId = "", lineOffset = 0) {
  const fragment = document.createDocumentFragment();

  lines.forEach((line, lineIndex) => {
    fragment.append(createChordRow(line, lineOffset + lineIndex, editable, sectionId));
  });

  return fragment;
}

function renderAllSections(song) {
  const fragment = document.createDocumentFragment();

  song.sectionOrder.forEach((sectionId) => {
    const section = getSectionById(song, sectionId);
    if (!section) {
      return;
    }

    const selected = currentSection?.id === sectionId;
    const sectionParts = getSectionParts(section, song, { selected });

    sectionParts.forEach((part, partIndex) => {
      const sectionCard = document.createElement("section");
      sectionCard.className = "leader-section-card";
      sectionCard.dataset.sectionId = sectionId;
      if (selected) {
        sectionCard.classList.add("leader-section-card-active");
      }

      const heading = document.createElement("p");
      heading.className = "leader-section-heading";
      heading.textContent = formatSectionPartLabel(
        formatSectionLabel(section),
        partIndex + 1,
        sectionParts.length,
      );
      sectionCard.append(heading);

      const sectionBody = document.createElement("div");
      sectionBody.className = "leader-section-body";
      sectionBody.append(renderChordContent(part.lines, selected && !isZipRepeat(sectionId, song), sectionId, part.startIndex));
      sectionCard.append(sectionBody);

      fragment.append(sectionCard);
    });
  });

  return fragment;
}

function renderLiveSection(section, title, className = "", { showHeading = true, showSectionName = true } = {}) {
  const card = document.createElement("section");
  card.className = "leader-live-section";
  if (className) {
    card.classList.add(className);
  }

  const { currentPart, sectionParts } = getCurrentSectionPart(section);
  const sectionNameLabel = formatSectionPartLabel(
    formatSectionLabel(section),
    currentSectionPartIndex + 1,
    sectionParts.length,
  );

  if (showHeading) {
    const heading = document.createElement("p");
    heading.className = "leader-live-section-heading";
    heading.textContent = title;
    card.append(heading);
  }

  if (showSectionName) {
    const sectionName = document.createElement("h3");
    sectionName.className = "leader-live-section-name";
    sectionName.textContent = sectionNameLabel;
    card.append(sectionName);
  }

  const body = document.createElement("div");
  body.className = "leader-live-section-body";
  body.append(renderChordContent(currentPart?.lines || [], false, section?.id || "", currentPart?.startIndex || 0));
  card.append(body);

  return card;
}

function renderQueuedLiveSection(section, title, className, partIndex) {
  const sectionParts = getSectionParts(section);
  const safePartIndex = Math.max(0, Math.min(partIndex, sectionParts.length - 1));
  const part = sectionParts[safePartIndex] || sectionParts[0];
  const card = document.createElement("section");
  card.className = "leader-live-section";
  if (className) {
    card.classList.add(className);
  }

  const heading = document.createElement("p");
  heading.className = "leader-live-section-heading";
  heading.textContent = title;
  card.append(heading);

  const sectionName = document.createElement("h3");
  sectionName.className = "leader-live-section-name";
  sectionName.textContent = formatSectionPartLabel(
    formatSectionLabel(section),
    safePartIndex + 1,
    sectionParts.length,
  );
  card.append(sectionName);

  const body = document.createElement("div");
  body.className = "leader-live-section-body";
  body.append(renderChordContent(part?.lines || [], false, section?.id || "", part?.startIndex || 0));
  card.append(body);

  return card;
}

function renderSong(song, section) {
  // Zipper verses built out; the server sends songs built already.
  song = window.SongZipper.expandSong(song);
  selectedSongId = song.id;
  currentSong = song;
  currentSection = section;
  songTitle.textContent = song.title;
  songMeta.textContent = formatSongMeta(song);
  renderNextSong();
  if (!section) {
    songContent.classList.toggle("leader-content-editing", false);
    songContent.replaceChildren();
    syncEditPanel();
    return;
  }

  songContent.classList.toggle("leader-content-editing", isEditModeEnabled());

  if (isEditModeEnabled()) {
    ensureDraftForCurrentSection();
    songContent.replaceChildren(renderAllSections(song));
  } else {
    songContent.replaceChildren(renderLiveSong(getPlaySong(song)));
  }

  renderPlayKeySelects();
  syncEditPanel();
}

function renderLiveSong(song) {
  const fragment = document.createDocumentFragment();

  song.sectionOrder.forEach((sectionId) => {
    const section = getSectionById(song, sectionId);
    if (!section) {
      return;
    }

    const card = document.createElement("section");
    card.className = "leader-live-section";
    card.dataset.sectionId = sectionId;
    if (currentSection?.id === sectionId) {
      card.classList.add("leader-live-section-current");
    }

    const sectionName = document.createElement("h3");
    sectionName.className = "leader-live-section-name";
    sectionName.textContent = formatSectionLabel(section);
    card.append(sectionName);

    const body = document.createElement("div");
    body.className = "leader-live-section-body";
    body.append(renderChordContent(getRenderedSectionLines(song, section), false, sectionId));
    card.append(body);
    fragment.append(card);
  });

  return fragment;
}

function renderSongOptions(songs) {
  const previousSelection = selectedSongId ?? songSelect.value;
  songSelect.innerHTML = "";

  for (const song of songs) {
    const option = document.createElement("option");
    option.value = song.id;
    option.textContent = song.title;
    option.style.color = getSongStatusColor(song);
    option.dataset.color = option.style.color;
    songSelect.append(option);
  }

  if (previousSelection) {
    songSelect.value = String(previousSelection);
  }

  songPicker.replaceChildren(
    ...songs.map((song) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "song-picker-item";
      item.setAttribute("role", "option");
      item.dataset.songId = String(song.id);
      item.textContent = song.title;
      item.style.color = getSongStatusColor(song);
      return item;
    }),
  );
  filterSongPicker();
  syncSongSelectColor(songSelect.value);
}

function renderSetlist() {
  renderNextSong();
  setlistList.innerHTML = "";
  const activeIndex = getActiveSetlistIndex();
  const visibleEntries = setList.filter((entry, index) => !isPerformingMode() || activeIndex < 0 || index >= activeIndex);

  if (visibleEntries.length === 0) {
    if (setList.length > 0) {
      const emptyState = document.createElement("p");
      emptyState.className = "muted";
      emptyState.textContent = "All songs in this set have been completed.";
      setlistList.append(emptyState);
    }
    updateSetlistControls();
    return;
  }

  visibleEntries.forEach((entry) => {
    const index = setList.findIndex((setListEntry) => setListEntry.songId === entry.songId);
    const item = document.createElement("button");
    item.type = "button";
    item.className = "setlist-pill";
    item.draggable = !isSavingSetlist;
    item.dataset.songId = String(entry.songId);
    item.textContent = entry.title;
    item.style.color = getSongStatusColor(entry);
    if (index === activeIndex) {
      item.classList.add("setlist-pill-active");
    }

    item.addEventListener("click", () => {
      if (suppressSetlistClickSongId === entry.songId) {
        suppressSetlistClickSongId = null;
        return;
      }

      goLiveToSong(entry.songId);
      window.appMenu?.close();
    });
    item.addEventListener("dragstart", (event) => {
      if (isSavingSetlist) {
        event.preventDefault();
        return;
      }

      draggedSetlistSongId = entry.songId;
      suppressSetlistClickSongId = entry.songId;
      item.classList.add("setlist-pill-dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", String(entry.songId));
    });
    item.addEventListener("dragend", () => {
      draggedSetlistSongId = null;
      item.classList.remove("setlist-pill-dragging");
      clearSetlistDropTargets();
      window.setTimeout(() => {
        suppressSetlistClickSongId = null;
      }, 0);
    });
    item.addEventListener("dragover", (event) => {
      if (!canDropOnSetlistSong(entry.songId)) {
        return;
      }

      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      clearSetlistDropTargets();
      item.classList.add("setlist-pill-drop-target");
    });
    item.addEventListener("dragleave", () => {
      item.classList.remove("setlist-pill-drop-target");
    });
    item.addEventListener("drop", (event) => {
      if (!canDropOnSetlistSong(entry.songId)) {
        return;
      }

      event.preventDefault();
      item.classList.remove("setlist-pill-drop-target");
      moveSetlistSongBySongId(draggedSetlistSongId, entry.songId);
    });

    setlistList.append(item);
  });

  updateSetlistControls();
}

function formatPerformanceTimestamp(value) {
  if (!value) {
    return "";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function buildCcliLogText(log = performanceLog) {
  if (!log) {
    return "";
  }

  const lines = [];
  lines.push(`Event started: ${formatPerformanceTimestamp(log.startedAt)}`);
  lines.push(`Event ended: ${log.endedAt ? formatPerformanceTimestamp(log.endedAt) : "In progress"}`);
  lines.push("");

  if (!Array.isArray(log.songs) || log.songs.length === 0) {
    lines.push("No songs recorded.");
    return lines.join("\n");
  }

  log.songs.forEach((song, index) => {
    lines.push(`${index + 1}. ${song.title}`);
    lines.push(`CCLI: ${song.ccliNum || "Missing"}`);
    lines.push(`Authors: ${song.authors || "Unknown"}`);
    lines.push(`Times played: ${song.playCount}`);
    lines.push("");
  });

  return lines.join("\n").trim();
}

function renderCcliLog() {
  ccliLogList.innerHTML = "";

  if (!performanceLog) {
    setCcliLogStatus("No event recorded yet");
    updateSetlistControls();
    return;
  }

  const statusMessage = performanceLog.active
    ? `Event started ${formatPerformanceTimestamp(performanceLog.startedAt)}`
    : `Last event ended ${formatPerformanceTimestamp(performanceLog.endedAt || performanceLog.startedAt)}`;
  setCcliLogStatus(statusMessage);

  if (!performanceLog.songs.length) {
    const emptyState = document.createElement("p");
    emptyState.className = "muted";
    emptyState.textContent = performanceLog.active
      ? "Songs will appear here as they are played."
      : "This event did not record any songs.";
    ccliLogList.append(emptyState);
    updateSetlistControls();
    return;
  }

  performanceLog.songs.forEach((song, index) => {
    const item = document.createElement("div");
    item.className = "ccli-log-entry";

    const header = document.createElement("div");
    header.className = "ccli-log-entry-header";

    const title = document.createElement("span");
    title.className = "ccli-log-entry-title";
    title.textContent = `${index + 1}. ${song.title}`;

    const count = document.createElement("span");
    count.className = "pill";
    count.textContent = song.playCount > 1 ? `${song.playCount} plays` : "Played";

    header.append(title, count);

    const meta = document.createElement("div");
    meta.className = "ccli-log-entry-meta";
    meta.textContent = [
      song.authors || "Unknown author",
      song.ccliNum ? `CCLI ${song.ccliNum}` : "Missing CCLI number",
      `First played ${formatPerformanceTimestamp(song.firstPlayedAt)}`,
    ].join(" • ");

    item.append(header, meta);
    ccliLogList.append(item);
  });

  updateSetlistControls();
}

function applySetlistPayload(payload) {
  setList = Array.isArray(payload?.setList) ? payload.setList : [];
  eligibleSetlistSongs = Array.isArray(payload?.eligibleSongs) ? payload.eligibleSongs : eligibleSetlistSongs;
  performanceLog = payload?.performanceLog ?? performanceLog;
  applyPerformingMode();
  renderSetlist();
  renderCcliLog();

  if (!isSavingSetlist) {
    setSetlistStatus(setList.length > 0 ? "Set list ready" : "Set list is empty");
  }
}

async function saveSetlist(songIds, statusMessage = "Saving set list...") {
  isSavingSetlist = true;
  setSetlistStatus(statusMessage);
  updateSetlistControls();
  renderSetlist();

  try {
    const response = await fetch("/api/setlist", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ songIds }),
    });
    const data = await readResponse(response);
    if (!response.ok) {
      throw new Error(data.error || "Unable to save set list.");
    }

    applySetlistPayload(data);
    setSetlistStatus(songIds.length > 0 ? "Set list saved" : "Set list cleared");
  } catch (error) {
    setSetlistStatus(error.message, true);
  } finally {
    isSavingSetlist = false;
    updateSetlistControls();
    renderSetlist();
  }
}

function addCurrentSongToSetlist() {
  const songId = currentSong?.id;
  const currentSongEligible = eligibleSetlistSongs.some((song) => song.id === songId);
  if (!Number.isInteger(songId) || !currentSongEligible || setList.some((entry) => entry.songId === songId)) {
    updateSetlistControls();
    return;
  }

  saveSetlist([...setList.map((entry) => entry.songId), songId], "Adding song...");
}

function generateSetlistFromCheckedSongs() {
  saveSetlist(
    eligibleSetlistSongs.map((song) => song.id),
    "Generating set list...",
  );
}

function moveSetlistSong(fromIndex, toIndex) {
  if (toIndex < 0 || toIndex >= setList.length || fromIndex === toIndex) {
    return;
  }

  const nextSongIds = setList.map((entry) => entry.songId);
  const [movedSongId] = nextSongIds.splice(fromIndex, 1);
  nextSongIds.splice(toIndex, 0, movedSongId);
  saveSetlist(nextSongIds, "Updating set list...");
}

function clearSetlistDropTargets() {
  setlistList.querySelectorAll(".setlist-pill-drop-target").forEach((pill) => {
    pill.classList.remove("setlist-pill-drop-target");
  });
}

function canDropOnSetlistSong(targetSongId) {
  return Number.isInteger(draggedSetlistSongId) && draggedSetlistSongId !== targetSongId && !isSavingSetlist;
}

function moveSetlistSongBySongId(sourceSongId, targetSongId) {
  const fromIndex = setList.findIndex((entry) => entry.songId === sourceSongId);
  const toIndex = setList.findIndex((entry) => entry.songId === targetSongId);
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
    return;
  }

  moveSetlistSong(fromIndex, toIndex);
}

async function setPerformingMode(nextValue) {
  isUpdatingPerformance = true;
  updateSetlistControls();

  // Starting a performance begins at the first set-list song when a set list exists.
  const startSongId = nextValue ? (setList[0]?.songId ?? currentSong?.id) : null;

  try {
    const response = await fetch(nextValue ? "/api/performance/start" : "/api/performance/stop", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(nextValue ? { songId: startSongId } : {}),
    });
    const data = await readResponse(response);
    if (!response.ok) {
      throw new Error(data.error || "Unable to update event status.");
    }

    performanceLog = data.performanceLog ?? null;
    if (nextValue && startSongId != null && startSongId !== currentSong?.id) {
      goLiveToSong(startSongId);
    }
    applyPerformingMode();
    renderSetlist();
    renderCcliLog();
  } catch (error) {
    setSetlistStatus(error.message, true);
    setCcliLogStatus(error.message, true);
    applyPerformingMode();
  } finally {
    isUpdatingPerformance = false;
    updateSetlistControls();
  }
}

async function copyCcliLog() {
  const logText = buildCcliLogText();
  if (!logText) {
    return;
  }

  await navigator.clipboard.writeText(logText);
  setCcliLogStatus("CCLI log copied");
}

async function clearCcliLog() {
  isUpdatingPerformance = true;
  updateSetlistControls();

  try {
    const response = await fetch("/api/performance-log", {
      method: "DELETE",
    });
    const data = await readResponse(response);
    if (!response.ok) {
      throw new Error(data.error || "Unable to clear CCLI log.");
    }

    performanceLog = data.performanceLog ?? null;
    applyPerformingMode();
    renderSetlist();
    renderCcliLog();
  } catch (error) {
    setCcliLogStatus(error.message, true);
  } finally {
    isUpdatingPerformance = false;
    updateSetlistControls();
  }
}

async function finishPerformanceSet() {
  await setPerformingMode(false);
  await saveSetlist([], "Clearing completed set...");
}

function applyState(state) {
  leaderCount.textContent = String(state.leaderCount);
  userCount.textContent = String(state.userCount);
  performanceLog = state.performanceLog ?? performanceLog;
  applyPerformingMode();
  renderCcliLog();
  if (Array.isArray(state.setList)) {
    setList = state.setList;
    renderSetlist();
  }

  if (!state.currentSong) {
    return;
  }

  if (isEditModeEnabled() && state.currentSong.audit?.chordPlay) {
    disableEditMode();
  }

  const songChanged = currentSong?.id !== state.currentSong.id;
  if (songChanged) {
    // A new song starts paused; Down starts it at the normal slow rate.
    resumeScrollSpeed = DEFAULT_SCROLL_SPEED;
    quickScroll = null;
  }
  currentSectionIndex = state.currentSectionIndex;
  currentSectionPartIndex = Number.isInteger(state.currentSectionPartIndex) ? state.currentSectionPartIndex : 0;
  setScrollSpeed(state.scrollSpeed);

  let nextSection = resolveSection(state.currentSong, state.currentSection, state.currentSectionIndex);
  if (isEditModeEnabled()) {
    if (songChanged) {
      clearDraftsForSong(currentSong?.id);
    } else if (nextSection && currentSection?.id) {
      nextSection = getSectionById(state.currentSong, currentSection.id) || nextSection;
    }
  }

  playKey = state.playKey ?? null;
  renderSong(state.currentSong, nextSection);
  songSelect.value = state.currentSongId;
  syncSongSelectColor(state.currentSongId);
  if (!isEditModeEnabled()) {
    applyScroll(state.scrollRatio);
  }
}

function setScrollSpeed(nextSpeed) {
  if (!Number.isFinite(nextSpeed)) {
    return;
  }

  scrollSpeed = Math.round(Math.max(0, Math.min(MAX_SCROLL_SPEED, nextSpeed)) * 10) / 10;
  if (scrollSpeed > 0) {
    resumeScrollSpeed = scrollSpeed;
  }
  const unit = scrollSpeed === 1 ? "line" : "lines";
  scrollSpeedValue.textContent = `Scroll: ${scrollSpeed.toFixed(1)} ${unit}/min`;
}

function applyScroll(scrollRatio) {
  const maxScroll = Math.max(0, songContent.scrollHeight - songContent.clientHeight);
  scrollPosition = maxScroll * Math.max(0, Math.min(1, scrollRatio));
  songContent.scrollTop = scrollPosition;
}

function sendScrollSpeed(nextSpeed) {
  // Starting from a stop picks up the song's last speed (the normal slow rate
  // on a new song) rather than one step.
  const nextActiveSpeed = scrollSpeed === 0 && nextSpeed > 0 ? resumeScrollSpeed : nextSpeed;
  setScrollSpeed(nextActiveSpeed);
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: "set-scroll-speed", scrollSpeed }));
  }
}

function sendScrollPosition() {
  const maxScroll = Math.max(0, songContent.scrollHeight - songContent.clientHeight);
  if (maxScroll > 0 && socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: "scroll", scrollRatio: songContent.scrollTop / maxScroll }));
  }
}

// Start from wherever the song is on screen now, even if it was moved by hand.
function startScrollingHere() {
  scrollPosition = songContent.scrollTop;
  // Speed first: the server ignores positions while the song is paused.
  sendScrollSpeed(resumeScrollSpeed);
  sendScrollPosition();
}

function stopScrolling() {
  quickScroll = null;
  sendScrollSpeed(0);
}

// Jump a few lines ahead quickly; the normal scroll carries on afterwards.
function startQuickScroll() {
  const maxScroll = Math.max(0, songContent.scrollHeight - songContent.clientHeight);
  const from = songContent.scrollTop;
  const to = Math.min(maxScroll, from + getScrollLineHeight() * QUICK_SCROLL_LINES);
  if (to > from) {
    quickScroll = { from, to, start: null };
  }
}

function handleDownKeyDown() {
  clearTimeout(downKeyPress?.timer);
  const press = { wasScrolling: scrollSpeed > 0, held: false, timer: null };
  press.timer = window.setTimeout(() => {
    press.held = true;
    if (scrollSpeed > 0) {
      stopScrolling();
    }
  }, DOWN_HOLD_MS);
  downKeyPress = press;
}

function handleDownKeyUp() {
  const press = downKeyPress;
  downKeyPress = null;
  if (!press) {
    return;
  }
  clearTimeout(press.timer);
  if (press.held) {
    lastDownTap = null;
    return;
  }

  const now = performance.now();
  const doubleTap =
    lastDownTap && lastDownTap.wasScrolling && now - lastDownTap.at <= DOUBLE_TAP_MS && scrollSpeed > 0;
  if (doubleTap) {
    // The first tap already went one step faster.
    lastDownTap = null;
    startQuickScroll();
    return;
  }

  lastDownTap = { at: now, wasScrolling: press.wasScrolling };
  if (press.wasScrolling) {
    sendScrollSpeed(scrollSpeed + SCROLL_SPEED_STEP);
  } else {
    startScrollingHere();
  }
}

// Back to the first section and the top, stopped. Sending the same song
// again does this on every screen; the key and the CCLI log are kept.
function goToSongTop() {
  if (!currentSong || socket?.readyState !== WebSocket.OPEN) {
    return;
  }
  quickScroll = null;
  socket.send(JSON.stringify({ type: "set-song", songId: String(currentSong.id) }));
}

// Scrolled to the bottom, or a song short enough to fit on screen.
function isAtSongEnd() {
  const maxScroll = Math.max(0, songContent.scrollHeight - songContent.clientHeight);
  return songContent.scrollTop >= maxScroll - 2;
}

// Right arrow: while scrolling, the same as a Down double tap (jump ahead a
// few lines, carry on one step faster); when stopped, or at the end of the
// song even though it still shows as scrolling, the next song (which opens
// at the top, stopped).
function handleRightKey() {
  if (scrollSpeed > 0 && !isAtSongEnd()) {
    sendScrollSpeed(scrollSpeed + SCROLL_SPEED_STEP);
    startQuickScroll();
  } else {
    goToNextSongSelection();
  }
}

function isAtSongTop() {
  return currentSectionIndex === 0 && currentSectionPartIndex === 0 && songContent.scrollTop <= 2;
}

function handleLeftKey() {
  if (scrollSpeed > 0) {
    stopScrolling();
  } else if (isAtSongTop()) {
    goToPreviousSongSelection();
  } else {
    goToSongTop();
  }
}

function cancelDownKey() {
  clearTimeout(downKeyPress?.timer);
  downKeyPress = null;
  lastDownTap = null;
}

// One chord-and-lyric line as shown: the average height of the song's first
// lines, so a short line without chords does not throw it off.
function getScrollLineHeight() {
  const rows = [...songContent.querySelectorAll(".leader-chord-row")].slice(0, 20);
  const heights = rows.map((row) => row.getBoundingClientRect().height).filter((height) => height > 0);
  if (heights.length) {
    return heights.reduce((total, height) => total + height, 0) / heights.length;
  }
  const lineHeight = Number.parseFloat(window.getComputedStyle(songContent).lineHeight);
  return Number.isFinite(lineHeight) ? lineHeight * 2 : 48;
}

function animateSongScroll(timestamp) {
  if (quickScroll && !isEditModeEnabled()) {
    if (quickScroll.start === null) {
      quickScroll.start = timestamp;
    }
    const progress = Math.min(1, (timestamp - quickScroll.start) / QUICK_SCROLL_MS);
    const eased = 1 - (1 - progress) ** 3;
    scrollPosition = quickScroll.from + (quickScroll.to - quickScroll.from) * eased;
    songContent.scrollTop = scrollPosition;
    if (progress === 1 || timestamp - lastScrollBroadcastTimestamp >= 100) {
      lastScrollBroadcastTimestamp = timestamp;
      sendScrollPosition();
    }
    if (progress === 1) {
      quickScroll = null;
      quickScrollEndedAt = timestamp;
    }
    lastScrollTimestamp = timestamp;
    window.requestAnimationFrame(animateSongScroll);
    return;
  }

  if (lastScrollTimestamp !== null && !isEditModeEnabled() && scrollSpeed > 0) {
    const elapsedSeconds = Math.min((timestamp - lastScrollTimestamp) / 1000, 0.25);
    const maxScroll = Math.max(0, songContent.scrollHeight - songContent.clientHeight);
    if (maxScroll > 0 && songContent.scrollTop < maxScroll) {
      if (Math.abs(songContent.scrollTop - scrollPosition) > 1) {
        scrollPosition = songContent.scrollTop;
      }
      const pixelsPerSecond = (getScrollLineHeight() * scrollSpeed) / 60;
      scrollPosition = Math.min(maxScroll, scrollPosition + pixelsPerSecond * elapsedSeconds);
      songContent.scrollTop = scrollPosition;
      if (socket?.readyState === WebSocket.OPEN && timestamp - lastScrollBroadcastTimestamp >= 200) {
        lastScrollBroadcastTimestamp = timestamp;
        socket.send(JSON.stringify({ type: "scroll", scrollRatio: songContent.scrollTop / maxScroll }));
      }
    }
  }

  lastScrollTimestamp = timestamp;
  window.requestAnimationFrame(animateSongScroll);
}

function connect() {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${protocol}://${window.location.host}`);

  socket.addEventListener("open", () => {
    showLeaderAlert("");
    socket.send(JSON.stringify({ type: "register", role: "leader" }));
  });

  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "state") {
      applyState(message.payload);
    }

    if (message.type === "scroll") {
      // Positions this page sent during a quick jump come back late; they
      // would pull the song back.
      const jumping = quickScroll || performance.now() - quickScrollEndedAt < 500;
      if (!isEditModeEnabled() && scrollSpeed > 0 && !jumping) {
        applyScroll(message.payload.scrollRatio);
      }
    }

    if (message.type === "scroll-speed") {
      setScrollSpeed(message.payload.scrollSpeed);
    }

    if (message.type === "songs") {
      renderSongOptions(message.payload.songs);
    }

    if (message.type === "setlist") {
      applySetlistPayload(message.payload);
    }
  });

  socket.addEventListener("close", (event) => {
    if (event.code === 1008) {
      // The server no longer accepts this page as the leader.
      showLeaderAlert(SIGN_IN_EXPIRED);
    }
    window.setTimeout(connect, 1000);
  });
}

function changeSongSelection(step) {
  const currentIndex = songSelect.selectedIndex;
  if (currentIndex < 0) {
    return;
  }

  const nextIndex = Math.max(0, Math.min(songSelect.options.length - 1, currentIndex + step));
  if (nextIndex === currentIndex) {
    return;
  }

  songSelect.selectedIndex = nextIndex;
  selectLiveSong(songSelect.value);
}

function canTriggerLeaderNavigation() {
  return !isEditModeEnabled() && socket && socket.readyState === WebSocket.OPEN;
}

function goToNextLeaderStep() {
  if (!canTriggerLeaderNavigation()) {
    return;
  }

  if (isPerformingMode() && currentSong?.sectionOrder?.length) {
    if (currentSectionIndex >= currentSong.sectionOrder.length - 1) {
      const nextSetlistSongId = getNextSetlistSongId();
      if (nextSetlistSongId != null) {
        goLiveToSong(nextSetlistSongId);
        return;
      }

      finishPerformanceSet().catch((error) => {
        setSetlistStatus(error.message, true);
      });
      return;
    }
  }

  socket.send(JSON.stringify({ type: "next-section" }));
}

function goToPreviousLeaderStep() {
  if (!canTriggerLeaderNavigation()) {
    return;
  }

  if (isPerformingMode() && currentSectionIndex <= 0) {
    const previousSetlistSongId = getPreviousSetlistSongId();
    if (previousSetlistSongId != null) {
      goLiveToSong(previousSetlistSongId);
      return;
    }
  }

  socket.send(JSON.stringify({ type: "previous-section" }));
}

function isSetlistNavigationActive() {
  return isPerformingMode() && setList.length > 0;
}

function goToNextSongSelection() {
  if (!canTriggerLeaderNavigation()) {
    return;
  }

  if (isSetlistNavigationActive()) {
    // A song outside the set list resumes the set from its first song.
    const nextSongId = getActiveSetlistIndex() < 0 ? setList[0].songId : getNextSetlistSongId();
    if (nextSongId != null) {
      goLiveToSong(nextSongId);
    }
    return;
  }

  changeSongSelection(1);
}

function goToPreviousSongSelection() {
  if (!canTriggerLeaderNavigation()) {
    return;
  }

  if (isSetlistNavigationActive()) {
    const previousSongId = getPreviousSetlistSongId();
    if (previousSongId != null) {
      goLiveToSong(previousSongId);
    }
    return;
  }

  changeSongSelection(-1);
}

function isSwipeTargetInteractive(target) {
  return target instanceof Element && Boolean(target.closest("input, textarea, select, button, a, label"));
}

function clearSwipeState() {
  swipeState = null;
}

function handleSwipeGesture(deltaX, deltaY) {
  if (Math.abs(deltaY) > MAX_SWIPE_OFF_AXIS || Math.abs(deltaX) < MIN_SWIPE_DISTANCE) {
    return;
  }

  if (deltaX < 0) {
    goToNextLeaderStep();
    return;
  }

  goToPreviousLeaderStep();
}

function handleSongStageTouchStart(event) {
  if (isEditModeEnabled() || !songStage || event.touches.length !== 1 || isSwipeTargetInteractive(event.target)) {
    clearSwipeState();
    return;
  }

  const touch = event.touches[0];
  swipeState = {
    touchId: touch.identifier,
    startX: touch.clientX,
    startY: touch.clientY,
  };
}

function handleSongStageTouchMove(event) {
  if (!swipeState) {
    return;
  }

  const touch = Array.from(event.touches).find((item) => item.identifier === swipeState.touchId);
  if (!touch) {
    clearSwipeState();
    return;
  }

  const deltaX = touch.clientX - swipeState.startX;
  const deltaY = touch.clientY - swipeState.startY;
  if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < MIN_SWIPE_DISTANCE) {
    return;
  }

  if (Math.abs(deltaY) <= MAX_SWIPE_OFF_AXIS) {
    event.preventDefault();
  } else {
    clearSwipeState();
  }
}

function handleSongStageTouchEnd(event) {
  if (!swipeState) {
    return;
  }

  const touch = Array.from(event.changedTouches).find((item) => item.identifier === swipeState.touchId);
  if (!touch) {
    clearSwipeState();
    return;
  }

  const deltaX = touch.clientX - swipeState.startX;
  const deltaY = touch.clientY - swipeState.startY;
  clearSwipeState();
  handleSwipeGesture(deltaX, deltaY);
}

function startDrag(event) {
  if (!isEditModeEnabled() || !draftSectionLines) {
    return;
  }

  const marker = event.target.closest(".leader-chord-marker-draggable");
  // With a chord armed, a tap on a chord replaces it (see the click handler).
  if (!marker || insertMode) {
    return;
  }

  const lineIndex = Number(marker.dataset.lineIndex);
  const chordOrder = Number(marker.dataset.chordOrder);
  const track = marker.closest(".leader-chord-track");
  if (!Number.isInteger(lineIndex) || !Number.isInteger(chordOrder) || !track) {
    return;
  }

  const chordIndex = draftSectionLines?.[lineIndex]?.chords.findIndex((chord) => chord.order === chordOrder);
  if (!Number.isInteger(chordIndex) || chordIndex < 0) {
    return;
  }

  event.preventDefault();
  disarmChord();
  selectedChord = { lineIndex, chordOrder };
  dragState = {
    pointerId: event.pointerId,
    marker,
    track,
    lineIndex,
    chordIndex,
  };

  marker.classList.add("leader-chord-marker-active");
  setEditStatus("Dragging chord");
  updateEditControls();
  window.addEventListener("pointermove", handleDragMove);
  window.addEventListener("pointerup", finishDrag);
  window.addEventListener("pointercancel", finishDrag);
}

function handleDragMove(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) {
    return;
  }

  const line = draftSectionLines?.[dragState.lineIndex];
  if (!line) {
    return;
  }

  const trackRect = dragState.track.getBoundingClientRect();
  const nextPosition = Math.max(
    0,
    Math.min(line.lyrics.length, Math.round((event.clientX - trackRect.left) / getCharacterWidth())),
  );
  const chord = line.chords[dragState.chordIndex];
  if (!chord || chord.position === nextPosition) {
    return;
  }

  chord.position = nextPosition;
  setDraftDirty(true);
  dragState.marker.style.left = `${nextPosition * getCharacterWidth()}px`;
  setEditStatus("Unsaved chord changes");
  updateEditControls();
}

function finishDrag(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) {
    return;
  }

  cancelDrag();

  if (currentSong && currentSection) {
    renderSong(currentSong, currentSection);
  }
}

function disarmChord() {
  insertMode = false;
  armedChord = null;
}

function armChord(text) {
  armedChord = text;
  insertMode = true;
  clearSelectedChord();
}

function getSelectedChord() {
  if (!selectedChord || !draftSectionLines) return null;
  const index = findChordIndex(selectedChord.lineIndex, selectedChord.chordOrder);
  return index < 0 ? null : draftSectionLines[selectedChord.lineIndex].chords[index];
}

function getSelectedChordText() {
  return getSelectedChord()?.text || "";
}

// A picker chord (or a typed one): with a chord selected in the song it
// replaces that chord; otherwise it is armed for placing, and tapping the
// armed chord again puts it down.
function pickChord(text) {
  if (!isEditModeEnabled() || isSongLocked() || isSaving || isZipRepeat()) return;
  const selected = getSelectedChord();
  if (selected) {
    const previous = selected.text;
    if (previous !== text) {
      selected.text = text;
      setDraftDirty(true);
    }
    renderSong(currentSong, currentSection);
    setEditStatus(previous === text ? `${text} selected` : `Changed ${previous} to ${text}`);
    return;
  }
  if (armedChord === text) {
    disarmChord();
  } else {
    armChord(text);
  }
  renderSong(currentSong, currentSection);
}

// Change buttons (7, maj7, sus, 2, m) and bass notes act on the selected
// chord, or on the armed one.
function applyChordChange(change) {
  const selected = getSelectedChord();
  const target = selected?.text || armedChord;
  if (!target) {
    setEditStatus("Pick a chord first, then change it", true);
    return;
  }
  const next = window.SongChords.changeChord(target, change);
  if (selected) {
    pickChord(next);
  } else {
    armChord(next);
    renderSong(currentSong, currentSection);
  }
}

function getSongChordNames(song = currentSong) {
  if (!song) return [];
  const names = [];
  for (const sectionId of song.sectionOrder || []) {
    const isDraft = sectionId === currentSection?.id && draftSectionLines;
    if (isDraft) {
      for (const line of draftSectionLines) for (const chord of line.chords) names.push(chord.text);
    } else {
      names.push(...window.SongChords.chordsInContent(song.sections?.[sectionId]?.content));
    }
  }
  return names.filter((name) => window.SongChords.isChord(name));
}

// The saved key, else the one detected from the chords, else C.
function getSongKeyInfo(song = currentSong) {
  const detected = window.SongChords.detectKey(getSongChordNames(song));
  return {
    key: song?.key || detected?.key || "C",
    saved: Boolean(song?.key),
    detected,
  };
}

function makeChordButton(text, dataName, { pressed = false, current = false } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "chord-button";
  button.dataset[dataName] = text;
  button.textContent = text;
  button.setAttribute("aria-pressed", String(pressed));
  if (current) button.classList.add("chord-button-current");
  return button;
}

let renderedKeyOptionsFor = null;

function renderKeySelect(info) {
  // "Auto (G)" uses the detected key; "?" marks a close call between two keys.
  const autoLabel = info.detected ? `Auto (${info.detected.key}${info.detected.close ? "?" : ""})` : "Auto";
  if (renderedKeyOptionsFor !== autoLabel) {
    const major = document.createElement("optgroup");
    major.label = "Major";
    window.SongChords.MAJOR_KEYS.forEach((key) => major.append(new Option(key, key)));
    const minor = document.createElement("optgroup");
    minor.label = "Minor";
    window.SongChords.MINOR_KEYS.forEach((key) => minor.append(new Option(key, key)));
    songKeySelect.replaceChildren(new Option(autoLabel, ""), major, minor);
    renderedKeyOptionsFor = autoLabel;
  }
  songKeySelect.value = currentSong?.key || "";
  songKeySelect.title = info.saved ? "Key saved with the song" : "Key detected from the chords";
}

function renderChordPicker() {
  // Not rebuilt mid-drag: updateEditControls runs on every pointer move.
  if (!isEditModeEnabled() || !currentSong || !window.SongChords || dragState) return;
  const chords = window.SongChords;
  const info = getSongKeyInfo();
  renderKeySelect(info);

  const target = getSelectedChordText() || armedChord;
  const disabled = isSaving || isSongLocked() || isZipRepeat();
  const inSong = new Set(getSongChordNames());
  const button = (text) => {
    const chordButton = makeChordButton(text, "chord", { pressed: text === armedChord, current: text === target });
    // A dot marks chords the song already uses.
    chordButton.classList.toggle("chord-button-in-song", inSong.has(text));
    return chordButton;
  };

  const keyChords = chords.keyChords(info.key);
  // Second row: the song's own chords that are not key chords, then the key's
  // common extras, to one row's worth.
  const songOnly = [...inSong].filter((name) => !keyChords.includes(name));
  const second = [...new Set([...songOnly, ...chords.commonChords(info.key)])].slice(0, Math.max(7, songOnly.length));
  chordRowKey.replaceChildren(...keyChords.map(button));
  chordRowCommon.replaceChildren(...second.map(button));

  const parsed = target ? chords.parseChord(target) : null;
  const active = {
    7: parsed?.extension === "7",
    maj7: parsed?.extension === "maj7",
    sus: parsed?.extension === "sus",
    2: parsed?.extension === "2",
    m: Boolean(parsed?.minor),
  };
  const small = (label, dataName, pressed, title) => {
    const smallButton = makeChordButton(label, dataName, { pressed });
    smallButton.classList.add("chord-button-change");
    if (title) smallButton.title = title;
    return smallButton;
  };
  chordRowChange.replaceChildren(
    ...["7", "maj7", "sus", "2", "m"].map((change) => small(change, "change", active[change])),
    small("/", "bassToggle", showBassNotes || Boolean(parsed?.bassName), "Bass note (slash chord)"),
    small("…", "otherToggle", !chordOther.hidden, "Type another chord"),
  );
  chordRowBass.hidden = !showBassNotes;
  chordRowBass.replaceChildren(
    ...chords.scaleNotes(info.key).map((note) =>
      makeChordButton(`/${note}`, "bass", { pressed: parsed?.bassName === note })),
  );

  for (const element of leaderEditActions.querySelectorAll(".chord-button")) {
    element.disabled = disabled;
  }
}

async function saveSongKey(key) {
  if (!currentSong) return;
  isSavingKey = true;
  updateEditControls();
  try {
    const response = await fetch(`/api/songs/${currentSong.id}/key`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: key || null }),
    });
    const data = await readResponse(response);
    if (!response.ok) {
      throw new Error(data.error || "Unable to save the key.");
    }
    currentSong = { ...currentSong, key: data.song.key };
    setEditStatus(key ? `Key set to ${key}` : "Key set to automatic");
  } catch (error) {
    setEditStatus(error instanceof TypeError ? "SongTime could not be reached; the key was not saved" : error.message, true);
  } finally {
    isSavingKey = false;
    updateEditControls();
  }
}

// With a chord armed, tapping a chord in the song turns it into the armed
// chord; the armed chord stays ready for the next one.
function replaceChordWithArmed(marker) {
  const lineIndex = Number(marker.dataset.lineIndex);
  const chordOrder = Number(marker.dataset.chordOrder);
  const index = findChordIndex(lineIndex, chordOrder);
  if (index < 0 || !armedChord) return;
  const chord = draftSectionLines[lineIndex].chords[index];
  const previous = chord.text;
  if (previous !== armedChord) {
    chord.text = armedChord;
    setDraftDirty(true);
  }
  renderSong(currentSong, currentSection);
  setEditStatus(`Changed ${previous} to ${armedChord}`);
}

function selectChord(marker) {
  const lineIndex = Number(marker.dataset.lineIndex);
  const chordOrder = Number(marker.dataset.chordOrder);
  if (!Number.isInteger(lineIndex) || !Number.isInteger(chordOrder)) {
    return;
  }

  disarmChord();
  selectedChord = { lineIndex, chordOrder };
  renderSong(currentSong, currentSection);
}

function insertChordAtTrack(track, clientX) {
  if (!draftSectionLines) {
    return;
  }

  const chordText = armedChord;
  if (!chordText) {
    setEditStatus("Pick a chord first", true);
    return;
  }

  const lineIndex = Number(track.dataset.lineIndex);
  const line = draftSectionLines[lineIndex];
  if (!Number.isInteger(lineIndex) || !line) {
    return;
  }

  const trackRect = track.getBoundingClientRect();
  const nextPosition = Math.max(
    0,
    Math.min(line.lyrics.length, Math.round((clientX - trackRect.left) / getCharacterWidth())),
  );
  const chordOrder = getNextChordOrder(line);
  line.chords.push({
    text: chordText,
    position: nextPosition,
    order: chordOrder,
  });

  setDraftDirty(true);
  // Stay armed: the same chord often goes in several places.
  renderSong(currentSong, currentSection);
  setEditStatus(`Placed ${chordText}; tap to place another`);
}

function deleteSelectedChord() {
  if (!selectedChord || !draftSectionLines) {
    return;
  }

  const chordIndex = findChordIndex(selectedChord.lineIndex, selectedChord.chordOrder);
  if (chordIndex < 0) {
    clearSelectedChord();
    renderSong(currentSong, currentSection);
    return;
  }

  draftSectionLines[selectedChord.lineIndex].chords.splice(chordIndex, 1);
  setDraftDirty(true);
  clearSelectedChord();
  renderSong(currentSong, currentSection);
  setEditStatus("Chord deleted");
}

async function saveChordChanges() {
  const dirtyDrafts = new Map(getDirtyDrafts());
  if (!currentSong || dirtyDrafts.size === 0) {
    setEditStatus("No chord changes to save", true);
    return;
  }

  isSaving = true;
  syncEditPanel();

  try {
    // Every section with unsaved changes is saved, not only the current one.
    // On a zipper song, edits go back into the marked verse (first time
    // through) or become that time through's own chords.
    const { sections: updatedSections, sectionOrder } = window.SongZipper.sectionsToSave(
      currentSong,
      new Map([...dirtyDrafts].map(([sectionId, lines]) => [sectionId, serializeChordContent(lines)])),
    );

    const response = await fetch(`/api/songs/${currentSong.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: currentSong.title,
        // Sent back unchanged: the server saves the whole song, so a missing
        // field would be blanked.
        authors: currentSong.authors || "",
        ccliNum: currentSong.ccliNum || "",
        sectionOrder,
        sections: updatedSections,
      }),
    });

    const data = await readResponse(response);
    if (!response.ok) {
      throw new Error(data.error || "Unable to save section.");
    }

    const saved = window.SongZipper.expandSong(data.song);
    currentSong = saved;
    clearDraftsForSong(saved.id);
    currentSection = getSectionById(saved, currentSection?.id) || resolveSection(saved, null, currentSectionIndex);
    resetDraft(currentSection?.content || "");
    disarmChord();
    clearSelectedChord();
    renderSong(saved, currentSection);
    setEditStatus(dirtyDrafts.size > 1 ? `Saved ${dirtyDrafts.size} sections` : "Saved");
  } catch (error) {
    setEditStatus(error.message, true);
  } finally {
    isSaving = false;
    updateEditControls();
  }
}

async function setSongLocked(locked) {
  if (!currentSong) {
    return;
  }

  isUpdatingLock = true;
  songLockError.hidden = true;
  updateEditControls();
  setEditStatus(locked ? "Locking song..." : "Unlocking song...");

  try {
    const response = await fetch(`/api/songs/${currentSong.id}/lock`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ locked }),
    });

    const data = await readResponse(response);
    if (!response.ok) {
      throw new Error(data.error || "Unable to update song lock.");
    }

    currentSong = window.SongZipper.expandSong(data.song);
    songLockedToggle.checked = isSongLocked(currentSong);
    syncSongSelectColor(currentSong.id);
    renderSong(currentSong, currentSection);
  } catch (error) {
    songLockedToggle.checked = isSongLocked(currentSong);
    // Shown beside the toggle: the chord toolbar (and its status) is hidden
    // unless chords are being edited.
    // fetch() rejects with a TypeError when the server cannot be reached.
    const reason = error instanceof TypeError ? "SongTime could not be reached; check the connection." : error.message;
    songLockError.textContent = `${locked ? "Could not lock" : "Could not unlock"} the song. ${reason}`;
    songLockError.hidden = false;
    songLockError.scrollIntoView({ block: "nearest", behavior: "smooth" });
    setEditStatus(error.message, true);
  } finally {
    isUpdatingLock = false;
    updateEditControls();
  }
}

songPicker.addEventListener("click", (event) => {
  const item = event.target.closest(".song-picker-item");
  if (!item) return;
  songSelect.value = item.dataset.songId;
  songSelect.dispatchEvent(new Event("change"));
  window.appMenu?.close();
});

songFilter.addEventListener("input", filterSongPicker);

document.getElementById("app-menu-button").addEventListener("click", () => {
  requestAnimationFrame(scrollPickedSongIntoView);
});

songSelect.addEventListener("change", () => {
  syncSongSelectColor(songSelect.value);
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    return;
  }

  selectLiveSong(songSelect.value);
});

addCurrentSongButton.addEventListener("click", () => {
  addCurrentSongToSetlist();
});

setlistGenerateButton.addEventListener("click", () => {
  generateSetlistFromCheckedSongs();
});

setlistClearButton.addEventListener("click", () => {
  saveSetlist([], "Clearing set list...");
});

applyPerformingMode();
setlistPerformingToggle.addEventListener("change", () => {
  setPerformingMode(setlistPerformingToggle.checked).catch((error) => {
    setCcliLogStatus(error.message, true);
  });
});

setlistStopPerformingButton.addEventListener("click", () => {
  setPerformingMode(false).catch((error) => {
    setCcliLogStatus(error.message, true);
  });
});

copyCcliLogButton.addEventListener("click", () => {
  copyCcliLog().catch((error) => {
    setCcliLogStatus(error.message, true);
  });
});

clearCcliLogButton.addEventListener("click", () => {
  clearCcliLog().catch((error) => {
    setCcliLogStatus(error.message, true);
  });
});

editModeButton.addEventListener("click", () => {
  if (isEditModeEnabled()) {
    disableEditMode();
  } else {
    enableEditMode();
    if (isEditModeEnabled()) window.appMenu?.close();
  }

  if (currentSong && currentSection) {
    renderSong(currentSong, currentSection);
    return;
  }

  syncEditPanel();
});

// The chord toolbar starts in the lower-right corner and can be dragged by
// its header. It stays where it was left, kept inside the window.
const editDragHandle = document.getElementById("leader-edit-drag-handle");
const EDIT_PANEL_MARGIN = 8;
let editPanelDrag = null;

function placeEditPanel(left, top) {
  const maxLeft = Math.max(EDIT_PANEL_MARGIN, window.innerWidth - leaderEditPanel.offsetWidth - EDIT_PANEL_MARGIN);
  const maxTop = Math.max(EDIT_PANEL_MARGIN, window.innerHeight - leaderEditPanel.offsetHeight - EDIT_PANEL_MARGIN);
  leaderEditPanel.style.left = `${Math.min(Math.max(left, EDIT_PANEL_MARGIN), maxLeft)}px`;
  leaderEditPanel.style.top = `${Math.min(Math.max(top, EDIT_PANEL_MARGIN), maxTop)}px`;
  leaderEditPanel.style.right = "auto";
  leaderEditPanel.style.bottom = "auto";
}

editDragHandle.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || event.target.closest("button")) return;
  const rect = leaderEditPanel.getBoundingClientRect();
  editPanelDrag = { pointerId: event.pointerId, dx: event.clientX - rect.left, dy: event.clientY - rect.top };
  editDragHandle.setPointerCapture(event.pointerId);
  leaderEditPanel.classList.add("leader-edit-panel-dragging");
  event.preventDefault();
});

editDragHandle.addEventListener("pointermove", (event) => {
  if (!editPanelDrag || event.pointerId !== editPanelDrag.pointerId) return;
  placeEditPanel(event.clientX - editPanelDrag.dx, event.clientY - editPanelDrag.dy);
});

function endEditPanelDrag(event) {
  if (!editPanelDrag || event.pointerId !== editPanelDrag.pointerId) return;
  editPanelDrag = null;
  leaderEditPanel.classList.remove("leader-edit-panel-dragging");
}

editDragHandle.addEventListener("pointerup", endEditPanelDrag);
editDragHandle.addEventListener("pointercancel", endEditPanelDrag);

window.addEventListener("resize", () => {
  // Only a dragged panel has a set position to keep on screen.
  if (!leaderEditPanel.hidden && leaderEditPanel.style.left) {
    placeEditPanel(leaderEditPanel.offsetLeft, leaderEditPanel.offsetTop);
  }
});

closeEditPanelButton.addEventListener("click", () => {
  disableEditMode();

  if (currentSong && currentSection) {
    renderSong(currentSong, currentSection);
    return;
  }

  syncEditPanel();
});

songLockedToggle.addEventListener("change", () => {
  if (isEditModeEnabled()) {
    songLockedToggle.checked = isSongLocked();
    return;
  }

  setSongLocked(songLockedToggle.checked);
});

saveChordsButton.addEventListener("click", () => {
  saveChordChanges();
});

// "Other chord" box: a typed chord is used like a picker button.
function useTypedChord() {
  const text = newChordInput.value.trim();
  if (!text) {
    setEditStatus("Type a chord first", true);
    newChordInput.focus();
    return;
  }
  if (!window.SongChords.isChord(text)) {
    setEditStatus(`"${text}" is not a chord SongTime can read`, true);
    newChordInput.focus();
    return;
  }
  newChordInput.value = "";
  newChordInput.blur();
  chordOther.hidden = true;
  pickChord(text);
}

insertChordButton.addEventListener("click", useTypedChord);
newChordInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    useTypedChord();
  }
});

leaderEditActions.addEventListener("click", (event) => {
  const button = event.target.closest(".chord-button");
  if (!button || button.disabled) return;
  if (button.dataset.chord) {
    pickChord(button.dataset.chord);
  } else if (button.dataset.change) {
    applyChordChange(button.dataset.change);
  } else if (button.dataset.bassToggle) {
    const target = getSelectedChordText() || armedChord;
    const bass = target && window.SongChords.parseChord(target)?.bassName;
    if (bass) {
      // A slash chord: the button removes its bass note.
      applyChordChange(`/${bass}`);
      showBassNotes = false;
    } else {
      showBassNotes = !showBassNotes;
    }
    updateEditControls();
  } else if (button.dataset.otherToggle) {
    chordOther.hidden = !chordOther.hidden;
    updateEditControls();
    if (!chordOther.hidden) newChordInput.focus();
  } else if (button.dataset.bass) {
    applyChordChange(button.dataset.bass);
    showBassNotes = false;
    updateEditControls();
  }
});

songKeySelect.addEventListener("change", () => {
  saveSongKey(songKeySelect.value);
});

for (const select of [playKeySelect, editPlayKeySelect]) {
  select.addEventListener("change", () => sendPlayKey(select.value));
}

savePlayKeyButton.addEventListener("click", () => {
  saveSongInPlayKey();
});

deleteChordButton.addEventListener("click", () => {
  deleteSelectedChord();
});

copyChordsButton.addEventListener("click", () => {
  copyChordsFromSection(copyChordsSourceSelect.value);
});

resetChordsButton.addEventListener("click", () => {
  if (!currentSection) {
    return;
  }

  resetDraft(currentSection.content || "");
  disarmChord();
  clearSelectedChord();
  renderSong(currentSong, currentSection);
  setEditStatus("Draft reset");
});

songContent.addEventListener("pointerdown", startDrag);
songContent.addEventListener("click", (event) => {
  if (!isEditModeEnabled()) {
    return;
  }

  const marker = event.target.closest(".leader-chord-marker-draggable");
  if (marker) {
    if (insertMode) {
      replaceChordWithArmed(marker);
    } else {
      selectChord(marker);
    }
    return;
  }

  const track = event.target.closest(".leader-chord-track");
  // Tracks of other sections switch sections (handled below), never insert.
  if (!track || track.dataset.sectionId !== currentSection?.id) {
    return;
  }
  if (insertMode) {
    insertChordAtTrack(track, event.clientX);
  } else if (selectedChord) {
    clearSelectedChord();
    renderSong(currentSong, currentSection);
  }
});

window.addEventListener("keydown", (event) => {
  if (event.repeat) {
    return;
  }

  // Song controls (space, arrows, chord delete) pause while the menu is open.
  if (window.appMenu?.isOpen()) {
    return;
  }

  const target = event.target;
  if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
    return;
  }

  if (isEditModeEnabled() && selectedChord && (event.key === "Delete" || event.key === "Backspace")) {
    event.preventDefault();
    deleteSelectedChord();
    return;
  }

  if (isEditModeEnabled()) {
    return;
  }

  if (event.code === "Space" || event.key === " ") {
    event.preventDefault();
    goToNextLeaderStep();
    return;
  }

  if (event.key === "ArrowRight") {
    event.preventDefault();
    handleRightKey();
    return;
  }

  if (event.key === "ArrowLeft") {
    event.preventDefault();
    handleLeftKey();
    return;
  }

  if (event.key === "ArrowUp") {
    event.preventDefault();
    sendScrollSpeed(scrollSpeed - SCROLL_SPEED_STEP);
    return;
  }

  if (event.key === "ArrowDown") {
    event.preventDefault();
    handleDownKeyDown();
  }
});

window.addEventListener("keyup", (event) => {
  if (event.key !== "ArrowDown") {
    return;
  }
  if (isEditModeEnabled() || window.appMenu?.isOpen()) {
    cancelDownKey();
    return;
  }
  handleDownKeyUp();
});

// A key let go while the page was in the background never sends keyup.
window.addEventListener("blur", cancelDownKey);

if (songStage) {
  songStage.addEventListener("touchstart", handleSongStageTouchStart, { passive: true });
  songStage.addEventListener("touchmove", handleSongStageTouchMove, { passive: false });
  songStage.addEventListener("touchend", handleSongStageTouchEnd, { passive: true });
  songStage.addEventListener("touchcancel", clearSwipeState, { passive: true });
}

window.addEventListener("resize", () => {
  invalidateCharacterWidth();
  if (currentSong && currentSection) {
    renderSong(currentSong, currentSection);
  }
});

songContent.addEventListener("click", (event) => {
  if (!isEditModeEnabled()) {
    return;
  }

  const sectionCard = event.target.closest(".leader-section-card");
  if (sectionCard?.dataset.sectionId && sectionCard.dataset.sectionId !== currentSection?.id) {
    setCurrentSectionById(sectionCard.dataset.sectionId);
    renderSong(currentSong, currentSection);
    return;
  }
});

async function init() {
  const [songsResponse, setlistResponse] = await Promise.all([
    fetch("/api/songs"),
    fetch("/api/setlist"),
  ]);

  if (!songsResponse.ok) {
    throw new Error("Unable to load songs.");
  }

  if (!setlistResponse.ok) {
    throw new Error("Unable to load set list.");
  }

  const songsData = await songsResponse.json();
  const setlistData = await setlistResponse.json();
  renderSongOptions(songsData.songs);
  applySetlistPayload(setlistData);
  syncEditPanel();
  connect();
}

init().catch((error) => {
  songTitle.textContent = "Unable to load songs";
  songContent.textContent = error.message;
});

setScrollSpeed(scrollSpeed);
window.requestAnimationFrame(animateSongScroll);
