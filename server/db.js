'use strict';
const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');

const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// Tanggal "hari ini" mengikuti zona waktu server (default Asia/Jakarta, lihat server.js)
function addDays(n) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return iso(d); }
const today = () => addDays(0);

async function open(url, authToken) {
  if (url.startsWith('file:') && url !== 'file::memory:') {
    fs.mkdirSync(path.dirname(url.slice('file:'.length)), { recursive: true });
  }
  const db = createClient(authToken ? { url, authToken } : { url });
  await db.execute('PRAGMA foreign_keys = ON');
  const { rows } = await db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='pengguna'");
  if (!rows.length) { await migrate(db); await seed(db); }
  return db;
}

async function migrate(db) {
  const dir = path.join(__dirname, 'sql');
  const files = fs.readdirSync(dir).filter(f => /^\d+_.*\.sql$/.test(f)).sort();
  for (const f of files) await db.executeMultiple(fs.readFileSync(path.join(dir, f), 'utf8'));
}

// Data demo setara seed() di prototipe (dari database/sqlite/seed_demo.sql).
// Peminjaman dibuat lewat alur status sebenarnya, jadi stok dihitung trigger.
async function seed(db) {
  const sql = fs.readFileSync(path.join(__dirname, 'sql', 'seed', 'seed_demo.sql'), 'utf8');
  await db.executeMultiple(sql);
}

async function reset(db) {
  await db.execute('PRAGMA foreign_keys = OFF');
  const { rows: objs } = await db.execute("SELECT type, name FROM sqlite_master WHERE type IN ('table','trigger','index','view') AND name NOT LIKE 'sqlite_%'");
  for (const o of objs.filter(o => o.type === 'trigger')) await db.execute(`DROP TRIGGER IF EXISTS "${o.name}"`);
  for (const o of objs.filter(o => o.type === 'view')) await db.execute(`DROP VIEW IF EXISTS "${o.name}"`);
  for (const o of objs.filter(o => o.type === 'table')) await db.execute(`DROP TABLE IF EXISTS "${o.name}"`);
  await db.execute('PRAGMA foreign_keys = ON');
  await migrate(db); await seed(db);
}

module.exports = { open, reset, today, addDays };
