'use strict';
// Entry point Vercel: satu serverless function untuk semua rute /api/*.
// File statis di public/ dilayani langsung oleh Vercel, tidak lewat sini.
require('dotenv').config();
process.env.TZ = process.env.TZ || 'Asia/Jakarta';
const { open } = require('../server/db');
const { createApp } = require('../server/app');

let appPromise;
function getApp() {
  if (!appPromise) {
    if (!process.env.SESSION_SECRET) {
      throw new Error('SESSION_SECRET belum diisi. Wajib diset di environment variable Vercel.');
    }
    appPromise = open(process.env.TURSO_DATABASE_URL, process.env.TURSO_AUTH_TOKEN).then(db => createApp(db, {
      secret: process.env.SESSION_SECRET,
      secureCookie: true,
      allowReset: process.env.ALLOW_DEMO_RESET === '1'
    }));
  }
  return appPromise;
}

module.exports = async (req, res) => {
  const app = await getApp();
  return app(req, res);
};
