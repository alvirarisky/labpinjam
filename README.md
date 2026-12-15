# LabPinjam: versi full-stack

Ini adalah upgrade dari prototipe `uuas/LabPinjam_Final.html` menjadi aplikasi web sungguhan: **Node.js + Express + SQLite** (lewat `@libsql/client`, kompatibel Turso untuk deploy serverless), autentikasi dengan bcrypt dan sesi cookie, serta database relasional sesuai ERD (4 entitas) di laporan UAS. Frontend (`public/index.html`) sudah didesain ulang dengan tema "lab jaringan" (tipografi tegas, palet netral hangat dengan satu warna aksen, logo RJ45, animasi halus yang menghormati `prefers-reduced-motion`), tapi tetap aplikasi satu halaman yang bicara ke backend lewat API, bukan lagi `localStorage`.

## Menjalankan

```bash
npm install
cp .env.example .env  # opsional, sesuaikan nilainya (lihat tabel di bawah)
npm start             # http://localhost:3000
```

Tanpa `TURSO_DATABASE_URL` di `.env`, server memakai file SQLite lokal (`data/labpinjam.db`), dibuat otomatis saat pertama kali dijalankan dan langsung diisi data awal.

| Akun | Nama pengguna / kata sandi |
|---|---|
| Laboran (admin) | `laboran` / `admin123` |
| Mahasiswa | `mhs01` / `mhs123`, `mhs02` / `mhs123` |

Untuk mengulang dari awal, jalankan `npm run reset-db` (menghapus file database lokal), atau tekan tombol "Atur ulang ke data awal" di dashboard laboran.

### Variabel lingkungan (opsional untuk lokal, wajib sebagian untuk Vercel)

| Variabel | Bawaan | Fungsi |
|---|---|---|
| `PORT` | `3000` | Port server |
| `DB_FILE` | `data/labpinjam.db` | Lokasi file SQLite lokal, dipakai kalau `TURSO_DATABASE_URL` kosong |
| `TURSO_DATABASE_URL` | kosong | URL database Turso (`libsql://...`). Diisi hanya untuk deploy ke Vercel |
| `TURSO_AUTH_TOKEN` | kosong | Token akses database Turso, pasangan `TURSO_DATABASE_URL` |
| `TZ` | `Asia/Jakarta` | Zona waktu untuk "hari ini" (jatuh tempo, validasi tanggal) |
| `SESSION_SECRET` | dibuat otomatis di `data/.secret` | Kunci tanda tangan cookie sesi. Wajib diisi manual untuk Vercel |
| `COOKIE_SECURE` | `0` | Isi `1` bila server memakai HTTPS |
| `ALLOW_DEMO_RESET` | `1` | Isi `0` untuk mematikan tombol atur ulang data di produksi |

Nilainya dibaca lewat `dotenv` dari berkas `.env` (lihat `.env.example`); tanpa berkas itu sama sekali, server tetap jalan dengan nilai bawaan di atas.

## Deploy ke Vercel

