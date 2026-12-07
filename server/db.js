'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// Tanggal "hari ini" mengikuti zona waktu server (default Asia/Jakarta, lihat server.js)
function addDays(n) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return iso(d); }
const today = () => addDays(0);

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  const ada = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='pengguna'").get();
  if (!ada) { migrate(db); seed(db); }
  return db;
}

function migrate(db) {
  const dir = path.join(__dirname, 'sql');
  const files = fs.readdirSync(dir).filter(f => /^\d+_.*\.sql$/.test(f)).sort();
  db.transaction(() => { for (const f of files) db.exec(fs.readFileSync(path.join(dir, f), 'utf8')); })();
}

// Data demo setara seed() di prototipe (dari database/sqlite/seed_demo.sql).
// Peminjaman dibuat lewat alur status sebenarnya, jadi stok dihitung trigger.
function seed(db) {
  const sql = fs.readFileSync(path.join(__dirname, 'sql', 'seed', 'seed_demo.sql'), 'utf8');
  db.transaction(() => db.exec(sql))();
}

function reset(db) {
  db.pragma('foreign_keys = OFF');
  db.transaction(() => {
    const objs = db.prepare("SELECT type, name FROM sqlite_master WHERE type IN ('table','trigger','index','view') AND name NOT LIKE 'sqlite_%'").all();
    for (const o of objs.filter(o => o.type === 'trigger')) db.exec(`DROP TRIGGER IF EXISTS "${o.name}"`);
    for (const o of objs.filter(o => o.type === 'view')) db.exec(`DROP VIEW IF EXISTS "${o.name}"`);
    for (const o of objs.filter(o => o.type === 'table')) db.exec(`DROP TABLE IF EXISTS "${o.name}"`);
  })();
  db.pragma('foreign_keys = ON');
  migrate(db); seed(db);
}

module.exports = { open, reset, today, addDays };
