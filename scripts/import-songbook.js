#!/usr/bin/env node
// Usage: node scripts/import-songbook.js "<songbook name>" <entries.csv> [--db path]
// Re-running with the same name replaces that songbook's numbers.
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const { migrateDatabase } = require("../db/migrations");
const { readSongbookCsv, importSongbook } = require("../db/songbooks");

const args = process.argv.slice(2);
const dbFlag = args.indexOf("--db");
const dbPath = dbFlag >= 0 ? args.splice(dbFlag, 2)[1] : process.env.SQLITE_PATH || path.join(__dirname, "..", "data", "songlist.db");
const [name, csvPath] = args;

if (!name || !csvPath) {
  console.error('Usage: node scripts/import-songbook.js "<songbook name>" <entries.csv> [--db path]');
  process.exit(1);
}
if (!fs.existsSync(dbPath)) {
  console.error(`Database not found: ${dbPath}`);
  process.exit(1);
}

const db = new Database(dbPath);
try {
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrateDatabase(db);
  const { songbookId, count } = importSongbook(db, name, readSongbookCsv(fs.readFileSync(csvPath, "utf8")));
  console.log(`Imported ${count} songs into songbook ${songbookId} "${name}".`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
