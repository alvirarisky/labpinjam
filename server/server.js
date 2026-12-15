'use strict';
require('dotenv').config();
process.env.TZ = process.env.TZ || 'Asia/Jakarta';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { open } = require('./db');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'labpinjam.db');
// Tanpa TURSO_DATABASE_URL (dev lokal): pakai file SQLite lokal lewat libSQL.
// Dengan TURSO_DATABASE_URL (produksi/Vercel): konek ke database Turso lewat jaringan.
const DB_URL = process.env.TURSO_DATABASE_URL || `file:${DB_FILE}`;
const DB_TOKEN = process.env.TURSO_AUTH_TOKEN;

// Rahasia sesi: dari env, atau dibuat sekali dan disimpan di data/.secret
// (fallback file ini hanya untuk dev lokal; di Vercel SESSION_SECRET wajib diisi lewat env,
// karena filesystem-nya tidak persisten antar invocation.)
function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const f = path.join(path.dirname(DB_FILE), '.secret');
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  const s = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, s, { mode: 0o600 });
  return s;
}

(async () => {
  const db = await open(DB_URL, DB_TOKEN);
  const app = createApp(db, {
    secret: secret(),
    secureCookie: process.env.COOKIE_SECURE === '1',
    allowReset: process.env.ALLOW_DEMO_RESET !== '0'
  });
  app.listen(PORT, () => console.log(`LabPinjam berjalan di http://localhost:${PORT} (DB: ${DB_URL})`));
})();
