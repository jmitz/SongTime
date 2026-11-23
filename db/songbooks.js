// Parses RFC 4180 CSV text (quoted fields, doubled quotes, CRLF) into rows.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  row.push(field);
  if (row.some((value) => value !== "")) rows.push(row);
  return rows;
}

// Reads songbook entries from CSV with a `song_id` column and a
// `song_number` (or `songbook_number`) column. Other columns are ignored.
function readSongbookCsv(text) {
  const [header = [], ...rows] = parseCsv(text.replace(/^﻿/, ""));
  const columns = header.map((name) => name.trim().toLowerCase());
  const numberColumn = columns.findIndex((name) => name === "song_number" || name === "songbook_number");
  const songColumn = columns.indexOf("song_id");
  if (numberColumn < 0 || songColumn < 0) {
    throw new Error("CSV needs a song_number (or songbook_number) column and a song_id column.");
  }

  return rows.map((row, index) => {
    const songNumber = Number(row[numberColumn]);
    const songId = Number(row[songColumn]);
    if (!Number.isInteger(songNumber) || songNumber < 1 || !Number.isInteger(songId)) {
      throw new Error(`CSV line ${index + 2}: song number and song ID must be whole numbers.`);
    }
    return { songNumber, songId };
  });
}

// Creates the named songbook if needed and replaces its entries, all in one
// transaction. Unknown song IDs or repeated numbers abort without changes.
function importSongbook(db, name, entries) {
  const bookName = String(name || "").trim();
  if (!bookName) throw new Error("Songbook name is required.");

  const songExists = db.prepare("SELECT 1 FROM songs WHERE id = ?");
  return db.transaction(() => {
    const seen = new Set();
    for (const { songNumber, songId } of entries) {
      if (seen.has(songNumber)) throw new Error(`Song number ${songNumber} appears more than once.`);
      seen.add(songNumber);
      if (!songExists.get(songId)) throw new Error(`Song number ${songNumber}: song ID ${songId} does not exist.`);
    }

    db.prepare(
      `INSERT INTO songbooks (name) VALUES (?)
       ON CONFLICT(name) DO UPDATE SET updated_at = CURRENT_TIMESTAMP`
    ).run(bookName);
    const songbookId = db.prepare("SELECT id FROM songbooks WHERE name = ?").get(bookName).id;
    db.prepare("DELETE FROM songbook_songs WHERE songbook_id = ?").run(songbookId);
    const insert = db.prepare("INSERT INTO songbook_songs (songbook_id, song_number, song_id) VALUES (?, ?, ?)");
    for (const { songNumber, songId } of entries) insert.run(songbookId, songNumber, songId);
    return { songbookId, count: entries.length };
  })();
}

module.exports = { parseCsv, readSongbookCsv, importSongbook };
