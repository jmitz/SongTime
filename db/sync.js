// Three-way merge of the Pi's song library into Rainier's (the master).
//
// `base` is the database both machines held after the last sync, `pi` is the
// Pi's current database, and `work` starts as a copy of Rainier's current
// database and receives the merged result. Rows are compared by content, not
// timestamps, because the Pi has no battery-backed clock.
//
// Rules: a change made on only one side is kept; when both sides changed the
// same row differently, Rainier wins and the Pi's version is reported as a
// conflict. Songs created on the Pi get new IDs if Rainier used the same ID.
// Performance history and the song speed log are never deleted by a sync.
// Songbooks are managed on Rainier only.

const SONG_FIELDS = ["title", "authors", "ccli_num", "lyrics_json", "section_order_json", "song_key"];
const AUDIT_FIELDS = ["audit_type", "initial", "chordPlay", "audit_status", "audit_note"];

function sameFields(a, b, fields) {
  return fields.every((field) => (a[field] ?? null) === (b[field] ?? null));
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function byKey(rows, key) {
  return new Map(rows.map((row) => [row[key], row]));
}

function readSongs(db) {
  return byKey(db.prepare("SELECT * FROM songs").all(), "id");
}

function readAudits(db) {
  return byKey(db.prepare("SELECT * FROM songaudit").all(), "song_id");
}

function readSetlist(db) {
  return db.prepare("SELECT song_id FROM setlist_entries ORDER BY position, id").all().map((row) => row.song_id);
}

function readEvents(db) {
  const songsByEvent = new Map();
  for (const row of db.prepare("SELECT * FROM performance_event_songs ORDER BY event_id, position, id").all()) {
    if (!songsByEvent.has(row.event_id)) songsByEvent.set(row.event_id, []);
    songsByEvent.get(row.event_id).push(row);
  }
  // An event is identified by its id and start time, so an id reused after a
  // deletion is not mistaken for the original event.
  return new Map(
    db.prepare("SELECT * FROM performance_events").all().map((event) => [
      `${event.id}|${event.started_at}`,
      { ...event, songs: songsByEvent.get(event.id) || [] },
    ]),
  );
}

function readSongbooks(db) {
  return db.prepare(
    `SELECT b.name, e.song_number, e.song_id FROM songbook_songs e
     JOIN songbooks b ON b.id = e.songbook_id ORDER BY b.name, e.song_number`,
  ).all();
}

// Comparable form of an event; song IDs pass through `mapSongId`.
function eventShape(event, mapSongId = (id) => id) {
  return {
    ended_at: event.ended_at,
    songs: event.songs.map((song) => [
      song.song_id == null ? null : mapSongId(song.song_id),
      song.title, song.authors, song.ccli_num, song.first_played_at,
      song.last_played_at, song.play_count, song.position,
    ]),
  };
}

function songLabel(row) {
  return `song ${row.id} "${row.title}"`;
}

function mergeDatabases({ base, pi, work }) {
  const report = { applied: [], conflicts: [], warnings: [] };
  const B = readSongs(base);
  const P = readSongs(pi);
  const R = readSongs(work);
  const BA = readAudits(base);
  const PA = readAudits(pi);
  const RA = readAudits(work);
  // Read Rainier's set list and history before song deletions cascade into them.
  const workListBefore = readSetlist(work);
  const RE = readEvents(work);
  const songIdMap = new Map(); // Pi song id -> merged song id, or null if gone

  const insertSong = work.prepare(
    `INSERT INTO songs (id, title, authors, ccli_num, lyrics_json, section_order_json, song_key, created_at, updated_at)
     VALUES (@id, @title, @authors, @ccli_num, @lyrics_json, @section_order_json, @song_key, @created_at, @updated_at)`,
  );
  const updateSong = work.prepare(
    `UPDATE songs SET title = @title, authors = @authors, ccli_num = @ccli_num, lyrics_json = @lyrics_json,
       section_order_json = @section_order_json, song_key = @song_key, updated_at = @updated_at WHERE id = @id`,
  );
  const deleteSong = work.prepare("DELETE FROM songs WHERE id = ?");
  const upsertAudit = work.prepare(
    `INSERT INTO songaudit (song_id, audit_type, initial, chordPlay, audit_status, audit_note, created_at, updated_at)
     VALUES (@song_id, @audit_type, @initial, @chordPlay, @audit_status, @audit_note, @created_at, @updated_at)
     ON CONFLICT(song_id) DO UPDATE SET audit_type = excluded.audit_type, initial = excluded.initial,
       chordPlay = excluded.chordPlay, audit_status = excluded.audit_status,
       audit_note = excluded.audit_note, updated_at = excluded.updated_at`,
  );

  const allIds = [...new Set([...B.keys(), ...P.keys(), ...R.keys()])].sort((a, b) => a - b);
  let nextId = (allIds.at(-1) ?? 0) + 1;

  work.transaction(() => {
    // Songs, with each song's audit flags merged alongside it.
    for (const id of allIds) {
      const b = B.get(id);
      const p = P.get(id);
      const r = R.get(id);

      if (b) {
        if (!p && !r) continue;
        if (!p) {
          if (sameFields(r, b, SONG_FIELDS)) {
            deleteSong.run(id);
            report.applied.push(`Deleted ${songLabel(b)} (deleted on the Pi)`);
          } else {
            report.conflicts.push({ kind: "song", id, message: `${songLabel(r)} was deleted on the Pi but edited on Rainier; kept Rainier's version` });
          }
          continue;
        }
        if (!r) {
          songIdMap.set(id, null);
          if (!sameFields(p, b, SONG_FIELDS)) {
            report.conflicts.push({ kind: "song", id, message: `${songLabel(p)} was deleted on Rainier but edited on the Pi; left deleted`, pi: p });
          }
          continue;
        }

        songIdMap.set(id, id);
        const piChanged = !sameFields(p, b, SONG_FIELDS);
        const rainierChanged = !sameFields(r, b, SONG_FIELDS);
        if (piChanged && !rainierChanged) {
          updateSong.run(p);
          report.applied.push(`Updated ${songLabel(p)} from the Pi`);
        } else if (piChanged && rainierChanged && !sameFields(p, r, SONG_FIELDS)) {
          report.conflicts.push({ kind: "song", id, message: `${songLabel(r)} was edited on both machines; kept Rainier's version`, pi: p });
        }

        const pa = PA.get(id);
        const ba = BA.get(id) || {};
        const ra = RA.get(id) || {};
        if (pa && !sameFields(pa, ba, AUDIT_FIELDS)) {
          if (sameFields(ra, ba, AUDIT_FIELDS)) {
            upsertAudit.run(pa);
            report.applied.push(`Updated review flags for ${songLabel(p)} from the Pi`);
          } else if (!sameFields(pa, ra, AUDIT_FIELDS)) {
            report.conflicts.push({ kind: "audit", id, message: `Review flags for ${songLabel(r)} changed on both machines; kept Rainier's`, pi: pa });
          }
        }
        continue;
      }

      // Not in the base: created since the last sync.
      if (!p) continue;
      if (r && sameFields(p, r, SONG_FIELDS)) {
        songIdMap.set(id, id);
        continue;
      }
      const newId = r ? nextId++ : id;
      insertSong.run({ ...p, id: newId });
      const pa = PA.get(id);
      if (pa) upsertAudit.run({ ...pa, song_id: newId });
      songIdMap.set(id, newId);
      report.applied.push(
        newId === id
          ? `Added ${songLabel(p)} from the Pi`
          : `Added "${p.title}" from the Pi as song ${newId} (song ${id} was already used on Rainier)`,
      );
    }

    const existsInWork = work.prepare("SELECT 1 FROM songs WHERE id = ?");
    const mapSongId = (piId) => {
      const mapped = songIdMap.has(piId) ? songIdMap.get(piId) : piId;
      return mapped != null && existsInWork.get(mapped) ? mapped : null;
    };

    // Set list: taken whole from whichever side changed it.
    const baseList = readSetlist(base);
    const piList = readSetlist(pi);
    const workList = readSetlist(work);
    const mappedPiList = piList.map(mapSongId).filter((id) => id != null);
    if (!sameJson(piList, baseList) && !sameJson(mappedPiList, workList)) {
      if (sameJson(workListBefore, baseList)) {
        work.prepare("DELETE FROM setlist_entries").run();
        const insert = work.prepare("INSERT INTO setlist_entries (song_id, position) VALUES (?, ?)");
        mappedPiList.forEach((songId, position) => insert.run(songId, position));
        report.applied.push(`Replaced the set list with the Pi's (${mappedPiList.length} songs)`);
      } else {
        report.conflicts.push({ kind: "setlist", message: "The set list changed on both machines; kept Rainier's", pi: piList });
      }
    }

    // Performance history (CCLI log).
    const BE = readEvents(base);
    const PE = readEvents(pi);
    const insertEvent = work.prepare(
      `INSERT INTO performance_events (started_at, ended_at, created_at, updated_at)
       VALUES (@started_at, @ended_at, @created_at, @updated_at)`,
    );
    const updateEvent = work.prepare("UPDATE performance_events SET ended_at = @ended_at, updated_at = @updated_at WHERE id = @id");
    const deleteEventSongs = work.prepare("DELETE FROM performance_event_songs WHERE event_id = ?");
    const insertEventSong = work.prepare(
      `INSERT INTO performance_event_songs (event_id, song_id, title, authors, ccli_num, first_played_at,
         last_played_at, play_count, position, created_at, updated_at)
       VALUES (@event_id, @song_id, @title, @authors, @ccli_num, @first_played_at,
         @last_played_at, @play_count, @position, @created_at, @updated_at)`,
    );
    const copyEventSongs = (eventId, songs) => {
      for (const song of songs) {
        insertEventSong.run({ ...song, event_id: eventId, song_id: song.song_id == null ? null : mapSongId(song.song_id) });
      }
    };

    for (const [key, pe] of PE) {
      const be = BE.get(key);
      const re = RE.get(key);
      if (be) {
        if (!re) {
          if (!sameJson(eventShape(pe), eventShape(be))) {
            report.conflicts.push({ kind: "performance", message: `Event started ${pe.started_at} was deleted on Rainier but changed on the Pi; left deleted`, pi: pe });
          }
          continue;
        }
        const piChanged = !sameJson(eventShape(pe), eventShape(be));
        const rainierChanged = !sameJson(eventShape(re), eventShape(be));
        if (piChanged && !rainierChanged) {
          updateEvent.run({ id: re.id, ended_at: pe.ended_at, updated_at: pe.updated_at });
          deleteEventSongs.run(re.id);
          copyEventSongs(re.id, pe.songs);
          report.applied.push(`Updated performance event started ${pe.started_at} from the Pi`);
        } else if (piChanged && rainierChanged && !sameJson(eventShape(pe, mapSongId), eventShape(re))) {
          report.conflicts.push({ kind: "performance", message: `Event started ${pe.started_at} changed on both machines; kept Rainier's`, pi: pe });
        }
        continue;
      }
      if (re && sameJson(eventShape(pe, mapSongId), eventShape(re))) continue;
      const eventId = Number(insertEvent.run(pe).lastInsertRowid);
      copyEventSongs(eventId, pe.songs);
      report.applied.push(`Added performance event started ${pe.started_at} from the Pi (${pe.songs.length} songs)`);
    }
    for (const [key, be] of BE) {
      if (!PE.has(key) && RE.has(key)) {
        report.warnings.push(`Performance event started ${be.started_at} was deleted on the Pi; kept on Rainier (a sync never deletes history)`);
      }
    }
    const active = work.prepare("SELECT COUNT(*) AS count FROM performance_events WHERE ended_at IS NULL").get().count;
    if (active > 1) report.warnings.push(`${active} performance events are still open; stop performing on the leader page to close them`);

    // Song speed log: rows are only ever added; the Pi's new rows are copied.
    const hasSpeedLog = (db) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'song_speed_log'").get());
    if (hasSpeedLog(pi)) {
      if (!hasSpeedLog(work)) {
        report.warnings.push("Rainier's database has no song speed log yet; restart SongTime on Rainier, then sync again to copy the Pi's speeds");
      } else {
        const haveUid = work.prepare("SELECT 1 FROM song_speed_log WHERE uid = ?");
        const insertSpeed = work.prepare(
          `INSERT INTO song_speed_log (uid, song_id, title, performance_started_at, average_speed, scroll_seconds, recorded_at)
           VALUES (@uid, @song_id, @title, @performance_started_at, @average_speed, @scroll_seconds, @recorded_at)`,
        );
        let added = 0;
        for (const row of pi.prepare("SELECT * FROM song_speed_log ORDER BY id").all()) {
          if (haveUid.get(row.uid)) continue;
          insertSpeed.run({ ...row, song_id: row.song_id == null ? null : mapSongId(row.song_id) });
          added += 1;
        }
        if (added) report.applied.push(`Added ${added} song speed${added === 1 ? "" : "s"} from the Pi`);
      }
    }

    if (!sameJson(readSongbooks(pi), readSongbooks(base))) {
      report.warnings.push("Songbook numbers changed on the Pi; songbooks are managed on Rainier, so those changes were not copied");
    }

    if (work.pragma("foreign_key_check").length) throw new Error("Merged database has broken references; nothing was changed.");
  })();

  return report;
}

module.exports = { mergeDatabases };
