#!/usr/bin/env node
// Sync the song library between Rainier (master) and the Raspberry Pi.
//
//   node scripts/sync-pi.js --init       first time: give the Pi Rainier's database
//   node scripts/sync-pi.js --dry-run    show what a sync would change; touches nothing
//   node scripts/sync-pi.js              merge the Pi's changes into Rainier, then
//                                        copy the merged library back to the Pi
//   --host <ssh-host>                    default: songtime
//
// Both apps are stopped while the databases are swapped, then started again.
// Every sync first backs up both databases under data/sync/backups/.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const Database = require("better-sqlite3");
const { migrateDatabase } = require("../db/migrations");
const { mergeDatabases } = require("../db/sync");

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const hostIndex = args.indexOf("--host");
const host = hostIndex >= 0 ? args[hostIndex + 1] : "songtime";
const init = flag("--init");
const dryRun = flag("--dry-run");
if (flag("--help") || !host || (init && dryRun)) {
  console.log(fs.readFileSync(__filename, "utf8").split("\n").slice(1, 12).join("\n").replace(/^\/\/ ?/gm, ""));
  process.exit(flag("--help") ? 0 : 1);
}

const repoRoot = path.resolve(__dirname, "..");
const dbPath = path.join(repoRoot, "data", "songlist.db");
const syncDir = path.join(repoRoot, "data", "sync");
const basePath = path.join(syncDir, "pi-base.db");
const backupDir = path.join(syncDir, "backups");
const remoteDb = "$HOME/SongTime/data/songlist.db";

function run(command, commandArgs, options = {}) {
  return execFileSync(command, commandArgs, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options });
}
// Look the Pi up once (songtime.local -> IP) and connect to that address, so a
// slow .local lookup can't make ssh or scp fail part way through a sync.
function findPi() {
  try {
    const [ip, name] = run(path.join(__dirname, "pi-address.sh"), [host], { stdio: ["ignore", "pipe", "inherit"] }).trim().split(/\s+/);
    return ["-o", `HostName=${ip}`, "-o", `HostKeyAlias=${name}`];
  } catch {
    throw new Error(`Could not find the Pi (${host}) on the network.`);
  }
}
let piOptions = [];
const ssh = (command) => run("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", ...piOptions, host, command]);
const scp = (from, to) => run("scp", ["-q", "-o", "BatchMode=yes", ...piOptions, from, to]);
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");

async function snapshot(source, destination) {
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(destination);
  } finally {
    db.close();
  }
}

function snapshotPi(destination) {
  const remoteTmp = `/tmp/songtime-sync-${process.pid}.db`;
  ssh(`python3 -c 'import sqlite3, sys
s = sqlite3.connect("file:" + sys.argv[1] + "?mode=ro", uri=True)
d = sqlite3.connect(sys.argv[2]); s.backup(d); d.close()' "${remoteDb}" ${remoteTmp}`);
  try {
    scp(`${host}:${remoteTmp}`, destination);
  } finally {
    ssh(`rm -f ${remoteTmp}`);
  }
}

function rainierAppRunning() {
  try {
    return run("docker", ["compose", "ps", "--status", "running", "--quiet", "songlist-app"], { cwd: repoRoot }).trim() !== "";
  } catch {
    return false;
  }
}

