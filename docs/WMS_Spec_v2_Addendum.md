# WMS Spec v2 – Addendum
Update dari 4 keputusan Ferry: (1) SO dari data WMS WSI, (2) rekomendasi KOD & Tukar Guling, (3) per item + scan code, (4) 1 WH = 1 GSheet, digabung ke GSheet WH Manager.

Dokumen ini **menimpa** bagian terkait di `WMS_AppScript_Spec_Prompt_ERD.md`. Bagian lain tetap berlaku.

---

## 1. Arsitektur: 1 WH = 1 GSheet + Manager Hub

```mermaid
flowchart TB
    subgraph HUB["GSheet WH Manager (HUB)"]
        REG["m_wh_registry\n(wh_id, spreadsheet_id, status, last_sync)"]
        MST["Master pusat\nm_item, m_item_barcode, m_partner,\nm_txn_type, m_user"]
        XT["x_transit\n(dokumen lintas WH)"]
        CON["c_* konsolidasi\n(c_stock, c_so, c_inbound, c_delivery, c_loop)"]
        DSH["Dashboard multi-WH"]
    end
    subgraph WH1["GSheet Banjarbaru"]
        T1["t_* transaksi + ledger"]
        R1["rpt_summary"]
    end
    subgraph WH2["GSheet Muara Teweh"]
        T2["t_* transaksi + ledger"]
        R2["rpt_summary"]
    end
    subgraph WHN["GSheet WH lain (Balikpapan, Berau, Jakarta...)"]
        TN["t_* transaksi + ledger"]
    end
    SRC["Data SO WMS WSI (existing)"] --> T1
    SRC --> T2
    SRC --> TN
    MST -- "sync turun (versioned, read-only di WH)" --> T1
    MST --> T2
    T1 -- "sync naik incremental" --> CON
    T2 --> CON
    TN --> CON
    T1 <--> XT
    T2 <--> XT
    TN <--> XT
    CON --> DSH
```

### Prinsip
- **Satu codebase, banyak deployment.** Kode ditaruh di **Apps Script Library**. Tiap GSheet WH punya script tipis (bound) yang cuma isi `WH_ID` + panggil library. Update kode = naikkan versi library, bukan copy-paste ke 6 sheet.
- **Master data satu pintu di HUB** (item, barcode, partner, txn type, user). WH sheet menyimpan salinan read-only. Edit hanya MANAGER di HUB, lalu sync turun.
- **Transaksi dan ledger tinggal di sheet WH masing-masing.** Keuntungan: lock tidak rebutan antar WH, kuota Apps Script terpisah, 1 WH bermasalah tidak mematikan yang lain, dan batas ukuran Sheets jauh lebih lega.
- **Konsolidasi pakai Apps Script pull incremental** (hourly + tombol sync manual), BUKAN IMPORTRANGE untuk tabel besar. Pakai watermark `updated_at` per tabel per WH. IMPORTRANGE hanya untuk tab kecil seperti `rpt_summary`.
- **Setiap WH sheet punya `rpt_summary`** (KPI pre-agregat: SO per status, akurasi pick, stok per kategori, open loop overdue, expiry mendekati). HUB cukup tarik ini untuk dashboard cepat; detail ditarik saat drill-down.

### Dokumen lintas WH (kasus yang tadi kamu sebut)
Karena data terpisah per sheet, semua yang melibatkan 2 WH lewat tabel **`x_transit`** di HUB:

| Skenario | Alur |
|---|---|
| GI dari WH A ke WH B (antarcabang, GI from GIR) | WH A posting OUT-GI-BRANCH -> baris `x_transit` status `IN_TRANSIT`. WH B lihat daftar incoming (filter `dest_wh`), terima via IN-GIR -> status `RECEIVED` / `DISCREPANCY`. |
| SO Balikpapan dikirim dari stok Jakarta | SO masuk ke sheet **Jakarta** (karena `ship_from_wh = Jakarta`) dengan `so_branch = Balikpapan`. Status delivery di-mirror ke `x_transit` supaya Balikpapan bisa pantau. |
| PO Balikpapan diterima di Jakarta | GRPO di sheet Jakarta dengan `owner_branch = Balikpapan`. Muncul di `x_transit` sebagai "stok milik Balikpapan, sedang di Jakarta", menunggu transfer. |
| Ex sample / loan (barang balik ke WH lain) | `t_open_loop` tetap di WH pemilik; kalau barang balik ke WH berbeda, penerimaan menutup loop lewat `x_transit`. |

