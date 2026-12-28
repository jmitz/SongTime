const { test } = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { migrateDatabase } = require("../db/migrations");
const { mergeDatabases } = require("../db/sync");
const { importSongbook } = require("../db/songbooks");

// A base library of three songs, copied to independent Rainier and Pi databases.
function setup() {
  const base = new Database(":memory:");
  migrateDatabase(base);
  for (const id of [1, 2, 3]) {
    base.prepare("INSERT INTO songs (id, title, lyrics_json, section_order_json) VALUES (?, ?, '{}', '[]')").run(id, `Song ${id}`);
    base.prepare("INSERT INTO songaudit (song_id) VALUES (?)").run(id);
  }
  base.prepare("INSERT INTO setlist_entries (song_id, position) VALUES (1, 0), (2, 1)").run();
  const copy = () => new Database(base.serialize());
  return { base, rainier: copy(), pi: copy() };
}

const title = (db, id) => db.prepare("SELECT title FROM songs WHERE id = ?").get(id)?.title;
const setlist = (db) => db.prepare("SELECT song_id FROM setlist_entries ORDER BY position").all().map((row) => row.song_id);
const merge = ({ base, rainier, pi }) => mergeDatabases({ base, pi, work: rainier });

test("one-sided song edits are kept and Pi edits are copied to Rainier", () => {
  const dbs = setup();
  dbs.pi.prepare("UPDATE songs SET title = 'Pi edit' WHERE id = 1").run();
  dbs.rainier.prepare("UPDATE songs SET title = 'Rainier edit' WHERE id = 2").run();
  const report = merge(dbs);
  assert.equal(title(dbs.rainier, 1), "Pi edit");
  assert.equal(title(dbs.rainier, 2), "Rainier edit");
  assert.equal(report.conflicts.length, 0);
});

test("conflicting edits keep Rainier's version and report the Pi's", () => {
  const dbs = setup();
  dbs.pi.prepare("UPDATE songs SET title = 'Pi edit' WHERE id = 1").run();
  dbs.rainier.prepare("UPDATE songs SET title = 'Rainier edit' WHERE id = 1").run();
  const report = merge(dbs);
  assert.equal(title(dbs.rainier, 1), "Rainier edit");
  assert.equal(report.conflicts.length, 1);
  assert.equal(report.conflicts[0].pi.title, "Pi edit");
});

test("identical edits on both machines are not conflicts", () => {
  const dbs = setup();
  for (const db of [dbs.pi, dbs.rainier]) db.prepare("UPDATE songs SET title = 'Same' WHERE id = 1").run();
  assert.equal(merge(dbs).conflicts.length, 0);
});

test("deletions on the Pi apply unless Rainier edited the song", () => {
  const dbs = setup();
  dbs.pi.prepare("DELETE FROM songs WHERE id IN (2, 3)").run();
  dbs.rainier.prepare("UPDATE songs SET title = 'Rainier edit' WHERE id = 3").run();
  const report = merge(dbs);
  assert.equal(title(dbs.rainier, 2), undefined);
  assert.equal(title(dbs.rainier, 3), "Rainier edit");
  assert.equal(report.conflicts.length, 1);
  assert.deepEqual(setlist(dbs.rainier), [1], "set list follows the deleted song");
});

test("a song deleted on Rainier but edited on the Pi stays deleted and is reported", () => {
  const dbs = setup();
  dbs.rainier.prepare("DELETE FROM songs WHERE id = 3").run();
  dbs.pi.prepare("UPDATE songs SET title = 'Pi edit' WHERE id = 3").run();
  const report = merge(dbs);
  assert.equal(title(dbs.rainier, 3), undefined);
  assert.equal(report.conflicts[0].pi.title, "Pi edit");
});

