'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const { today, reset } = require('./db');

const MAX_HARI = 14;
const KATEGORI = ['Presentasi', 'Mikrokontroler', 'Jaringan', 'Kabel & Adaptor', 'Multimedia', 'Lainnya'];
const KONDISI = ['Baik', 'Rusak ringan', 'Rusak berat', 'Hilang'];
const SESI_JAM = 8;
const DUMMY_HASH = bcrypt.hashSync('tidak-dipakai', 10);

class HttpError extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields; }
}
const fail = (status, message, fields) => { throw new HttpError(status, message, fields); };

function createApp(db, opts = {}) {
  const secret = opts.secret || crypto.randomBytes(32).toString('hex');
  const allowReset = opts.allowReset !== false;
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
    next();
  });

  // ---------- CSRF: tolak request yang mengubah data jika asalnya bukan halaman sendiri ----------
  // Cookie sesi sudah SameSite=Strict (mencegah browser mengirimkannya lintas situs), ini lapisan
  // tambahan: browser selalu mengirim header Origin pada fetch POST/PUT/DELETE, termasuk yang
  // same-origin, jadi memverifikasinya tidak memerlukan token terpisah di frontend.
  app.use('/api', (req, res, next) => {
    if (!['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) return next();
    const asal = req.get('origin') || req.get('referer');
    let host;
    try { host = asal && new URL(asal).host; } catch { host = null; }
    if (!host || host !== req.get('host')) {
      return res.status(403).json({ error: 'Permintaan ditolak: asal permintaan tidak dikenal (kemungkinan CSRF).' });
    }
    next();
  });

  // ---------- Sesi: cookie httpOnly bertanda tangan HMAC ----------
  const sign = v => crypto.createHmac('sha256', secret).update(v).digest('base64url');
  function setSesi(res, id) {
    const body = Buffer.from(JSON.stringify({ id, exp: Date.now() + SESI_JAM * 3600e3 })).toString('base64url');
    res.cookie('sid', `${body}.${sign(body)}`, {
      httpOnly: true, sameSite: 'strict', secure: !!opts.secureCookie, maxAge: SESI_JAM * 3600e3, path: '/'
    });
  }
  function bacaSesi(req) {
    const raw = req.cookies.sid; if (!raw) return null;
    const [body, sig] = raw.split('.');
    if (!body || !sig) return null;
    const exp = Buffer.from(sign(body)); const got = Buffer.from(sig);
    if (exp.length !== got.length || !crypto.timingSafeEqual(exp, got)) return null;
    try { const s = JSON.parse(Buffer.from(body, 'base64url').toString()); return s.exp > Date.now() ? s : null; } catch { return null; }
  }

  const one = async (conn, sql, args = []) => (await conn.execute({ sql, args })).rows[0];
  const many = async (conn, sql, args = []) => (await conn.execute({ sql, args })).rows;
  const run = async (conn, sql, args = []) => conn.execute({ sql, args });
  async function withTx(fn) {
    const tx = await db.transaction('write');
    try { const r = await fn(tx); await tx.commit(); return r; }
    catch (e) { try { await tx.rollback(); } catch {} throw e; }
  }

  const q = {
    userById: id => one(db, 'SELECT id_pengguna, username, nama, nomor_induk, peran FROM pengguna WHERE id_pengguna = ?', [id]),
    userByName: username => one(db, 'SELECT * FROM pengguna WHERE username = ?', [username]),
    log: (idPengguna, pesan) => run(db, 'INSERT INTO log_aktivitas (id_pengguna, pesan) VALUES (?, ?)', [idPengguna, pesan]),
  };
  const toUser = u => ({ id: u.id_pengguna, username: u.username, nama: u.nama, nomor: u.nomor_induk, peran: u.peran });
  const log = (req, m) => q.log(req.user ? req.user.id : null, m);

  // FR-01 / NFR-01: setiap request API (selain login) wajib sesi; peran dibaca ulang dari DB
  async function auth(req, res, next) {
    const s = bacaSesi(req);
    const u = s && await q.userById(s.id);
    if (!u) return res.status(401).json({ error: 'Sesi berakhir. Silakan masuk kembali.' });
    req.user = toUser(u); next();
  }
  const peran = p => (req, res, next) => req.user.peran === p ? next()
    : res.status(403).json({ error: p === 'admin' ? 'Akses ditolak: halaman ini khusus laboran.' : 'Akses ditolak: fitur ini khusus mahasiswa.' });
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ---------- FR-01 Login / logout ----------
  const gagal = new Map(); // pembatas percobaan login: 5 kali per 15 menit per (IP, username)
  app.post('/api/auth/login', wrap(async (req, res) => {
    const username = String(req.body.username ?? '').trim();
    const password = String(req.body.password ?? '');
    const fields = {};
    if (!username) fields.username = 'Nama pengguna wajib diisi.';
    if (!password) fields.password = 'Kata sandi wajib diisi.';
    if (Object.keys(fields).length) fail(400, 'Lengkapi kolom yang ditandai.', fields);
    const key = `${req.ip}|${username.toLowerCase()}`;
    let g = gagal.get(key);
    if (g && Date.now() - g.t > 15 * 60e3) { gagal.delete(key); g = null; }
    if (g && g.n >= 5) fail(429, 'Terlalu banyak percobaan gagal. Coba lagi dalam 15 menit.');
    const u = await q.userByName(username);
    // bandingkan dengan hash palsu jika user tidak ada, agar waktu respons sama
    const ok = bcrypt.compareSync(password, u ? u.password_hash : DUMMY_HASH);
    if (!u || !ok) {
      if (g) g.n++; else gagal.set(key, { n: 1, t: Date.now() });
      fail(401, 'Nama pengguna atau kata sandi salah. Periksa kembali lalu coba lagi.');
    }
    gagal.delete(key);
    req.user = toUser(u);
    setSesi(res, u.id_pengguna);
    await log(req, `${u.nama} masuk sebagai ${u.peran}.`);
    res.json({ user: req.user });
  }));

  app.post('/api/auth/logout', wrap(async (req, res) => {
    const s = bacaSesi(req); const u = s && await q.userById(s.id);
    if (u) await q.log(u.id_pengguna, `${u.nama} keluar.`);
    res.clearCookie('sid', { path: '/' }); res.json({ ok: true });
  }));

  app.use('/api', auth);
  app.get('/api/auth/me', (req, res) => res.json({ user: req.user }));

  // ---------- Barang (FR-02 kelola, FR-03 katalog) ----------
  const toBarang = b => ({ kode: b.kode_barang, nama: b.nama_barang, kategori: b.kategori, lokasi: b.lokasi,
    stokTotal: b.stok_total, stokTersedia: b.stok_tersedia, kondisi: b.kondisi });
  const getBarangC = (conn, kode) => one(conn, 'SELECT * FROM barang WHERE kode_barang = ?', [kode]);
  const getBarang = kode => getBarangC(db, kode);

  app.get('/api/barang', wrap(async (req, res) => {
    const cari = String(req.query.q ?? '').trim().toLowerCase();
    const kat = String(req.query.kategori ?? '');
    const rows = await many(db, `SELECT * FROM barang WHERE aktif = 1
      AND (? = '' OR lower(nama_barang) LIKE '%' || ? || '%' OR lower(kode_barang) LIKE '%' || ? || '%')
      AND (? = '' OR kategori = ?) ORDER BY kode_barang`, [cari, cari, cari, kat, kat]);
    res.json({ barang: rows.map(toBarang), kategori: KATEGORI });
  }));

  async function validasiBarang(body, mode) {
    const kode = String(body.kode ?? '').trim().toUpperCase();
    const nama = String(body.nama ?? '').trim();
    const kategori = String(body.kategori ?? '');
    const lokasi = String(body.lokasi ?? '').trim();
    const stokS = body.stokTotal === undefined || body.stokTotal === null ? '' : String(body.stokTotal).trim();
    const stok = Number(stokS);
    const f = {};
    if (mode === 'tambah') {
      if (!kode) f.kode = 'Kode barang wajib diisi.';
      else if (!/^BRG-\d{3}$/.test(kode)) f.kode = 'Format kode: BRG-diikuti 3 angka, misal BRG-008.';
      else if (await getBarang(kode)) f.kode = `Kode ${kode} sudah dipakai.`;
    }
    if (!nama) f.nama = 'Nama barang wajib diisi.'; else if (nama.length < 3) f.nama = 'Nama barang minimal 3 karakter.';
    if (!kategori) f.kategori = 'Pilih salah satu kategori.'; else if (!KATEGORI.includes(kategori)) f.kategori = 'Kategori tidak dikenal.';
    if (stokS === '') f.stokTotal = 'Stok total wajib diisi.';
    else if (!Number.isInteger(stok) || stok < 0) f.stokTotal = 'Stok harus bilangan bulat 0 atau lebih.';
    if (!lokasi) f.lokasi = 'Lokasi simpan wajib diisi.';
    return { kode, nama, kategori, lokasi, stok, f };
  }

  app.post('/api/barang', peran('admin'), wrap(async (req, res) => {
    const v = await validasiBarang(req.body, 'tambah');
    if (Object.keys(v.f).length) fail(400, 'Data belum tersimpan. Perbaiki kolom yang ditandai.', v.f);
    await run(db, 'INSERT INTO barang (kode_barang, nama_barang, kategori, lokasi, stok_total, stok_tersedia) VALUES (?,?,?,?,?,?)',
      [v.kode, v.nama, v.kategori, v.lokasi, v.stok, v.stok]);
    await log(req, `${req.user.nama} menambah barang ${v.kode}.`);
    res.status(201).json({ barang: toBarang(await getBarang(v.kode)) });
  }));

  app.put('/api/barang/:kode', peran('admin'), wrap(async (req, res) => {
    const kode = req.params.kode.toUpperCase();
    const x = await getBarang(kode);
    if (!x || !x.aktif) fail(404, `Barang ${kode} tidak ditemukan.`);
    const v = await validasiBarang(req.body, 'ubah');
    const dipinjam = x.stok_total - x.stok_tersedia;
    if (!v.f.stokTotal && v.stok < dipinjam) v.f.stokTotal = `Stok total tidak boleh kurang dari ${dipinjam} unit yang sedang dipinjam.`;
    if (Object.keys(v.f).length) fail(400, 'Data belum tersimpan. Perbaiki kolom yang ditandai.', v.f);
    await run(db, `UPDATE barang SET nama_barang=?, kategori=?, lokasi=?, stok_total=?, stok_tersedia=?, diubah_pada=datetime('now')
      WHERE kode_barang=?`, [v.nama, v.kategori, v.lokasi, v.stok, v.stok - dipinjam, kode]);
    await log(req, `${req.user.nama} mengubah barang ${kode}.`);
    res.json({ barang: toBarang(await getBarang(kode)) });
  }));

  // Hapus = soft delete (aktif = 0) agar riwayat peminjaman tetap utuh
  app.delete('/api/barang/:kode', peran('admin'), wrap(async (req, res) => {
    const kode = req.params.kode.toUpperCase();
    const x = await getBarang(kode);
    if (!x || !x.aktif) fail(404, `Barang ${kode} tidak ditemukan.`);
    const aktif = await one(db, `SELECT 1 FROM detail_peminjaman d JOIN peminjaman p USING (id_peminjaman)
      WHERE d.kode_barang = ? AND p.status IN ('Menunggu','Disetujui')`, [kode]);
    if (aktif) fail(409, `${kode} tidak dapat dihapus karena masih ada pengajuan/peminjaman aktif.`);
    await run(db, "UPDATE barang SET aktif = 0, diubah_pada = datetime('now') WHERE kode_barang = ?", [kode]);
    await log(req, `${req.user.nama} menghapus barang ${kode}.`);
    res.json({ ok: true });
  }));

  // ---------- Peminjaman ----------
  const efektif = p => (p.status === 'Disetujui' && p.tgl_kembali_rencana < today()) ? 'Terlambat' : p.status;
  const detailOf = (conn, id) => many(conn, `SELECT d.kode_barang, d.jumlah, d.kondisi_kembali, b.nama_barang
    FROM detail_peminjaman d JOIN barang b USING (kode_barang) WHERE d.id_peminjaman = ? ORDER BY d.id_detail`, [id]);
  async function toPinjam(conn, p) {
    const detail = await detailOf(conn, p.id_peminjaman);
    return {
      id: p.id_peminjaman, idPengguna: p.id_pengguna, pengguna: { nama: p.nama, nomor: p.nomor_induk },
      tglAjuan: p.tgl_pengajuan, tglPinjam: p.tgl_pinjam, tglKembali: p.tgl_kembali_rencana, tglDikembalikan: p.tgl_dikembalikan,
      keperluan: p.keperluan, status: p.status, statusEfektif: efektif(p), catatan: p.catatan_admin || '', diproses: p.diproses_oleh,
      detail: detail.map(d => ({ kode: d.kode_barang, namaBarang: d.nama_barang, jumlah: d.jumlah, kondisiKembali: d.kondisi_kembali }))
    };
  }
  const SELECT_P = `SELECT p.*, u.nama, u.nomor_induk FROM peminjaman p JOIN pengguna u USING (id_pengguna)`;
  const getP = (conn, id) => one(conn, `${SELECT_P} WHERE p.id_peminjaman = ?`, [id]);

  // Admin melihat semua; mahasiswa hanya miliknya sendiri (FR-07)
  app.get('/api/peminjaman', wrap(async (req, res) => {
    const status = String(req.query.status ?? '');
    const rows = req.user.peran === 'admin'
      ? await many(db, `${SELECT_P} ORDER BY p.id_peminjaman`)
      : await many(db, `${SELECT_P} WHERE p.id_pengguna = ? ORDER BY p.id_peminjaman`, [req.user.id]);
    let list = await Promise.all(rows.map(p => toPinjam(db, p)));
    if (status) list = list.filter(p => p.statusEfektif === status);
    res.json({ peminjaman: list });
  }));

  async function ambil(conn, req, id) {
    const p = await getP(conn, id);
    if (!p || (req.user.peran !== 'admin' && p.id_pengguna !== req.user.id)) fail(404, `Peminjaman ${id} tidak ditemukan.`);
    return p;
  }
  app.get('/api/peminjaman/:id', wrap(async (req, res) =>
    res.json({ peminjaman: await toPinjam(db, await ambil(db, req, req.params.id)) })));

  // FR-04 Ajukan peminjaman (mahasiswa)
  app.post('/api/peminjaman', peran('peminjam'), wrap(async (req, res) => {
    const kode = String(req.body.kode ?? '').toUpperCase();
    const jS = req.body.jumlah === undefined || req.body.jumlah === null ? '' : String(req.body.jumlah).trim();
    const j = Number(jS);
    const tp = String(req.body.tglPinjam ?? ''), tk = String(req.body.tglKembali ?? '');
    const kep = String(req.body.keperluan ?? '').trim();
    const tglOk = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s));
    const f = {};
    const b = kode ? await getBarang(kode) : null;
    if (!kode) f.kode = 'Pilih barang yang akan dipinjam.';
    else if (!b || !b.aktif) f.kode = 'Barang tidak ditemukan.';
    if (jS === '' || !Number.isInteger(j) || j < 1) f.jumlah = 'Jumlah harus bilangan bulat minimal 1.';
    else if (b && b.aktif && j > b.stok_tersedia) f.jumlah = `Jumlah melebihi stok tersedia (${b.stok_tersedia} unit).`;
    if (!tp) f.tglPinjam = 'Tanggal pinjam wajib diisi.';
    else if (!tglOk(tp)) f.tglPinjam = 'Format tanggal tidak valid.';
    else if (tp < today()) f.tglPinjam = 'Tanggal pinjam tidak boleh sebelum hari ini.';
    if (!tk) f.tglKembali = 'Tanggal kembali wajib diisi.';
    else if (!tglOk(tk)) f.tglKembali = 'Format tanggal tidak valid.';
    else if (tp && tk < tp) f.tglKembali = 'Tanggal kembali harus sama atau setelah tanggal pinjam.';
    else if (tp && (new Date(tk) - new Date(tp)) / 864e5 > MAX_HARI) f.tglKembali = `Lama peminjaman maksimal ${MAX_HARI} hari.`;
    if (kep.length < 10) f.keperluan = 'Keperluan wajib diisi minimal 10 karakter.';
    if (Object.keys(f).length) fail(400, 'Pengajuan belum terkirim. Perbaiki kolom yang ditandai.', f);

    const id = await withTx(async tx => {
      const last = (await one(tx, "SELECT max(CAST(substr(id_peminjaman, 5) AS INTEGER)) n FROM peminjaman")).n || 0;
      const id = 'PJM-' + String(last + 1).padStart(4, '0');
      await run(tx, `INSERT INTO peminjaman (id_peminjaman, id_pengguna, tgl_pengajuan, tgl_pinjam, tgl_kembali_rencana, keperluan)
        VALUES (?,?,?,?,?,?)`, [id, req.user.id, today(), tp, tk, kep]);
      await run(tx, 'INSERT INTO detail_peminjaman (id_peminjaman, kode_barang, jumlah) VALUES (?,?,?)', [id, kode, j]);
      await run(tx, 'INSERT INTO log_aktivitas (id_pengguna, pesan) VALUES (?, ?)', [req.user.id, `${req.user.nama} mengajukan ${id} (${b.nama_barang} × ${j}).`]);
      return id;
    });
    res.status(201).json({ peminjaman: await toPinjam(db, await getP(db, id)) });
  }));

  // FR-05 Setujui / tolak (laboran). Stok dikurangi oleh trigger dalam transaksi yang sama.
  app.post('/api/peminjaman/:id/proses', peran('admin'), wrap(async (req, res) => {
    const id = req.params.id;
    const setuju = req.body.keputusan === 'setujui';
    if (!['setujui', 'tolak'].includes(req.body.keputusan)) fail(400, 'Keputusan harus "setujui" atau "tolak".');
    const catatan = String(req.body.catatan ?? '').trim();
    await withTx(async tx => {
      const p = await ambil(tx, req, id);
      if (p.status !== 'Menunggu') fail(409, `Pengajuan ${id} sudah diproses (status ${p.status}).`);
      if (!setuju && !catatan) fail(400, 'Alasan penolakan wajib diisi.', { catatan: 'Alasan penolakan wajib diisi.' });
      if (setuju) {
        for (const d of await detailOf(tx, id)) {
          const b = await getBarangC(tx, d.kode_barang);
          if (d.jumlah > b.stok_tersedia) fail(409, `Stok tidak cukup: tersedia ${b.stok_tersedia}, diminta ${d.jumlah}.`,
            { catatan: `Stok tidak cukup: tersedia ${b.stok_tersedia}, diminta ${d.jumlah}.` });
        }
      }
      await run(tx, 'UPDATE peminjaman SET status = ?, catatan_admin = ?, diproses_oleh = ? WHERE id_peminjaman = ?',
        [setuju ? 'Disetujui' : 'Ditolak', catatan, req.user.id, id]);
      await run(tx, 'INSERT INTO log_aktivitas (id_pengguna, pesan) VALUES (?, ?)', [req.user.id, `${req.user.nama} ${setuju ? 'menyetujui' : 'menolak'} ${id}.`]);
    });
    res.json({ peminjaman: await toPinjam(db, await getP(db, id)) });
  }));

  // FR-06 Catat pengembalian (laboran). Kondisi per barang; stok dimutasi trigger.
  app.post('/api/peminjaman/:id/kembali', peran('admin'), wrap(async (req, res) => {
    const id = req.params.id;
    const kondisi = String(req.body.kondisi ?? '');
    if (!KONDISI.includes(kondisi)) fail(400, 'Pilih kondisi barang saat kembali.', { kondisi: 'Pilih kondisi barang saat kembali.' });
    await withTx(async tx => {
      const p = await ambil(tx, req, id);
      if (p.status !== 'Disetujui') fail(409, `Peminjaman ${id} tidak sedang dipinjam (status ${p.status}).`);
      await run(tx, 'UPDATE detail_peminjaman SET kondisi_kembali = ? WHERE id_peminjaman = ?', [kondisi, id]);
      await run(tx, "UPDATE peminjaman SET status = 'Dikembalikan', tgl_dikembalikan = ? WHERE id_peminjaman = ?", [today(), id]);
      await run(tx, 'INSERT INTO log_aktivitas (id_pengguna, pesan) VALUES (?, ?)', [req.user.id, `${req.user.nama} mencatat pengembalian ${id} (${kondisi}).`]);
    });
    res.json({ peminjaman: await toPinjam(db, await getP(db, id)) });
  }));

  // FR-07 Batalkan pengajuan sendiri yang masih Menunggu (mahasiswa)
  app.post('/api/peminjaman/:id/batal', peran('peminjam'), wrap(async (req, res) => {
    const id = req.params.id;
    await withTx(async tx => {
      const p = await ambil(tx, req, id);
      if (p.status !== 'Menunggu') fail(409, `Pengajuan ${id} tidak bisa dibatalkan (status ${p.status}).`);
      await run(tx, "UPDATE peminjaman SET status = 'Dibatalkan' WHERE id_peminjaman = ?", [id]);
      await run(tx, 'INSERT INTO log_aktivitas (id_pengguna, pesan) VALUES (?, ?)', [req.user.id, `${req.user.nama} membatalkan ${id}.`]);
    });
    res.json({ peminjaman: await toPinjam(db, await getP(db, id)) });
  }));

  // ---------- FR-08 Dashboard (laboran) ----------
  app.get('/api/dashboard', peran('admin'), wrap(async (req, res) => {
    const rows = await many(db, `${SELECT_P} WHERE p.status IN ('Menunggu','Disetujui') ORDER BY p.id_peminjaman`);
    const list = await Promise.all(rows.map(p => toPinjam(db, p)));
    const menunggu = list.filter(p => p.status === 'Menunggu');
    const aktif = list.filter(p => p.status === 'Disetujui');
    const telat = aktif.filter(p => p.statusEfektif === 'Terlambat');
    const [jenisBarang, stokHabis, aktivitas] = await Promise.all([
      one(db, 'SELECT count(*) n FROM barang WHERE aktif = 1'),
      many(db, 'SELECT * FROM barang WHERE aktif = 1 AND stok_tersedia = 0 ORDER BY kode_barang'),
      many(db, 'SELECT waktu, pesan FROM log_aktivitas ORDER BY id_log DESC LIMIT 8')
    ]);
    res.json({
      tanggal: today(),
      ringkasan: { menunggu: menunggu.length, dipinjam: aktif.length, terlambat: telat.length, jenisBarang: jenisBarang.n },
      perluTindakan: [...telat, ...menunggu],
      stokHabis: stokHabis.map(toBarang),
      aktivitas: aktivitas.map(l => ({ t: l.waktu, m: l.pesan }))
    });
  }));

  app.post('/api/demo/reset', peran('admin'), wrap(async (req, res) => {
    if (!allowReset) fail(403, 'Atur ulang data dinonaktifkan di server ini.');
    await reset(db); res.json({ ok: true });
  }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint tidak ditemukan.' }));

  // ---------- Frontend ----------
  app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html' }));

  // ---------- Penanganan error ----------
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, fields: err.fields });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Body JSON tidak valid.' });
    if (err.code && String(err.code).startsWith('SQLITE_CONSTRAINT')) {
      return res.status(409).json({ error: `Ditolak aturan database: ${err.message}` });
    }
    console.error(err);
    res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
  });
  return app;
}

module.exports = { createApp };