`x_transit` kolom minimal: `xdoc_id, xdoc_type, src_wh, dest_wh, owner_branch, ref_doc, status, qty_lines_json, created_at, updated_at, closed_at`. Tulis ke HUB pakai LockService + idempotency key.

---

## 2. Integrasi dengan yang sudah ada (WMS WSI + SOPicker/AppSheet)

### 2.1 SO bersumber dari data WMS WSI
- Jangan bikin tabel SO baru yang dobel input. Apps Script **membaca** data SO dari WMS WSI (via `SpreadsheetApp.openById` atau tab yang sudah ada), lalu membuat `t_so_header/line` di sheet WH tujuan.
- **Routing ke WH**: berdasarkan `ship_from_wh` (bukan cabang SO). SO cabang tapi stok di Jakarta masuk sheet Jakarta.
- **Dedup**: kunci unik `so_no + line_no`. Sinkron berulang tidak boleh bikin baris dobel; kalau SO berubah setelah validasi, tandai `SO_CHANGED` dan minta validasi ulang (jangan ditimpa diam-diam).
- **Trigger**: time-driven tiap 1-2 menit (SO baru "langsung muncul" di tim validasi) + notifikasi ke role VALIDATOR.
- **Write-back**: status SO (validated / picked / delivered) boleh ditulis balik ke WMS WSI di kolom status khusus, supaya sistem lama tetap terlihat konsisten. Tentukan satu kolom pemilik, hanya Apps Script yang menulis.

### 2.2 Koeksistensi dengan AppSheet (SOPicker, BIN/QR, final count, dll)
Aturan emas: **satu tabel, satu penulis**. Dua sistem menulis ke baris yang sama = data rusak.

| Opsi | Kapan dipilih |
|---|---|
| **A. Ganti bertahap**: tahap yang sudah ada di AppSheet (mis. picking SOPicker) tetap jalan, tahap baru (checking, packing, delivery, inbound) pakai Apps Script. Handoff lewat status SO. | Paling aman, tidak ganggu operasional sekarang. **Saya rekomendasikan ini.** |
| **B. Apps Script jadi backend, AppSheet jadi UI** | Kalau mau tetap tampilan AppSheet, tapi logika berat (bin recommender, ledger, OCR) di script. |
| **C. Migrasi penuh ke Apps Script** | Setelah A stabil di 2 WH. |

Kolom/tabel existing (BIN Location/QR, stock ledger, GR/DO monitoring, Final Count STO) **dipakai ulang**, bukan dibuat ulang. Fase 0 di bawah gunanya untuk memetakan itu.

---

## 3. Per item + scan code

### 3.1 Prinsip
- Unit kerja = **line item** (bukan per SO sekaligus). Satu scan = satu event tercatat.
- Berlaku di: picking, checking, inbound receiving, put-away (scan bin), stock opname.
- Tiap line punya `scan_mode`:

| scan_mode | Untuk | Perilaku |
|---|---|---|
| `PER_SERIAL` | SCBA, cylinder, item bernomor seri | Wajib scan serial tiap unit. Serial dicek: ada di bin itu, belum keluar, tidak duplikat. |
| `PER_PCS` | Item bernilai tinggi / rawan selisih | Tiap pcs di-scan, qty naik otomatis. |
| `PER_LINE_QTY` | Item volume besar (sarung tangan, masker, dll) | Scan sekali untuk konfirmasi item, lalu input qty (numpad besar). |

Default mode ditentukan di `m_item.scan_mode`, bisa di-override per kategori.

### 3.2 Jenis kode yang dikenali
- **Bin QR** (sudah ada di sistem BIN/QR): scan bin dulu, baru item. Urutan `BIN -> ITEM -> QTY`.
- **Item barcode/QR**: tabel `m_item_barcode (barcode, item_code, uom, pack_qty)`. Satu item boleh banyak barcode (barcode vendor beda-beda, barcode internal, kemasan dus vs pcs).
- **Serial no** (untuk SCBA dll).
- **Dokumen/SO no** (scan QR di surat jalan untuk buka task).
- Barcode tidak dikenal -> tawarkan "daftarkan barcode baru ke item ini" (butuh approval SUPERVISOR), jangan langsung error.