test("new Pi songs get fresh IDs when Rainier used the same ID, and references follow", () => {
  const dbs = setup();
  dbs.rainier.prepare("INSERT INTO songs (id, title, lyrics_json, section_order_json) VALUES (4, 'Rainier new', '{}', '[]')").run();
  dbs.pi.prepare("INSERT INTO songs (id, title, lyrics_json, section_order_json) VALUES (4, 'Pi new', '{}', '[]')").run();
  dbs.pi.prepare("INSERT INTO songaudit (song_id, initial, chordPlay) VALUES (4, 1, 1)").run();
  dbs.pi.prepare("INSERT INTO songs (id, title, lyrics_json, section_order_json) VALUES (5, 'Pi second', '{}', '[]')").run();
  dbs.pi.prepare("DELETE FROM setlist_entries").run();
  dbs.pi.prepare("INSERT INTO setlist_entries (song_id, position) VALUES (4, 0), (5, 1)").run();
  dbs.pi.prepare("INSERT INTO performance_events (id, started_at, ended_at) VALUES (1, '2026-12-20 18:00:00', '2026-12-20 19:00:00')").run();
  dbs.pi.prepare("INSERT INTO performance_event_songs (event_id, song_id, title, position) VALUES (1, 4, 'Pi new', 0)").run();

  const report = merge(dbs);
  assert.equal(title(dbs.rainier, 4), "Rainier new");
  assert.equal(title(dbs.rainier, 5), "Pi second", "free IDs are kept");
  const piNew = dbs.rainier.prepare("SELECT id FROM songs WHERE title = 'Pi new'").get().id;
  assert.equal(piNew, 6);
  assert.deepEqual(dbs.rainier.prepare("SELECT initial, chordPlay FROM songaudit WHERE song_id = ?").get(piNew), { initial: 1, chordPlay: 1 });
  assert.deepEqual(setlist(dbs.rainier), [piNew, 5]);
  assert.equal(dbs.rainier.prepare("SELECT song_id FROM performance_event_songs").get().song_id, piNew);
  assert.equal(report.conflicts.length, 0);
});

test("review flags changed on the Pi are copied", () => {
  const dbs = setup();
  dbs.pi.prepare("UPDATE songaudit SET initial = 1, chordPlay = 1 WHERE song_id = 2").run();
  merge(dbs);
  assert.deepEqual(dbs.rainier.prepare("SELECT initial, chordPlay FROM songaudit WHERE song_id = 2").get(), { initial: 1, chordPlay: 1 });
});

test("set lists come from the side that changed them; both changed keeps Rainier's", () => {
  const dbs = setup();
  dbs.pi.prepare("DELETE FROM setlist_entries").run();
  dbs.pi.prepare("INSERT INTO setlist_entries (song_id, position) VALUES (3, 0)").run();
  merge(dbs);
  assert.deepEqual(setlist(dbs.rainier), [3]);

  const both = setup();
  both.pi.prepare("DELETE FROM setlist_entries").run();
  both.rainier.prepare("DELETE FROM setlist_entries WHERE song_id = 2").run();
  const report = merge(both);
  assert.deepEqual(setlist(both.rainier), [1]);
  assert.equal(report.conflicts[0].kind, "setlist");
});

test("performance history from the Pi is added or updated, and never deleted", () => {
  const dbs = setup();
  for (const db of [dbs.base, dbs.rainier, dbs.pi]) {
    db.prepare("INSERT INTO performance_events (id, started_at) VALUES (1, '2026-12-01 10:00:00'), (2, '2026-12-02 10:00:00')").run();
    db.prepare("INSERT INTO performance_event_songs (event_id, song_id, title, position) VALUES (1, 1, 'Song 1', 0)").run();
  }
  dbs.pi.prepare("UPDATE performance_events SET ended_at = '2026-12-01 11:00:00' WHERE id = 1").run();
  dbs.pi.prepare("UPDATE performance_event_songs SET play_count = 2 WHERE event_id = 1").run();
  dbs.pi.prepare("DELETE FROM performance_events WHERE id = 2").run();
  // Rainier also started an event that reused id 3 from a different time.
  dbs.rainier.prepare("INSERT INTO performance_events (id, started_at) VALUES (3, '2026-12-05 10:00:00')").run();
  dbs.pi.prepare("INSERT INTO performance_events (id, started_at, ended_at) VALUES (3, '2026-12-06 10:00:00', '2026-12-06 11:00:00')").run();

  const report = merge(dbs);
  const event1 = dbs.rainier.prepare("SELECT ended_at FROM performance_events WHERE id = 1").get();
  assert.equal(event1.ended_at, "2026-12-01 11:00:00");
  assert.equal(dbs.rainier.prepare("SELECT play_count FROM performance_event_songs WHERE event_id = 1").get().play_count, 2);
  assert.ok(dbs.rainier.prepare("SELECT 1 FROM performance_events WHERE id = 2").get(), "deleted history is kept");
  assert.deepEqual(
    dbs.rainier.prepare("SELECT started_at FROM performance_events WHERE id >= 3 ORDER BY started_at").all().map((row) => row.started_at),
    ["2026-12-05 10:00:00", "2026-12-06 10:00:00"],
  );
  assert.equal(report.warnings.filter((w) => w.includes("deleted on the Pi")).length, 1);
});

