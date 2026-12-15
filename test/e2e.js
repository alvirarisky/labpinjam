// Uji end-to-end 20 skenario (Tabel 16 laporan UAS) terhadap versi full-stack.
// Menjalankan server dengan database sementara, lalu menguji lewat Chromium.
// Pakai: node test/e2e.js   (butuh paket playwright)
'use strict';
process.env.TZ = process.env.TZ || 'Asia/Jakarta';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const { open, addDays } = require('../server/db');
const { createApp } = require('../server/app');

const outPath = path.resolve(__dirname, 'hasil-e2e.json');
const shotDir = path.resolve(__dirname, 'screenshots');
const assert = (c, m) => { if (!c) throw new Error(m); };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'labpinjam-'));
  const db = await open('file:' + path.join(tmp, 'uji.db'));
  const server = createApp(db, { secret: 'uji-e2e' }).listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  fs.mkdirSync(shotDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const consoleErr = [];
  page.on('pageerror', e => consoleErr.push(e.message));
  await page.goto(base, { waitUntil: 'networkidle' });

  const results = [];
  async function runTC(id, kebutuhan, fn) {
    try {
      const actual = await fn();
      results.push({ id, kebutuhan, status: 'Lulus', actual });
      console.log(`[LULUS] ${id} (${kebutuhan}): ${actual}`);
    } catch (err) {
      results.push({ id, kebutuhan, status: 'Gagal', actual: err.message.split('\n')[0] });
      console.error(`[GAGAL] ${id} (${kebutuhan}): ${err.message}`);
    }
  }
  // Tunggu sampai teks elemen sesuai (aksi kini asinkron lewat API)
  async function teks(sel, harap, timeout = 5000) {
    const t0 = Date.now(); let v = '';
    while (Date.now() - t0 < timeout) {
      const loc = page.locator(sel).first();
      if (await loc.count()) { v = ((await loc.textContent()) || '').trim(); if (harap === undefined || v === harap || (harap instanceof RegExp && harap.test(v))) return v; }
      await page.waitForTimeout(50);
    }
    return v;
  }
  async function login(u, p) {
    if (await page.locator('#btn-logout').count()) { await page.click('#btn-logout'); }
    await page.waitForSelector('#f-login');
    await page.fill('#lg-user', u); await page.fill('#lg-pass', p); await page.click('#btn-login');
    await page.waitForSelector('main h1');
  }
  const nav = async v => { await page.click(`button[data-go="${v}"]`); await page.waitForSelector(`button[data-go="${v}"][aria-current="page"]`); };

  await runTC('TC-01', 'FR-01', async () => {
    await page.fill('#lg-user', 'laboran'); await page.fill('#lg-pass', 'salah123'); await page.click('#btn-login');
    const errText = await teks('#login-err', 'Nama pengguna atau kata sandi salah. Periksa kembali lalu coba lagi.');
    assert(errText === 'Nama pengguna atau kata sandi salah. Periksa kembali lalu coba lagi.' && await page.locator('#f-login').isVisible(), `Pesan: "${errText}"`);
    await page.screenshot({ path: path.join(shotDir, 'fullstack-tc01-login-salah.png') });
    return `Pesan dari server: "${errText}"; tetap di halaman login`;
  });

  await runTC('TC-02', 'FR-01', async () => {
    await page.fill('#lg-user', ''); await page.fill('#lg-pass', ''); await page.click('#btn-login');
    const uErr = await teks('#fl-user .err'), pErr = await teks('#fl-pass .err');
    assert(uErr === 'Nama pengguna wajib diisi.' && pErr === 'Kata sandi wajib diisi.', `uErr="${uErr}", pErr="${pErr}"`);
    return `Pesan "${uErr}" dan "${pErr}"`;
  });

  await runTC('TC-03', 'FR-01, FR-08', async () => {
    await login('laboran', 'admin123');
    const h1 = await teks('main h1', 'Dashboard');
    const [m, a, t] = [await teks('#st-menunggu'), await teks('#st-aktif'), await teks('#st-telat')];
    assert(h1 === 'Dashboard' && m === '2' && a === '2' && t === '1', `h1=${h1}, menunggu=${m}, dipinjam=${a}, terlambat=${t}`);
    await page.screenshot({ path: path.join(shotDir, 'fullstack-dashboard.png') });
    return `Halaman "${h1}"; menunggu=${m}, dipinjam=${a}, terlambat=${t}`;
  });

  await runTC('TC-03b', 'FR-01', async () => {
    await page.reload({ waitUntil: 'networkidle' });
    const h1 = await teks('main h1', 'Dashboard');
    const cookies = await context.cookies();
    const sid = cookies.find(c => c.name === 'sid');
    assert(h1 === 'Dashboard' && sid && sid.httpOnly, `h1=${h1}, cookie=${JSON.stringify(sid)}`);
    return 'Sesi bertahan setelah muat ulang; cookie sid httpOnly';
  });

  await runTC('TC-04', 'FR-02', async () => {
    await nav('barang');
    await page.fill('#b-kode', 'BRG-008'); await page.selectOption('#b-kat', 'Lainnya');
    await page.fill('#b-nama', 'Multimeter Digital DT830'); await page.fill('#b-stok', '5'); await page.fill('#b-lok', 'Rak E1');
    await page.click('#btn-simpan-barang');
    await page.waitForSelector('tr[data-kode="BRG-008"]');
    const rowText = await teks('tr[data-kode="BRG-008"]');
    const dbRow = (await db.execute("SELECT stok_total, stok_tersedia FROM barang WHERE kode_barang='BRG-008'")).rows[0];
    assert(rowText.includes('5 / 5') && dbRow && dbRow.stok_total === 5, `Baris: ${rowText}, DB: ${JSON.stringify(dbRow)}`);
    return 'Baris BRG-008 tampil "5 / 5" dan tersimpan di database';
  });

  await runTC('TC-05', 'FR-02', async () => {
    await page.click('#btn-simpan-barang');
    const invalidCount = await page.locator('#f-barang .field.invalid').count();
    assert(invalidCount === 5, `Kolom invalid=${invalidCount}`);
    await page.fill('#b-kode', 'BRG-8'); await page.selectOption('#b-kat', 'Lainnya'); await page.fill('#b-nama', 'Alat Uji');
    await page.fill('#b-stok', '-2'); await page.fill('#b-lok', 'Rak X'); await page.click('#btn-simpan-barang');
    const kodeErr = await teks('#fb-kode .err'), stokErr = await teks('#fb-stok .err');
    const rowCount = await page.locator('#tb-barang tr').count();
    assert(kodeErr === 'Format kode: BRG-diikuti 3 angka, misal BRG-008.' && stokErr === 'Stok harus bilangan bulat 0 atau lebih.' && rowCount === 8,
      `kodeErr="${kodeErr}", stokErr="${stokErr}", rowCount=${rowCount}`);
    return `Form kosong: ${invalidCount} kolom ditandai. Jumlah barang tetap ${rowCount}`;
  });

  await runTC('TC-06', 'FR-02', async () => {
    await page.fill('#b-kode', 'BRG-001'); await page.selectOption('#b-kat', 'Presentasi'); await page.fill('#b-nama', 'Proyektor Duplikat');
    await page.fill('#b-stok', '2'); await page.fill('#b-lok', 'Lemari A1'); await page.click('#btn-simpan-barang');
    const kodeErr = await teks('#fb-kode .err', 'Kode BRG-001 sudah dipakai.');
    assert(kodeErr === 'Kode BRG-001 sudah dipakai.', `kodeErr="${kodeErr}"`);
    return `Pesan dari server: "${kodeErr}"`;
  });

  await runTC('TC-07', 'FR-02', async () => {
    await page.click('button[data-hapus="BRG-001"]');
    const t = await teks('#toast', 'BRG-001 tidak dapat dihapus karena masih ada pengajuan/peminjaman aktif.');
    const api = await page.evaluate(() => fetch('/api/barang/BRG-001', { method: 'DELETE' }).then(r => r.status));
    assert(t === 'BRG-001 tidak dapat dihapus karena masih ada pengajuan/peminjaman aktif.' && api === 409, `toast="${t}", api=${api}`);
    return `Toast: "${t}"; API langsung juga ditolak (409)`;
  });

  await runTC('TC-08', 'FR-01, FR-03', async () => {
    await login('mhs01', 'mhs123');
    const h1 = await teks('main h1', 'Katalog barang');
    await page.fill('#q', 'arduino');
    await page.waitForTimeout(100);
    const n = await page.locator('#catalog-grid .equipment-card').count();
    assert(h1 === 'Katalog barang' && n === 1, `h1="${h1}", n=${n}`);
    return `Halaman "${h1}", ${n} hasil`;
  });

  await runTC('TC-09', 'NFR-01', async () => {
    await page.evaluate(() => window.LabPinjam.go('barang'));
    const t = await teks('#toast', 'Akses ditolak: halaman ini khusus laboran.');
    const h1 = await teks('main h1');
    const api = await page.evaluate(() => fetch('/api/dashboard').then(r => r.status));
    const api2 = await page.evaluate(() => fetch('/api/barang', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(r => r.status));
    assert(t === 'Akses ditolak: halaman ini khusus laboran.' && h1 === 'Katalog barang' && api === 403 && api2 === 403, `toast="${t}", h1="${h1}", api=${api}/${api2}`);
    return `Toast "${t}", halaman "${h1}"; API laboran menolak mahasiswa (403)`;
  });

  await runTC('TC-10', 'FR-04', async () => {
    await nav('ajukan');
    await page.selectOption('#a-brg', 'BRG-006'); await page.fill('#a-jml', '5');
    await page.fill('#a-kep', 'Dokumentasi kegiatan praktikum lab'); await page.click('#btn-ajukan');
    const e = await teks('#fa-jml .err');
    assert(e === 'Jumlah melebihi stok tersedia (2 unit).', `jmlErr="${e}"`);
    return `Pesan: "${e}"`;
  });

  await runTC('TC-11', 'FR-04', async () => {
    await page.selectOption('#a-brg', 'BRG-006'); await page.fill('#a-jml', '1');
    await page.fill('#a-tp', addDays(1)); await page.fill('#a-tk', addDays(-1)); await page.fill('#a-kep', 'foto');
    await page.click('#btn-ajukan');
    const tk = await teks('#fa-tk .err'), kep = await teks('#fa-kep .err');
    assert(tk === 'Tanggal kembali harus sama atau setelah tanggal pinjam.' && kep === 'Keperluan wajib diisi minimal 10 karakter.', `tk="${tk}", kep="${kep}"`);
    return `"${tk}" / "${kep}"`;
  });

  await runTC('TC-11b', 'FR-04', async () => {
    // Validasi server tetap berlaku walau validasi di browser dilewati
    const r = await page.evaluate(b => fetch('/api/peminjaman', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
      .then(async r => ({ s: r.status, j: await r.json() })), { kode: 'BRG-006', jumlah: 1, tglPinjam: addDays(1), tglKembali: addDays(30), keperluan: 'Dokumentasi seminar' });
    assert(r.s === 400 && r.j.fields.tglKembali === 'Lama peminjaman maksimal 14 hari.', JSON.stringify(r));
    return `Server menolak: "${r.j.fields.tglKembali}"`;
  });

  await runTC('TC-12', 'FR-04, FR-07', async () => {
    await page.selectOption('#a-brg', 'BRG-002'); await page.fill('#a-jml', '3');
    await page.fill('#a-tp', addDays(1)); await page.fill('#a-tk', addDays(4));
    await page.fill('#a-kep', 'Praktikum mikrokontroler minggu ke-5'); await page.click('#btn-ajukan');
    const h1 = await teks('main h1', 'Peminjaman saya');
    const pill = await teks('tr[data-id="PJM-0006"] .pill', 'Menunggu');
    assert(h1 === 'Peminjaman saya' && pill === 'Menunggu', `h1="${h1}", pill="${pill}"`);
    await page.screenshot({ path: path.join(shotDir, 'fullstack-peminjaman-saya.png') });
    return `PJM-0006 tersimpan di database, status ${pill}`;
  });

  await runTC('TC-13', 'FR-07', async () => {
    await page.click('button[data-batal="PJM-0005"]'); await page.click('#m-ok');
    const pill = await teks('tr[data-id="PJM-0005"] .pill', 'Dibatalkan');
    assert(pill === 'Dibatalkan', `pill="${pill}"`);
    return `Status PJM-0005: ${pill}`;
  });

  await runTC('TC-14', 'FR-05', async () => {
    await login('laboran', 'admin123');
    await nav('pengajuan');
    await page.click('button[data-tolak="PJM-0004"]'); await page.click('#m-ok');
    const e = await teks('#fm-cat .err');
    assert(e === 'Alasan penolakan wajib diisi.', `catErr="${e}"`);
    await page.click('#m-cancel');
    const pill = await teks('tr[data-id="PJM-0004"] .pill');
    assert(pill === 'Menunggu', `pill="${pill}"`);
    return `Pesan: "${e}"; status tetap ${pill}`;
  });

  await runTC('TC-15', 'FR-05', async () => {
    await page.click('button[data-setuju="PJM-0006"]'); await page.fill('#m-catatan', 'Ambil di ruang laboran'); await page.click('#m-ok');
    await page.waitForSelector('#modal', { state: 'hidden' });
    await nav('riwayat');
    const pill = await teks('tr[data-id="PJM-0006"] .pill', 'Disetujui');
    await nav('barang');
    const brg = await teks('tr[data-kode="BRG-002"]', /9 \/ 15/);
    assert(pill === 'Disetujui' && brg.includes('9 / 15'), `pill="${pill}", brg="${brg}"`);
    return `Status ${pill}; stok Arduino 12 -> 9 (dihitung trigger database)`;
  });

  await runTC('TC-16', 'FR-06', async () => {
    await nav('aktif');
    await page.click('button[data-kembali="PJM-0002"]'); await page.selectOption('#m-kondisi', 'Baik'); await page.click('#m-ok');
    await page.waitForSelector('#modal', { state: 'hidden' });
    await nav('riwayat');
    const pill = await teks('tr[data-id="PJM-0002"] .pill', 'Dikembalikan');
    await nav('barang');
    const brg = await teks('tr[data-kode="BRG-001"]', /4 \/ 4/);
    assert(pill === 'Dikembalikan' && brg.includes('4 / 4'), `pill="${pill}", brg="${brg}"`);
    return `Status ${pill}; stok proyektor 3 -> 4`;
  });

  await runTC('TC-17', 'FR-08', async () => {
    await nav('dashboard');
    const t = await teks('#st-telat', '0');
    assert(t === '0', `telat=${t}`);
    return `Lewat jatuh tempo: ${t}`;
  });

  await runTC('TC-18', 'NFR-02', async () => {
    const sql = "INSERT INTO barang (kode_barang, nama_barang, kategori, stok_total, stok_tersedia, lokasi) VALUES (?,?,'Lainnya',5,5,'Rak Z')";
    const stmts = [];
    for (let i = 9; i <= 507; i++) stmts.push({ sql, args: ['BRG-' + String(i).padStart(3, '0'), 'Barang Uji ' + i] });
    await db.batch(stmts, 'write');
    const elapsed = await page.evaluate(async () => { const t0 = performance.now(); await window.LabPinjam.go('barang'); return Math.round(performance.now() - t0); });
    const n = await page.locator('#tb-barang tr').count();
    assert(n === 507 && elapsed < 1000, `count=${n}, elapsed=${elapsed} ms`);
    return `Ambil data dari server + render: ${elapsed} ms (${n} barang)`;
  });

  await runTC('TC-19', 'NFR-03', async () => {
    await login('mhs01', 'mhs123');
    await page.setViewportSize({ width: 360, height: 740 });
    const over = [];
    for (const v of ['katalog', 'ajukan', 'status']) {
      await nav(v);
      over.push(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth));
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    assert(over.every(x => x <= 0), `Kelebihan lebar: ${over.join(' / ')} px`);
    return `Kelebihan lebar halaman: ${over.join(' / ')} px`;
  });

  await runTC('TC-20', 'NFR-04', async () => {
    const r = (await db.execute('SELECT count(*) total, sum(stok_tersedia < 0 OR stok_tersedia > stok_total) bad FROM barang')).rows[0];
    let ditolak = false;
    try { await db.execute("UPDATE barang SET stok_tersedia = stok_total + 1 WHERE kode_barang = 'BRG-001'"); } catch { ditolak = true; }
    assert(r.bad === 0 && ditolak, `bad=${r.bad}, ditolak=${ditolak}`);
    return `Semua ${r.total} barang di database memenuhi 0 <= tersedia <= total; UPDATE pelanggar ditolak CHECK`;
  });

  await runTC('TC-21', 'FR-01', async () => {
    await page.click('#btn-logout'); await page.waitForSelector('#f-login');
    const s = await page.evaluate(() => fetch('/api/auth/me').then(r => r.status));
    assert(s === 401, `status=${s}`);
    return 'Setelah keluar, API menolak (401)';
  });

  const passed = results.filter(r => r.status === 'Lulus').length;
  const summary = { target: 'labpinjam-app (Express + SQLite)', tanggalUji: addDays(0), total: results.length, lulus: passed, gagal: results.length - passed, errorHalaman: consoleErr, hasil: results };
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
  console.log(`\nRingkasan: ${passed}/${results.length} skenario lulus. Error JS halaman: ${consoleErr.length}. Hasil: ${outPath}`);
  await browser.close(); server.close(); db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(passed === results.length ? 0 : 1);
})();
