# WMS FIX42 — PT Wahana Safety Indonesia

Aplikasi gudang (WMS) di atas Google Apps Script + Google Sheets.
Satu aplikasi untuk banyak gudang: WBJ21 Banjarbaru (hub), WB11 Balikpapan, WBJ35 Muara Teweh, WB18 Berau.

- Spreadsheet hub menyimpan tabel bersama (USER, CONFIG, WAREHOUSE, PO_*, dll).
- Tiap gudang punya spreadsheet sendiri untuk DOC, DOC_LINE, LEDGER, dst.
- Semua permintaan dari aplikasi masuk lewat satu pintu `rpc` di `Api.gs`.

## Isi repo ini

```
src/     43 file .gs dan .html yang dipakai Apps Script
docs/    urutan file, spesifikasi, addendum
```

**Repo ini belum lengkap.** File inti lain milik project (God, Notify, Photo, Perm, Profile,
Patch, Peng, Resi, StockToday, Inbound, Ledger, Driver, Titipan, Manual, Vehicle, Fuel, Count,
Sample, Bin, Tarif, Report, Kpi, Home, Change, Backup, Onboard, Rilis, dan lainnya) belum ada
di sini. Lengkapi dengan `clasp pull` (lihat di bawah) supaya isi repo sama persis dengan
project yang jalan.

## Melengkapi dan menghubungkan ke Apps Script (clasp)

```bash
npm install -g @google/clasp
clasp login

# 1. ambil SELURUH project yang sedang jalan ke folder ini
cp .clasp.json.contoh .clasp.json      # lalu isi scriptId
clasp pull                              # semua file masuk ke src/

# 2. setelah itu, push perubahan dari repo ke Apps Script
clasp push
```

`scriptId` ada di Apps Script > Project Settings > IDs.
Isi `filePushOrder` di `.clasp.json` sesuai `docs/URUTAN_FILE.md` — urutan file menentukan
apakah pembungkus (`Cepat.gs`, `Jadwal.gs`, `PoSisa.gs`, dll) bekerja.

Kalau tidak memakai clasp, repo ini tetap berguna sebagai cadangan dan riwayat perubahan;
file disalin manual ke editor Apps Script dengan nama yang sama persis.

## Urutan file

Lihat `docs/URUTAN_FILE.md`. Dua hal yang paling sering salah:

1. `Cepat.gs` harus **paling bawah**.
2. `Cepat.gs` bukan pengganti `Perf.gs`. `Perf.gs` (pencatat kinerja bawaan, dipakai `Api.gs`)
   harus tetap ada dengan isi aslinya.

## Setelah ganti file

1. Deploy > Manage deployments > New version.
2. Buka menu **Manager > Cek kesiapan** di aplikasi. Layar ini memeriksa file, urutan file,
   jadwal, dan data tiap gudang.
3. Jalankan `jadwalPasang()` sekali dari editor kalau jadwal gabungan belum terpasang.

## Jadwal otomatis

Satu trigger `wmsJam` (tiap 1 jam) menjalankan semuanya secara berurutan:

| Pekerjaan | Kapan |
|---|---|
| `poSrcSync` | tiap jam kerja — tarik PR List dari Drive |
| `girSapSync` | tiap jam kerja — GIR SAP yang belum ada di WMS |
| `ledgerSrcSync` | tiap jam kerja — ledger lama per gudang |
| `poSisaCek` | tiap jam kerja — PO datang sebagian, eskalasi, info SO |
| `prepickBersih` | harian 02:00 |
| `poDigest` | harian 07:00 |
| `poImportCheck`, `siapKirimCek` | harian 08:00 |

Jam kerja diatur di config `JADWAL_JAM_KERJA` (bawaan 6-21).
Mematikan satu pekerjaan: config `JADWAL_OFF`.

## Config penting

| Key | Bawaan | Guna |
|---|---|---|
| `PERF_CACHE` | Y | cache layar. N = semua layar baca langsung dari sheet |
| `PERF_TABEL_DETIK` | 180 | umur cache tabel untuk edit manual di sheet |
| `LOGIN_MAX_GAGAL` | 8 | PIN salah berapa kali sebelum akun dikunci |
| `LOGIN_KUNCI_MENIT` | 5 | lama kunci login |
| `SESSION_HOURS` | 6 | umur sesi login |
| `PO_SRC` | — | link PR List di Drive (Google Sheet atau .xlsx) |
| `PO_GUDANG` | — | pembagian baris PR List per gudang (kode SAP) |
| `PO_SLA_HARI` | 14 | PO open lebih dari N hari = urgent |
| `PO_HIST_HARI` | 14 | PO selesai tanpa aktivitas N hari pindah ke Historis |
| `PO_SISA_ESKALASI_HARI` | 3 | sisa PO belum diputuskan N hari = WA ke Manager |
| `GIR_SAP_AUTO` | Y | GIR SAP yang aman diposting otomatis ke ledger |
| `GIR_SAP_DARI` | — | batas tanggal PR untuk GIR SAP otomatis |
| `PUBLIC_TRACK_KEY` | — | kode link halaman tracking umum |
| `WA_SADMIN_MAP` | — | daftar sales admin per gudang (Nama=0812…) |

## Halaman tracking umum

`PublicPage.html` + `Pub.gs` + `PubPo.gs`. Dibuka lewat link berkode (`?t=KODE`), tanpa login.
Menampilkan 8 tahap dari pengadaan PO sampai barang diterima customer, cara kirim
(kurir WH / ekspedisi + no resi), foto checking, foto packing, dan bukti terima.
Foto hanya muncul bila yang dicari nomor PO/SO/DO persis.

## Catatan

Kode dan komentar memakai bahasa Indonesia. Nama tabel, kolom, dan API memakai bahasa Inggris
singkat sesuai ERD di `docs/`.