test("an unchanged Pi changes nothing, and songbook edits on the Pi are only reported", () => {
  const dbs = setup();
  const before = dbs.rainier.serialize();
  const quiet = merge({ ...dbs });
  assert.deepEqual(quiet, { applied: [], conflicts: [], warnings: [] });
  assert.deepEqual(dbs.rainier.serialize(), before);

  importSongbook(dbs.pi, "Pi book", [{ songNumber: 1, songId: 1 }]);
  const report = merge(dbs);
  assert.equal(dbs.rainier.prepare("SELECT COUNT(*) AS count FROM songbooks").get().count, 0);
  assert.equal(report.warnings.length, 1);
});

test("a key set on the Pi is copied to Rainier", () => {
  const dbs = setup();
  dbs.pi.prepare("UPDATE songs SET song_key = 'D' WHERE id = 1").run();
  const report = merge(dbs);
  assert.equal(dbs.rainier.prepare("SELECT song_key FROM songs WHERE id = 1").get().song_key, "D");
  assert.equal(report.conflicts.length, 0);
});

test("song speeds logged on the Pi are added once, following the Pi's new song IDs", () => {
  const dbs = setup();
  const addSpeed = (db, uid, songId, speed) =>
    db.prepare("INSERT INTO song_speed_log (uid, song_id, title, average_speed, scroll_seconds) VALUES (?, ?, ?, ?, 60)")
      .run(uid, songId, title(db, songId) || `Song ${songId}`, speed);
  addSpeed(dbs.base, "both", 1, 10);
  for (const db of [dbs.rainier, dbs.pi]) addSpeed(db, "both", 1, 10);
  addSpeed(dbs.rainier, "rainier-only", 2, 12);
  addSpeed(dbs.pi, "pi-only", 2, 14);
  // A song added on the Pi as 4, while Rainier also added a song 4.
  dbs.rainier.prepare("INSERT INTO songs (id, title, lyrics_json, section_order_json) VALUES (4, 'Rainier new', '{}', '[]')").run();
  dbs.pi.prepare("INSERT INTO songs (id, title, lyrics_json, section_order_json) VALUES (4, 'Pi new', '{}', '[]')").run();
  addSpeed(dbs.pi, "pi-new-song", 4, 16);

  const report = merge(dbs);
  const rows = dbs.rainier.prepare("SELECT uid, song_id, average_speed FROM song_speed_log ORDER BY uid").all();
  assert.deepEqual(rows.map((row) => row.uid), ["both", "pi-new-song", "pi-only", "rainier-only"]);
  const piNewId = dbs.rainier.prepare("SELECT id FROM songs WHERE title = 'Pi new'").get().id;
  assert.notEqual(piNewId, 4);
  assert.equal(rows.find((row) => row.uid === "pi-new-song").song_id, piNewId);
  assert.ok(report.applied.includes("Added 2 song speeds from the Pi"));

  // Syncing again adds nothing.
  const again = mergeDatabases({ base: dbs.base, pi: dbs.pi, work: dbs.rainier });
  assert.equal(dbs.rainier.prepare("SELECT COUNT(*) AS n FROM song_speed_log").get().n, 4);
  assert.ok(!again.applied.some((line) => line.includes("song speed")));
});