Vercel menjalankan kode sebagai serverless function: filesystem-nya tidak permanen, jadi database file SQLite lokal tidak bisa dipakai di sana. Backend ini memakai [Turso](https://turso.tech) (libSQL, dialek SQL yang sama dengan SQLite -- skema dan trigger yang ada jalan tanpa perubahan) sebagai database untuk deploy produksi.

1. Buat database Turso (sekali saja):
   ```bash
   turso db create labpinjam
   turso db show labpinjam --url            # -> TURSO_DATABASE_URL
   turso db tokens create labpinjam          # -> TURSO_AUTH_TOKEN
   ```
2. Di pengaturan project Vercel, set **Root Directory** ke `labpinjam-app/` (folder ini, bukan folder `labpinjam/` di atasnya).
3. Isi environment variable di Vercel: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `SESSION_SECRET` (string acak panjang, jangan dikosongkan -- lihat `.env.example`). Opsional: `ALLOW_DEMO_RESET=0` untuk mematikan tombol atur ulang data di produksi.
4. Deploy: `vercel deploy` (atau hubungkan repo lewat dashboard Vercel).

`public/` otomatis dilayani Vercel sebagai file statis. `vercel.json` mengarahkan semua rute `/api/*` ke satu serverless function di `api/index.js`.

Catatan: pembatas percobaan login (5 kali per 15 menit) disimpan di memori proses. Di serverless, tiap instance function punya memorinya sendiri, jadi pembatas ini berlaku per instance, bukan global -- degradasi yang diterima, bukan bug baru dari migrasi ini.

## Pengujian

```bash
npm test                              # 14 uji API (node:test)
npx playwright install chromium       # sekali saja
npm run test:e2e                      # 23 skenario end-to-end (TC-01 s.d. TC-20 + tambahan)
```

Uji e2e menjalankan server dengan database sementara, lalu menulis hasilnya ke `test/hasil-e2e.json` dan tangkapan layar ke `test/screenshots/`.

## Struktur

```
api/index.js       entry point serverless Vercel (bungkus app.js yang sama)
server/
  server.js        titik masuk lokal (port, file DB, secret)
  app.js           semua route API + middleware auth/peran
  db.js            membuka database (file lokal atau Turso), migrasi dan seed
  sql/             skema dari thread "Rancang skema database" (database/sqlite/)
    001_skema_inti.sql, 002_aturan_bisnis.sql, 003_log_dan_view.sql
    seed/seed_demo.sql
public/index.html  frontend (didesain ulang) yang bicara ke API
test/              api.test.js, e2e.js
.env.example       salinan untuk .env (lihat tabel variabel lingkungan)
```

## Keamanan (FR-01, NFR-01)

- Kata sandi disimpan sebagai hash bcrypt (cost 10) dan tidak pernah dikirim ke browser.
- Sesi disimpan di cookie `sid` yang `HttpOnly`, `SameSite=Strict`, bertanda tangan HMAC-SHA256, dan berlaku 8 jam.
- Peran pengguna dibaca ulang dari database di setiap request. Endpoint laboran menolak mahasiswa dengan 403, dan mahasiswa hanya bisa melihat atau membatalkan pengajuannya sendiri.
- Login dibatasi 5 kali gagal per 15 menit untuk setiap IP dan nama pengguna.
- Semua validasi di browser diulang di server, dengan pesan per kolom yang sama (NFR-03).
- **CSRF**: setiap `POST`/`PUT`/`DELETE`/`PATCH` ke `/api/*` ditolak (403) jika header `Origin`/`Referer` tidak cocok dengan host server sendiri. Ini menumpuk di atas cookie `SameSite=Strict`; browser mengirim `Origin` otomatis untuk `fetch` same-origin, jadi frontend tidak perlu mengelola token CSRF secara terpisah.

## API REST

Semua endpoint memakai JSON. Jika terjadi error, responsnya berbentuk `{ "error": "...", "fields": { "kolom": "pesan" } }`.

| FR | Method & path | Peran | Keterangan |
|---|---|---|---|
| FR-01 | `POST /api/auth/login` | publik | `{username, password}` |
| FR-01 | `POST /api/auth/logout` | semua | |
| FR-01 | `GET /api/auth/me` | semua | pengguna yang sedang login |
| FR-03 | `GET /api/barang?q=&kategori=` | semua | katalog (barang aktif) |
| FR-02 | `POST /api/barang` | admin | `{kode, nama, kategori, stokTotal, lokasi}` |
| FR-02 | `PUT /api/barang/:kode` | admin | ubah; stok total tidak boleh di bawah jumlah yang sedang dipinjam |
| FR-02 | `DELETE /api/barang/:kode` | admin | soft delete; ditolak 409 bila masih ada pinjaman aktif |
| FR-07 | `GET /api/peminjaman?status=` | semua | admin: semua data; mahasiswa: miliknya sendiri |
| FR-07 | `GET /api/peminjaman/:id` | semua | |
| FR-04 | `POST /api/peminjaman` | peminjam | `{kode, jumlah, tglPinjam, tglKembali, keperluan}` |
| FR-05 | `POST /api/peminjaman/:id/proses` | admin | `{keputusan: "setujui"\|"tolak", catatan}` |
| FR-06 | `POST /api/peminjaman/:id/kembali` | admin | `{kondisi: "Baik"\|"Rusak ringan"\|"Rusak berat"\|"Hilang"}` |
| FR-07 | `POST /api/peminjaman/:id/batal` | peminjam | hanya untuk status Menunggu |
| FR-08 | `GET /api/dashboard` | admin | ringkasan, daftar perlu tindakan, stok habis, aktivitas |
| | `POST /api/demo/reset` | admin | mengembalikan ke data awal |

Stok tidak diubah oleh backend. Saat status berubah menjadi Disetujui atau Dikembalikan, trigger SQLite yang mengurangi atau menambah stok dalam transaksi yang sama. CHECK `0 ≤ stok_tersedia ≤ stok_total` menjamin NFR-04.

## Perbedaan dari prototipe

- **Hapus barang adalah soft delete** (`aktif = 0`), supaya riwayat peminjaman tetap utuh. Karena itu kode barang yang sudah dihapus tidak bisa dipakai lagi.
- **Tabel `log_aktivitas`** adalah tabel pendukung di luar 4 entitas ERD. Tabel ini dipakai oleh panel "Aktivitas terbaru" di dashboard.
- Tanggal "hari ini" sekarang mengikuti jam server, bukan jam laptop pengguna.
- **Tampilan didesain ulang** (bukan styling asal prototipe): tema "lab jaringan" dengan satu warna aksen hijau, logo RJ45, kartu katalog dengan foto, dan badge status konsisten. Animasi (transisi antar-halaman, stagger daftar/kartu, angka dashboard yang menghitung naik, skeleton saat memuat data) murni CSS, durasi 150-300ms, dan otomatis nonaktif jika `prefers-reduced-motion` aktif di sistem pengguna.
