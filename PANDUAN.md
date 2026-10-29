# Aplikasi WMS Operator (pembungkus)

Isi aplikasi tetap berjalan di Apps Script. Folder ini hanya "bungkus" supaya HP bisa memasang ikon dan membukanya layar penuh.
Menu yang tampil: Checking & Packing, Inbound, Tugas Saya (driver), Dashboard Driver (driver).

## 0. Sebelum mulai
1. Timpa Index.html baru ke Apps Script, lalu Deploy > Manage deployments > Edit > New version.
2. Catat link Web App yang berakhiran /exec.
3. Cek dulu di HP: buka  <link /exec>?app=op  Harusnya hanya menu operator.

## 1. Isi config.js
Buka config.js, ganti GANTI_DENGAN_ID_DEPLOYMENT dengan ID di link /exec kamu. Simpan.

## 2. Hosting gratis, pilih salah satu

### A. Cloudflare Pages (paling mudah, tanpa Git)
1. Daftar gratis di dash.cloudflare.com.
2. Workers & Pages > Create > Pages > Upload assets.
3. Beri nama proyek, mis. wms-operator. Seret SEMUA isi folder ini (bukan zip-nya) lalu Deploy.
4. Hasilnya link seperti https://wms-operator.pages.dev

### B. GitHub Pages
1. Buat repo publik baru, upload semua file di folder ini.
2. Settings > Pages > Branch: main / root > Save.
3. Link: https://<user>.github.io/<repo>/

## 3. Pasang di HP operator dan driver
- Android (Chrome): buka link hosting > menu titik tiga > Pasang aplikasi (Install app).
- iPhone (Safari): buka link > Bagikan > Tambah ke Layar Utama.
Login seperti biasa: email dan PIN.

## 4. Uji wajib sebelum dipakai massal
- Foto packing / inbound: ambil foto dari dalam aplikasi.
- Driver: izinkan lokasi saat diminta, jalankan satu tugas dan cek titik GPS tercatat.
- Kalau kamera atau lokasi tidak berfungsi di bungkus, pakai ikon dari link /exec?app=op langsung (Chrome > Tambahkan ke layar utama). Fungsinya sama, hanya tanpa pembungkus.

## Catatan
- Perubahan aplikasi (menu, perbaikan) otomatis terbawa, cukup deploy New version di Apps Script. Pembungkus tidak perlu diunggah ulang.
- Ganti link deployment? Edit config.js dan unggah ulang.
- Tidak ada mode offline; semua data tetap online.