### 3.3 Aturan scan
- Item salah / bin salah / serial tidak ada = **blok + pesan jelas** ("Item BUKAN di SO ini", "Bin seharusnya B-02-03").
- Over-pick = blok. Under-pick = tombol "Kurang" butuh reason code + foto.
- Input manual (tanpa scan) hanya boleh dengan reason code + foto, dan **ditandai** di laporan (metrik manual-entry rate per user).
- Foto tetap wajib per line sesuai alur sebelumnya.
- Mendukung 2 input: kamera HP (html5-qrcode) dan **scanner hardware** (keyboard wedge: field fokus otomatis, Enter = submit).
- Feedback instan: bunyi + getar + warna layar (hijau/merah) supaya picker tidak perlu baca teks.
- Scan di-debounce dan idempotent (scan ganda dalam <1 detik diabaikan).

Tabel tambahan: `t_scan_event (scan_id, ts, user, doc_type, doc_id, line_id, scan_type, raw_value, resolved_item, result OK|REJECT, reason, source CAMERA|HARDWARE|MANUAL)`. Berguna untuk audit dan hitung akurasi.

---

## 4. Rekomendasi KOD dan Tukar Guling

> Catatan jujur: definisi **Tukar Guling** saya cukup yakin, tapi **KOD** saya belum tahu pasti maksudnya di Wahana. Rekomendasi KOD di bawah berdasarkan asumsi, tolong koreksi kalau salah.

### 4.1 Tukar Guling (barang lama ditukar barang baru)
**Desain**: satu `exchange_id`, dua leg yang terhubung.
- **Leg OUT**: `OUT-TUKAR-GULING` (barang pengganti keluar).
- **Leg IN**: `IN-TUKAR-GULING` (barang lama dari customer/vendor masuk).
- Dokumen dianggap **CLOSED hanya kalau kedua leg selesai**.

Dua mode, pilih saat buat dokumen:
1. **Simultan**: driver membawa barang baru dan mengambil barang lama di titik yang sama. Di stop pengiriman, foto kedua barang (baru diserahkan, lama diambil) + nama penerima. Leg IN otomatis dibuat status `IN_TRANSIT_FROM_CUSTOMER`, lalu diterima di WH.
2. **Kirim dulu, tukar belakangan**: leg OUT keluar, sistem buat `t_open_loop` dengan due date. Leg IN menutup loop saat barang lama datang. Overdue = notif harian.

Kontrol wajib:
- Barang lama masuk **bin QUARANTINE** dulu, QC, baru diputuskan (restock / reject / scrap / kembali ke vendor).
- Cek kesetaraan item/qty/nilai antar leg. Selisih = butuh approval SUPERVISOR + reason code.
- Item serialized: serial lama dan serial baru tercatat berpasangan (penting untuk SCBA / peralatan ber-serial).
- Approval wajib sebelum leg OUT dirilis.
- Dokumen SAP yang dipakai kedua leg harus dikunci (hal yang perlu kamu konfirmasi, lihat 6).

### 4.2 KOD (asumsi: pengiriman dengan penagihan di tempat / Collect on Delivery)
Kalau asumsinya benar:
- Outbound biasa + flag `payment_collect = Y` dan `amount_to_collect`.
- Di stop pengiriman driver: wajib input nominal diterima, metode (tunai/transfer), foto bukti. Selisih nominal = flag merah.
- **Cash settlement**: `t_open_loop` tipe `CASH` per driver. Driver setor -> admin/finance konfirmasi -> loop CLOSED. Aging dipantau.
- Untuk ekspedisi eksternal: nominal KOD tercantum di manifest, dan status "dana belum diterima dari ekspedisi" dipantau sebagai loop.
- Barang KOD tidak boleh status `CLOSED` sebelum dana beres.

Kalau KOD ternyata artinya lain, bagian ini diganti, engine-nya tidak berubah (cukup ubah konfigurasi txn type).

---

## 5. PATCH untuk Master Prompt (tempel menimpa bagian terkait)

