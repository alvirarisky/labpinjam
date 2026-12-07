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

// Rahasia sesi: dari env, atau dibuat sekali dan disimpan di data/.secret
function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const f = path.join(path.dirname(DB_FILE), '.secret');
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  const s = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, s, { mode: 0o600 });
  return s;
}

const db = open(DB_FILE);
const app = createApp(db, {
  secret: secret(),
  secureCookie: process.env.COOKIE_SECURE === '1',
  allowReset: process.env.ALLOW_DEMO_RESET !== '0'
});
app.listen(PORT, () => console.log(`LabPinjam berjalan di http://localhost:${PORT} (DB: ${DB_FILE})`));