async function healthy() {
  try {
    return (await fetch("http://localhost:3000/health", { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}

function printReport(report) {
  const sections = [["Changes", report.applied], ["Conflicts (kept Rainier's version)", report.conflicts.map((c) => c.message)], ["Notes", report.warnings]];
  for (const [heading, lines] of sections) {
    if (!lines.length) continue;
    console.log(`\n${heading}:`);
    for (const line of lines) console.log(`  - ${line}`);
  }
  if (!report.applied.length && !report.conflicts.length && !report.warnings.length) console.log("\nNo changes on the Pi since the last sync.");
}

async function main() {
  if (!fs.existsSync(dbPath)) throw new Error(`Rainier database not found: ${dbPath}`);
  if (!init && !fs.existsSync(basePath)) throw new Error("No sync base yet. Run once with --init to give the Pi Rainier's database.");
  fs.mkdirSync(backupDir, { recursive: true });
  piOptions = findPi();
  console.log(`Pi found at ${piOptions[1].slice("HostName=".length)}`);
  ssh("true");

  const time = stamp();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "songtime-sync-"));
  const workPath = path.join(syncDir, `work-${time}.db`);
  let stoppedRainier = false;
  let stoppedPi = false;

  try {
    if (!dryRun) {
      if (rainierAppRunning()) {
        console.log("Stopping SongTime on Rainier...");
        run("docker", ["compose", "stop", "songlist-app"], { cwd: repoRoot });
        stoppedRainier = true;
      }
      if (await healthy()) throw new Error("A SongTime app is still running on Rainier outside Docker Compose; stop it and retry.");
      if (ssh("systemctl is-active songtime || true").trim() === "active") {
        console.log("Stopping SongTime on the Pi...");
        try {
          ssh("sudo -n systemctl stop songtime");
        } catch {
          throw new Error("The Pi did not allow stopping songtime without a password. Update its sudoers rule (see README: Sync With the Raspberry Pi).");
        }
        stoppedPi = true;
      }
    }

    const piCopy = path.join(tmpDir, "pi.db");
    snapshotPi(piCopy);
    await snapshot(dbPath, workPath);
    if (!dryRun) {
      fs.copyFileSync(workPath, path.join(backupDir, `${time}-rainier.db`));
      fs.copyFileSync(piCopy, path.join(backupDir, `${time}-pi.db`));
    }

    const work = new Database(workPath);
    let report;
    try {
      migrateDatabase(work);
      if (init) {
        report = { applied: ["Initialized: the Pi receives Rainier's database"], conflicts: [], warnings: [] };
      } else {
        const baseCopy = path.join(tmpDir, "base.db");
        fs.copyFileSync(basePath, baseCopy);
        const base = new Database(baseCopy);
        const pi = new Database(piCopy);
        try {
          migrateDatabase(base);
          migrateDatabase(pi);
          report = mergeDatabases({ base, pi, work });
        } finally {
          base.close();
          pi.close();
        }
      }
      // Ship a single self-contained file; the apps switch it back to WAL on start.
      work.pragma("journal_mode = DELETE");
    } finally {
      work.close();
    }

    printReport(report);
    if (dryRun) {
      console.log("\nDry run: nothing was changed on either machine.");
      return;
    }
    if (report.conflicts.length) {
      const conflictPath = path.join(syncDir, `conflicts-${time}.json`);
      fs.writeFileSync(conflictPath, `${JSON.stringify(report.conflicts, null, 2)}\n`);
      console.log(`\nThe Pi's versions of conflicting items are saved in ${path.relative(repoRoot, conflictPath)}`);
    }

    console.log("\nCopying the merged library to the Pi...");
    scp(workPath, `${host}:SongTime/data/songlist.db.sync-new`);
    ssh("cd ~/SongTime/data && rm -f songlist.db-wal songlist.db-shm && mv songlist.db.sync-new songlist.db");
    for (const suffix of ["-wal", "-shm"]) fs.rmSync(dbPath + suffix, { force: true });
    fs.renameSync(workPath, dbPath);
    fs.copyFileSync(dbPath, basePath);
    console.log(`Sync complete. Backups: ${path.relative(repoRoot, backupDir)}/${time}-*.db`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(workPath, { force: true });
    if (stoppedPi) {
      try {
        ssh("sudo -n systemctl start songtime");
        console.log("Started SongTime on the Pi.");
      } catch (error) {
        console.error(`Could not start SongTime on the Pi: ${error.message}`);
        process.exitCode = 1;
      }
    }
    if (stoppedRainier) {
      run("docker", ["compose", "start", "songlist-app"], { cwd: repoRoot });
      console.log("Started SongTime on Rainier.");
    }
  }
}

main().catch((error) => {
  console.error(`Sync failed: ${error.stderr?.trim() || error.message}`);
  process.exitCode = 1;
});
