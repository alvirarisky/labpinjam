# Skema database LabPinjam

Skema relasional PostgreSQL (14+) hasil pemetaan data `localStorage` di `uuas/LabPinjam_Final.html` ke 4 entitas ERD (Gambar 6 dan Tabel 13 laporan UAS). File prototipe tidak diubah.

## Isi folder

| File | Isi |
|---|---|
| `migrations/001_skema_inti.sql` | 4 tabel ERD, enum, PK/FK, UNIQUE, CHECK, indeks |
| `migrations/002_aturan_bisnis.sql` | Trigger: peran, state diagram status, mutasi stok otomatis, kunci detail, larangan hapus barang aktif |
| `migrations/003_log_dan_view.sql` | Tabel pendukung `log_aktivitas` (di luar ERD) dan view `v_peminjaman` dan `v_dashboard_ringkasan` |
| `seed_demo.sql` | Data demo setara `seed()` prototipe, kata sandi di-hash bcrypt |
| `test/uji_constraint.sql` | 46 kasus uji (semua di-ROLLBACK) |

## Cara menjalankan

```bash
createdb labpinjam
for f in migrations/00*.sql seed_demo.sql; do psql -d labpinjam -v ON_ERROR_STOP=1 -f "$f"; done
psql -d labpinjam -f test/uji_constraint.sql      # hasil akhir: 46 | 46
```

## Pemetaan localStorage (`labpinjam-v1`) ke ERD

| localStorage | Tabel.kolom | Catatan |
|---|---|---|
| `pengguna[].id` | `pengguna.id_pengguna` | PK, format `U001` |
| `pengguna[].username` | `pengguna.username` | UNIQUE |
| `pengguna[].password` (teks asli) | `pengguna.password_hash` | CHECK menolak yang bukan hash bcrypt |
| `pengguna[].nama` / `.nomor` | `nama` / `nomor_induk` | `nomor_induk` UNIQUE |
| `pengguna[].peran` | `peran` (ENUM admin, peminjam) | |
| `barang[].kode` | `barang.kode_barang` | PK, CHECK `^BRG-[0-9]{3}$` |
| `barang[].nama`, `.kategori`, `.lokasi` | `nama_barang`, `kategori`, `lokasi` | wajib, tidak boleh spasi saja |
| `barang[].stokTotal` / `.stokTersedia` | `stok_total` / `stok_tersedia` | CHECK `0 ≤ tersedia ≤ total` (NFR-04) |
| `barang[].kondisi` | `barang.kondisi` | ada di prototipe, tidak ada di kamus data |
| `peminjaman[].id` | `peminjaman.id_peminjaman` | PK, otomatis dari sequence |
| `peminjaman[].idPengguna` | `id_pengguna` | FK → pengguna (pengaju) |
| `peminjaman[].tglAjuan`, `.tglPinjam`, `.tglKembali`, `.tglDikembalikan` | `tgl_pengajuan`, `tgl_pinjam`, `tgl_kembali_rencana`, `tgl_dikembalikan` | |
| `peminjaman[].keperluan` / `.catatan` | `keperluan` / `catatan_admin` | |
| `peminjaman[].status` | `status` (ENUM) | "Terlambat" dihitung di `v_peminjaman` |
| `peminjaman[].diproses` | `diproses_oleh` | FK → pengguna (laboran), NULL selama Menunggu/Dibatalkan |
| `peminjaman[].detail[]` | tabel `detail_peminjaman` | memecah M:N, satu peminjaman bisa banyak barang |
| `detail[].kode`, `.jumlah`, `.kondisiKembali` | `kode_barang`, `jumlah`, `kondisi_kembali` | |
| `seq` | `peminjaman_seq` | menggantikan penghitung manual |
| `log[]` | `log_aktivitas` | tabel pendukung FR-08, di luar 4 entitas |

## Relasi

- `pengguna 1 ── N peminjaman` sebagai pengaju (`id_pengguna`)
- `pengguna 1 ── N peminjaman` sebagai pemroses (`diproses_oleh`, boleh NULL)
- `peminjaman 1 ── N detail_peminjaman` (ON DELETE CASCADE)
- `barang 1 ── N detail_peminjaman` (ON DELETE RESTRICT, agar riwayat tidak hilang)

## Constraint per kebutuhan

| Kebutuhan | Ditegakkan oleh |
|---|---|
| FR-01 login | `username` UNIQUE, `password_hash` wajib bcrypt |
| FR-02 data barang | format kode, kode unik, stok ≥ 0, kolom wajib; barang dengan pinjaman Menunggu/Disetujui tidak bisa dihapus/dinonaktifkan |
| FR-04 pengajuan | `tgl_kembali_rencana ≥ tgl_pinjam`, maks. 14 hari, `tgl_pinjam ≥ tgl_pengajuan`, keperluan ≥ 10 karakter, jumlah ≥ 1, pengaju harus peminjam, data baru selalu `Menunggu` |
| FR-05 setuju/tolak | tolak wajib alasan; pemroses harus admin; setuju otomatis mengurangi stok dan gagal seluruhnya bila stok kurang |
| FR-06 pengembalian | semua `kondisi_kembali` wajib terisi; Baik/Rusak ringan menambah `stok_tersedia`, Rusak berat/Hilang mengurangi `stok_total` |
| FR-07 pembatalan | hanya `Menunggu → Dibatalkan`; transisi lain ditolak sesuai state diagram |
| FR-08 dashboard | `v_dashboard_ringkasan`, `v_peminjaman.status_efektif`, indeks status dan jatuh tempo |
| NFR-04 integritas stok | CHECK di tabel + mutasi stok hanya lewat trigger |

## Keputusan desain yang perlu diketahui backend

1. **Stok diubah oleh database, bukan backend.** Backend cukup mengubah `status` (dan untuk pengembalian, isi `kondisi_kembali` dulu). Jangan mengurangi/menambah stok sendiri, nanti terhitung dua kali.
2. **Hapus barang = soft delete** (`aktif = FALSE`). Barang yang punya riwayat tidak bisa dihapus fisik karena FK RESTRICT. Prototipe menghapus fisik; ini sengaja diubah supaya riwayat tetap utuh.
3. **ID peminjaman bisa melompat** (misal PJM-0006 lalu PJM-0008) jika ada INSERT yang gagal, karena sequence PostgreSQL tidak ikut di-rollback. Ini normal.
4. **Validasi "tanggal pinjam ≥ hari ini"** sengaja tidak dijadikan CHECK (nilai hari ini berubah), jadi tetap divalidasi backend. Begitu juga pesan error per kolom (NFR-03).
5. **Tambahan di luar kamus data:** `barang.kondisi`, `barang.aktif`, `barang.dibuat_pada/diubah_pada`, `pengguna.dibuat_pada`, dan tabel `log_aktivitas`. Semuanya bisa dibuang jika skema harus persis sama dengan laporan.
