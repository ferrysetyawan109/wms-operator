# Urutan file di Apps Script (penting)

Apps Script memuat semua file .gs jadi satu ruang nama, dari atas ke bawah.
File tambahan di bawah ini membungkus fungsi yang sudah ada, jadi urutannya wajib benar.
Kalau urutan salah, menu Cek kesiapan (menu Manager > Cek kesiapan) akan memberi tahu.

| # | File | Catatan |
|---|------|---------|
| 1 | Config.gs | tabel, kolom, peran, config bawaan |
| 2 | Util.gs | fungsi dasar (tanggal, angka, teks) |
| 3 | Db.gs | lapisan data + cache tabel (dipakai Cepat.gs) |
| 4 | Core.gs | pengguna, stok, SO, dokumen, tracking |
| 5 | Wh.gs | multi-gudang |
| 6 | Api.gs | pintu rpc + daftar API |
| 7 | *(file inti milikmu yang belum ada di repo ini)* | God, Notify, Photo, Perm, Profile, Patch, Peng, Resi, StockToday, Inbound, Ledger, Driver, Titipan, Manual, Vehicle, Fuel, Count, Sample, Bin, Tarif, Report, Kpi, Home, Change, Backup, Onboard, Rilis, dll |
| 8 | Pub.gs | halaman tracking umum |
| 9 | Setup.gs | pembuatan sheet + menu |
| 10 | Ai.gs | minta patch ke AI |
| 11 | GirRep.gs | GIR Report |
| 12 | Antrean.gs | antrean checking |
| 13 | ValPartial.gs | validasi SO sebagian |
| 14 | FotoItem.gs | foto contoh barang |
| 15 | PrePick.gs | rak outbound |
| 16 | ItPack.gs | IT keluar ikut checking |
| 17 | TopCust.gs | laporan top customer |
| 18 | PoMon.gs | Monitoring PO |
| 19 | PoNotif.gs | WA / email PO + daftar sales admin |
| 20 | PoPickup.gs | pick up antar cabang |
| 21 | PoLacak.gs | Lacak PO (9 tahap) |
| 22 | PoMasuk.gs | barang masuk purchasing |
| 23 | PoBayar.gs | pembayaran PO (Finance) |
| 24 | SiapKirim.gs | DO siap kirim tertahan |
| 25 | PubPo.gs | halaman umum: PO sampai diterima + foto |
| 26 | PoSheet.gs | sumber PR List (Google Sheet / Excel) + Gudang PO |
| 27 | LedgerSrc.gs | impor ledger lama per gudang |
| 28 | Demo.gs | gudang DEMO untuk presentasi |
| 29 | PoSisa.gs | PO datang sebagian |
| 30 | GirSap.gs | GIR SAP yang belum ada di WMS |
| 31 | UiMod.gs | pemuat file Mod_*.html |
| 32 | Cek.gs | Cek kesiapan |
| 33 | Jadwal.gs | jadwal gabungan wmsJam |
| 34 | **Cepat.gs** | **WAJIB PALING BAWAH** (cache + pengaman jawaban + login) |

File HTML (urutannya tidak berpengaruh): Index.html, PoMonUI.html, PublicPage.html,
Mod_aset.html, Mod_drvmap.html, Mod_inbound.html, Mod_kendaraan.html, Mod_manager.html,
Mod_manual.html, Mod_titipan.html.

## Catatan nama file

- `Cepat.gs` BUKAN `Perf.gs`. `Perf.gs` adalah pencatat kinerja bawaan (dipakai Api.gs) dan
  tidak boleh ditimpa. Kalau tertimpa, pulihkan dari Apps Script > Project history.