```
ARSITEKTUR DATA (MENIMPA "STACK")
- 1 Warehouse = 1 Google Spreadsheet (transaksi + ledger WH tsb).
- 1 Spreadsheet HUB milik WH Manager berisi: m_wh_registry, master pusat
  (m_item, m_item_barcode, m_partner, m_txn_type, m_user), x_transit,
  tabel konsolidasi c_*, dan dashboard.
- Kode = Apps Script Library tunggal. Tiap sheet WH punya script tipis
  (bound) berisi WH_ID dan memanggil library. Semua fungsi menerima konteks
  {whId, spreadsheetId} dari registry; DILARANG hardcode spreadsheet ID.
- Master data: edit hanya di HUB, sync turun ke WH (versioned, read-only).
- Konsolidasi: pull incremental berbasis updated_at watermark per tabel
  per WH, trigger hourly + manual. Jangan pakai IMPORTRANGE untuk tabel
  besar. Tiap WH menyediakan rpt_summary untuk dashboard cepat.
- Dokumen lintas WH (GI/GIR antarcabang, SO beda ship-from, PO branch
  diterima WH lain) lewat tabel x_transit di HUB dengan idempotency key
  dan LockService. Pisahkan owner_branch dari physical/ship_from_wh.

SO INTAKE (MENIMPA "SO diinput")
- SO dibaca dari data WMS WSI yang sudah ada (jangan input ulang).
  Routing ke sheet WH berdasarkan ship_from_wh. Dedup so_no+line_no.
  Perubahan SO setelah validasi -> status SO_CHANGED, validasi ulang.
  Time-driven trigger 1-2 menit + notif ke VALIDATOR. Status ditulis
  balik ke kolom status khusus di WMS WSI (satu penulis: script ini).

KOEKSISTENSI DENGAN APPSHEET
- Tabel/kolom existing (SOPicker, BIN/QR, stock ledger, GR/DO monitoring,
  Final Count STO) dipakai ulang. Aturan: satu tabel satu penulis.
  Handoff antar sistem lewat status dokumen. Tulis adapter layer yang
  memetakan nama kolom existing -> nama internal, bukan rename kolom lama.

SCAN (MENAMBAH)
- Semua pekerjaan per line item dengan scan. scan_mode per item:
  PER_SERIAL | PER_PCS | PER_LINE_QTY. Urutan scan BIN -> ITEM -> QTY.
  Resolusi barcode lewat m_item_barcode (banyak barcode per item).
  Dukung kamera (html5-qrcode) dan scanner hardware (keyboard wedge).
  Input manual hanya dengan reason code + foto dan dicatat di
  t_scan_event. Blok item/bin/serial salah dengan pesan Bahasa Indonesia.
  Scan idempotent dan debounce. Feedback bunyi/getar/warna.

TAMBAHAN SKENARIO
- Tukar Guling: exchange_id dengan 2 leg terhubung (OUT dan IN), mode
  simultan atau open-loop, barang lama ke QUARANTINE, serial berpasangan,
  approval, close hanya jika kedua leg selesai.
- KOD: flag payment_collect + amount_to_collect, input nominal dan bukti
  di stop pengiriman, cash settlement loop per driver, tidak boleh CLOSED
  sebelum dana beres.
```

---

## 6. Fase build (revisi)

| Fase | Isi | Catatan |
|---|---|---|
| **0 Discovery** | Petakan tabel existing: header WMS WSI (SO), SOPicker, BIN/QR, ledger, GR/DO. Output: mapping kolom + keputusan Opsi A/B/C di 2.2. | **Mulai dari sini.** Butuh header kolom tabel existing. |
| 1 Foundation | Library, registry, HUB, sync master, Db/Auth/StateMachine/Ledger/Audit, `t_scan_event`. | Multi-sheet sejak awal. |
| 2 SO intake + Picking + Checking (scan) | Ingest dari WMS WSI, validasi, picking/checking scan. | Pilot Banjarbaru. |
| 3 Packing + Delivery | Internal (driver, KM, GPS, foto) + eksternal (manifest, TTD). | |
| 4 Inbound + OCR + Put-away | OCR, cek per item, rekomendasi bin FIFO/FEFO. | |
| 5 Lintas WH | `x_transit`, in-transit, cross-branch SO, PO branch. | Setelah Muara Teweh jalan. |
| 6 Skenario khusus | Customer asset, loop, return, purchase return, Tukar Guling, KOD. | |
| 7 Konsolidasi + Dashboard | `c_*`, sync, dashboard control tower di GSheet WH Manager. | |

---

## 7. Yang masih perlu dikonfirmasi
1. **Header kolom** tabel SO di WMS WSI (dan tabel SOPicker/BIN/ledger yang mau dipakai ulang). Ini bahan Fase 0.
2. **Definisi KOD** di Wahana, dan dokumen SAP untuk Tukar Guling.
3. **Opsi koeksistensi** A / B / C di bagian 2.2.
4. Siapa yang **punya akses edit HUB**, dan apakah WH lain (Balikpapan, Berau) boleh lihat data WH lain atau hanya WH sendiri.
