# Skema database LabPinjam (SQLite)

Versi SQLite dari skema di `database/migrations/` (PostgreSQL). Nama tabel dan kolom sama persis. Diuji dengan better-sqlite3 (SQLite 3.54): **53 dari 53 kasus uji lulus**.

## File

| File | Isi |
|---|---|
| `migrations/001_skema_inti.sql` | 4 tabel ERD (STRICT), PK/FK, UNIQUE, CHECK, indeks |
| `migrations/002_aturan_bisnis.sql` | Trigger peran, state diagram, mutasi stok, kunci detail, larangan hapus barang aktif |
| `migrations/003_log_dan_view.sql` | `log_aktivitas` (di luar ERD), `v_peminjaman`, `v_dashboard_ringkasan` |
| `seed_demo.sql` | Data demo prototipe; hash bcrypt cost 10 (laboran/admin123, mhs01/mhs123, mhs02/mhs123) |
| `test/uji_constraint.js` | `node database/sqlite/test/uji_constraint.js` (butuh `better-sqlite3`) |

File SQL tidak memuat `BEGIN/COMMIT`, jadi backend menjalankannya dalam satu transaksi.

## Wajib di backend

```js
const db = new Database('labpinjam.db');
db.pragma('foreign_keys = ON');   // SQLite mematikan FK secara default, set di SETIAP koneksi
```

## ID PJM-xxxx

SQLite tidak punya sequence. Pakai satu pernyataan ini (aman karena SQLite menulis secara berurutan):

```sql
INSERT INTO peminjaman (id_peminjaman, id_pengguna, tgl_pinjam, tgl_kembali_rencana, keperluan)
VALUES ((SELECT 'PJM-' || printf('%04d', coalesce(max(CAST(substr(id_peminjaman, 5) AS INTEGER)), 0) + 1)
           FROM peminjaman), ?, ?, ?, ?)
RETURNING id_peminjaman;
```

Lalu INSERT `detail_peminjaman` di transaksi yang sama.

## Alur status dari backend (stok diurus trigger)

| Aksi | Yang dijalankan backend |
|---|---|
| Setujui | `UPDATE peminjaman SET status='Disetujui', diproses_oleh=?, catatan_admin=? WHERE id_peminjaman=?` |
| Tolak | sama, `status='Ditolak'`, `catatan_admin` wajib |
| Batalkan | `UPDATE peminjaman SET status='Dibatalkan' WHERE id_peminjaman=? AND id_pengguna=?` |
| Kembalikan | 1) `UPDATE detail_peminjaman SET kondisi_kembali=? ...` untuk tiap barang, 2) `UPDATE peminjaman SET status='Dikembalikan', tgl_dikembalikan=date('now','localtime') ...` dalam satu transaksi |
| Hapus barang | `UPDATE barang SET aktif=0 WHERE kode_barang=?` (soft delete) |

Jangan ubah `stok_tersedia`/`stok_total` saat setuju atau kembali; trigger sudah melakukannya. Error trigger muncul sebagai `SqliteError` dengan pesan berbahasa Indonesia yang bisa diteruskan ke pengguna.

## Perbedaan dari versi PostgreSQL

- ENUM diganti `CHECK (kolom IN (...))`, regex diganti `GLOB`.
- Tanggal disimpan sebagai TEXT `YYYY-MM-DD`; CHECK `date(x) IS x` menolak tanggal tidak valid seperti 2026-02-30.
- "Hari ini" memakai `date('now','localtime')`, jadi zona waktu server harus WIB (atau sesuai lokasi lab).
- Boolean `aktif` berupa 0/1.
- Pesan error trigger berupa teks tetap (SQLite tidak mengizinkan menyisipkan ID ke pesan RAISE).
