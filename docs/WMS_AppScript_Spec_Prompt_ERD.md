# WMS Mini – Google Apps Script
Spec, Master Prompt, ERD, dan Schema untuk Inbound + Outbound
Owner: Ferry (Warehouse Manager, PT Wahana Safety Indonesia)

---

## 0. Cara pakai dokumen ini
1. Copy **Bagian 1 (Master Prompt)** ke AI coding assistant (Claude / Gemini / dll).
2. Lampirkan **Bagian 3 (ERD)**, **Bagian 4 (Schema)**, dan **Bagian 5 (Transaction Type Master)** sebagai konteks.
3. Minta AI generate per fase (Bagian 6), jangan sekaligus. Test tiap fase di 1 warehouse (Banjarbaru) dulu.

---

## 1. MASTER PROMPT

```
ROLE
Kamu adalah Senior Warehouse Manager (15+ tahun, multi-branch, SAP B1 user)
sekaligus Full-time Google Apps Script engineer kelas dunia. Kamu mikir
dari sisi operasional gudang DAN dari sisi kode yang rapi, aman, cepat.

KONTEKS BISNIS
- PT Wahana Safety Indonesia, distributor safety equipment (SCBA, helm,
  filter, APD, dll). ERP: SAP Business One.
- Warehouse aktif: Banjarbaru, Muara Teweh. Menyusul: Balikpapan, Berau,
  Jakarta, dst. Sistem harus MULTI-WAREHOUSE / MULTI-BRANCH sejak awal.
- Tujuan: mini WMS yang jadi "control tower" dan standar semua cabang.
- Bukan pengganti SAP. SAP tetap sumber dokumen resmi; WMS mengontrol
  eksekusi fisik (siapa, kapan, bin mana, qty berapa, bukti foto).

STACK (WAJIB)
- Google Apps Script (V8) sebagai backend, Google Sheets sebagai database,
  Google Drive untuk foto/dokumen/TTD, HTML Service (mobile-first) sebagai UI.
- Tanpa server eksternal. Library JS via CDN boleh (html5-qrcode untuk scan,
  signature_pad untuk TTD).
- OCR dokumen: buat OcrService yang PLUGGABLE (default Gemini API via
  UrlFetchApp; fallback Drive OCR). API key di PropertiesService, jangan hardcode.

PROSES OUTBOUND (urut, tidak boleh loncat status)
1. SO diinput -> langsung muncul di aplikasi tim untuk VALIDASI
   (validator cek kelengkapan, stok source, ship-from WH, alamat).
2. Setelah valid -> PICKING: picker mencocokkan item code, foto, bin code,
   dan qty. Bin disarankan sistem (FEFO/FIFO). Salah bin / salah item = blok.
3. CHECKING: checker verifikasi item code, foto, jumlah barang.
4. PACKING: packer input jumlah koli, lalu memilih INTERNAL atau EXTERNAL.
5a. INTERNAL: penugasan ke driver -> driver validasi -> check-in awal sebelum
    berangkat (input KM awal) -> per titik tujuan (1..n): KM tujuan,
    capture lokasi GPS, foto penerima, nama penerima -> selesai.
5b. EXTERNAL: sistem generate MANIFEST: jumlah koli, nama ekspedisi,
    driver ekspedisi, plat nomor, kontak, TTD serah terima -> selesai.

PROSES INBOUND
1. Upload/foto dokumen (PO/DO/surat jalan/GIR) -> OCR jadi teks -> parsing
   ke baris item (user bisa koreksi manual sebelum lanjut).
2. Match ke referensi sesuai Transaction Type (PO, GIR, SO asal, dll).
3. Pengecekan fisik 1-1 per item/line: kondisi (BAIK/RUSAK), kurang, lebih,
   foto bukti, batch, expiry, serial (kalau item serialized).
4. Sistem kasih REKOMENDASI BIN dengan aturan FIFO / FEFO.
5. PUT AWAY = penunjukan bin + rekomendasi penempatan; operator konfirmasi
   (scan bin) setelah menaruh. Barang RUSAK -> bin QUARANTINE otomatis.

SKENARIO KHUSUS (semua harus bisa lewat config, bukan kode terpisah)
Lihat tabel Transaction Type Master. Intinya: satu engine, banyak
txn_type dengan flag: owner, ref wajib, dampak stok, expected return,
approval. Termasuk: barang milik customer (SCBA refill, TIDAK masuk stok
Wahana), PO branch diterima di WH lain, SO cabang dikirim dari WH lain,
inventory transfer yang harus kembali (tracking aging), return customer,
purchase return, free sample, tukar guling.

ATURAN ENGINEERING
- Arsitektur berlapis: Router(doGet/doPost) -> Service -> Repository -> Sheet.
  Tidak ada akses Sheet langsung dari Service.
- Semua write pakai LockService + idempotency key (uuid dari client) agar
  double-tap di HP tidak bikin data dobel.
- Batch read/write (getValues/setValues), cache master data dengan
  CacheService. Hindari getValue di dalam loop.
- STOCK = LEDGER APPEND-ONLY. Stock balance dihitung dari ledger (atau
  tabel balance yang diupdate dalam lock yang sama). Tidak ada edit/hapus
  baris ledger; koreksi = reversal entry.
- State machine eksplisit per dokumen; fungsi transition(from,to,actor)
  menolak transisi ilegal dan menulis audit_log.
- RBAC: ADMIN_SO, VALIDATOR, PICKER, CHECKER, PACKER, DRIVER, RECEIVER,
  SUPERVISOR, MANAGER. Tiap endpoint cek role + warehouse scope.
- Foto: kompres di client (max sisi 1280px, JPEG ~0.7), upload ke Drive
  folder terstruktur /WMS/{WH}/{yyyy-mm}/{doc_no}/, simpan file_id saja.
- GPS: navigator.geolocation (wajib di check-in driver & tiap stop),
  simpan lat,lng,accuracy,timestamp.
- Exception flow wajib ada: qty kurang saat picking (partial / backorder),
  override oleh SUPERVISOR dengan reason code, rework checking, SO batal.
- Setiap error dikembalikan ke UI sebagai pesan Bahasa Indonesia yang
  jelas ("Bin salah. Seharusnya B-02-03"), bukan stack trace.
- Kode ada JSDoc, konstanta di Config.gs, tanpa magic string.
- Siapkan unit-test sederhana (fungsi test_* di Tests.gs) untuk:
  state machine, bin recommender, ledger balance.

OUTPUT YANG DIMINTA (per fase, lihat tiap prompt fase)
Tulis file lengkap siap paste (.gs dan .html), urutan file, cara setup
trigger/deployment, dan checklist test. Jangan potong kode dengan "...".
Kalau ada asumsi, tulis di awal dan beri opsi.
```

---

## 2. Flow ringkas

### 2.1 Outbound state machine
```
SO_NEW -> SO_VALIDATED -> PICKING -> PICKED -> CHECKING -> CHECKED
  -> PACKED -> (INTERNAL) DRIVER_ASSIGNED -> DRIVER_VALIDATED
                -> DEPARTED (KM awal) -> DELIVERING (stop 1..n) -> DELIVERED -> CLOSED
            -> (EXTERNAL) MANIFESTED -> HANDED_OVER (TTD) -> CLOSED
Cabang samping: ON_HOLD, PARTIAL, CANCELLED, REJECTED_AT_VALIDATION
```
Guard penting:
- PICKING: item code + bin code + qty harus match, foto wajib per line.
- CHECKING: checker tidak boleh orang yang sama dengan picker (Picker-Checker separation).
- DEPARTED: KM awal wajib, GPS wajib.
- Tiap STOP: KM, GPS, foto penerima, nama penerima wajib semua.

### 2.2 Inbound state machine
```
INB_DRAFT -> DOC_UPLOADED -> OCR_DONE -> OCR_REVIEWED -> MATCHED
  -> RECEIVING (cek 1-1) -> RECEIVED -> PUTAWAY_TASKED -> PUTAWAY_DONE -> CLOSED
Cabang samping: DISCREPANCY (kurang/lebih/rusak, butuh keputusan), REJECTED
```

### 2.3 Logika rekomendasi bin (urutan prioritas)
1. Barang **RUSAK / reject** -> bin tipe QUARANTINE (hard rule).
2. Item **track_expiry = Y** -> FEFO: jangan campur expiry beda dalam 1 bin
   kecuali policy mengizinkan; batch expiry lebih dekat harus lebih mudah
   diambil (bin depan / level bawah).
3. Item non-expiry -> FIFO: stok lama diambil dulu; batch baru ke bin baru
   atau di belakang.
4. Konsolidasi: kalau item sama sudah ada di bin yang masih ada kapasitas
   dan batch/expiry kompatibel, pakai bin itu.
5. Zona sesuai kategori item (SCBA, helm, filter, dll) dan dimensi/berat.
6. Fast mover (ABC = A) -> bin paling dekat staging/dispatch.
7. Tidak ada bin cocok -> alert SUPERVISOR (jangan diam-diam taruh sembarang).

Rekomendasi picking: bin dengan **expiry terdekat (FEFO)** atau **received
date tertua (FIFO)** yang qty-nya cukup. Kalau tidak cukup 1 bin, pecah
beberapa bin.

---

## 3. ERD

```mermaid
erDiagram
    WAREHOUSE ||--o{ BIN : has
    WAREHOUSE ||--o{ USER : scopes
    ITEM ||--o{ STOCK_LEDGER : moves
    BIN ||--o{ STOCK_LEDGER : holds
    TXN_TYPE ||--o{ INBOUND_HEADER : classifies
    TXN_TYPE ||--o{ SO_HEADER : classifies
    PARTNER ||--o{ INBOUND_HEADER : from
    PARTNER ||--o{ SO_HEADER : to

    INBOUND_HEADER ||--o{ INBOUND_LINE : contains
    ITEM ||--o{ INBOUND_LINE : refers
    INBOUND_LINE ||--o| PUTAWAY_TASK : generates
    BIN ||--o{ PUTAWAY_TASK : target
    INBOUND_LINE ||--o{ STOCK_LEDGER : posts
    PARTNER ||--o{ CUSTOMER_ASSET : owns
    INBOUND_HEADER ||--o{ CUSTOMER_ASSET : receives

    SO_HEADER ||--o{ SO_LINE : contains
    ITEM ||--o{ SO_LINE : refers
    SO_LINE ||--o{ PICK_LINE : allocates
    BIN ||--o{ PICK_LINE : from
    PICK_LINE ||--o| CHECK_LINE : verified_by
    SO_HEADER ||--o{ PACK : packed_into
    PACK ||--o| DELIVERY_INTERNAL : mode_internal
    PACK ||--o| MANIFEST_EXTERNAL : mode_external
    DELIVERY_INTERNAL ||--o{ DELIVERY_STOP : has
    USER ||--o{ DELIVERY_INTERNAL : drives

    SO_HEADER ||--o{ OPEN_LOOP : may_create
    INBOUND_HEADER ||--o{ OPEN_LOOP : may_close
    ALL_DOCS ||--o{ AUDIT_LOG : logged
    ALL_DOCS ||--o{ ATTACHMENT : evidence

    WAREHOUSE {
        string wh_id PK
        string wh_name
        string branch
        bool active
    }
    USER {
        string user_id PK
        string name
        string role
        string wh_id FK
        string email
        bool active
    }
    ITEM {
        string item_code PK
        string item_name
        string uom
        string category
        bool track_batch
        bool track_expiry
        bool track_serial
        string pick_rule "FIFO|FEFO"
        string abc_class
        float weight_kg
    }
    BIN {
        string bin_code PK
        string wh_id FK
        string zone
        string bin_type "STORAGE|QUARANTINE|STAGING|PACK"
        float capacity
        bool active
    }
    PARTNER {
        string partner_id PK
        string partner_type "CUSTOMER|VENDOR|BRANCH|EXPEDITION"
        string name
        string address
        string contact
    }
    TXN_TYPE {
        string txn_code PK
        string direction "IN|OUT"
        string sap_doc
        bool ref_required
        string stock_owner "WAHANA|CUSTOMER|BRANCH"
        bool affects_sap_stock
        bool expected_return
        bool approval_required
    }
    STOCK_LEDGER {
        string ledger_id PK
        datetime ts
        string wh_id FK
        string item_code FK
        string bin_code FK
        string batch_no
        date expiry_date
        float qty_in
        float qty_out
        string owner_type
        string owner_id
        string txn_code FK
        string ref_doc
        string actor
    }
    INBOUND_HEADER {
        string inb_id PK
        string txn_code FK
        string wh_id FK
        string owner_branch
        string partner_id FK
        string ref_doc_no
        string doc_file_id
        string ocr_status
        string status
        string received_by
        datetime created_at
    }
    INBOUND_LINE {
        string inb_line_id PK
        string inb_id FK
        string item_code FK
        float qty_doc
        float qty_received
        float qty_good
        float qty_bad
        string batch_no
        date expiry_date
        string serial_no
        string condition
        string photo_id
        string rec_bin FK
        string note
    }
    PUTAWAY_TASK {
        string task_id PK
        string inb_line_id FK
        string rec_bin FK
        string actual_bin FK
        float qty
        string status
        string done_by
        datetime done_at
    }
    CUSTOMER_ASSET {
        string asset_id PK
        string partner_id FK
        string inb_id FK
        string item_code
        string serial_no
        string status "RECEIVED|IN_PROCESS|READY|RETURNED"
        date returned_at
    }
    SO_HEADER {
        string so_no PK
        string txn_code FK
        string so_branch
        string ship_from_wh FK
        string partner_id FK
        string ship_to
        string status
        string validated_by
        datetime validated_at
        string source
    }
    SO_LINE {
        string so_line_id PK
        string so_no FK
        string item_code FK
        float qty_req
        float qty_picked
        float qty_checked
    }
    PICK_LINE {
        string pick_id PK
        string so_line_id FK
        string rec_bin FK
        string scanned_bin
        string scanned_item
        float qty_picked
        string batch_no
        string photo_id
        string picker
        datetime ts
    }
    CHECK_LINE {
        string check_id PK
        string pick_id FK
        string scanned_item
        float qty_checked
        string photo_id
        string result "OK|MISMATCH"
        string checker
        datetime ts
    }
    PACK {
        string pack_id PK
        string so_no FK
        int koli_count
        string mode "INTERNAL|EXTERNAL"
        string packed_by
        datetime ts
    }
    DELIVERY_INTERNAL {
        string dlv_id PK
        string pack_id FK
        string driver_id FK
        string vehicle
        float km_start
        float lat_start
        float lng_start
        datetime departed_at
        string status
    }
    DELIVERY_STOP {
        string stop_id PK
        string dlv_id FK
        int seq
        string ship_to
        float km_at_stop
        float lat
        float lng
        string receiver_name
        string photo_id
        datetime ts
    }
    MANIFEST_EXTERNAL {
        string mf_id PK
        string pack_id FK
        int koli_count
        string expedition_name
        string driver_name
        string plate_no
        string contact
        string signature_file_id
        datetime ts
    }
    OPEN_LOOP {
        string loop_id PK
        string out_ref
        string txn_code
        string partner_id
        date expected_return
        string status "OPEN|CLOSED|OVERDUE"
        string closed_by_ref
    }
    ATTACHMENT {
        string file_id PK
        string ref_type
        string ref_id
        string kind "PHOTO|DOC|SIGNATURE"
        string drive_url
        datetime ts
    }
    AUDIT_LOG {
        string log_id PK
        datetime ts
        string actor
        string doc_type
        string doc_id
        string from_status
        string to_status
        string reason
    }
```

---

## 4. Schema Google Sheets (1 sheet = 1 tabel)

Aturan umum: baris 1 = header, kolom A selalu PK, kolom akhir selalu
`created_at, created_by, updated_at, updated_by`. Jangan ada merge cell.
Sheet transaksi besar (ledger, audit_log, attachment) di-archive per tahun.

| Sheet | Fungsi | Catatan |
|---|---|---|
| `m_warehouse`, `m_user`, `m_item`, `m_bin`, `m_partner`, `m_txn_type` | Master | Di-cache, edit hanya MANAGER |
| `t_so_header`, `t_so_line` | SO | status = state machine outbound |
| `t_pick_line`, `t_check_line` | Picking dan checking | Bukti foto per line |
| `t_pack`, `t_delivery_internal`, `t_delivery_stop`, `t_manifest_external` | Packing dan pengiriman | Stop dinamis 1..n |
| `t_inbound_header`, `t_inbound_line`, `t_putaway_task` | Inbound | OCR text disimpan di header |
| `t_stock_ledger` | Ledger append-only | Satu-satunya sumber stok |
| `v_stock_balance` | View hasil agregasi | Formula QUERY atau diupdate saat posting |
| `t_customer_asset` | Aset milik customer | Terpisah dari stok Wahana |
| `t_open_loop` | Barang yang harus kembali | Cron harian cek overdue |
| `t_attachment`, `t_audit_log` | Bukti dan audit | Append-only |

Trigger yang dibutuhkan:
- `onSoNew` (time-driven tiap 1-5 menit atau webhook) untuk tarik SO baru dan notif tim validasi.
- `dailyLoopCheck` (harian) untuk tandai OPEN_LOOP jadi OVERDUE dan notif.
- `dailyExpiryAlert` (harian) untuk stok mendekati expiry (30/60/90 hari, configurable).

---

## 5. Transaction Type Master (seed data)

Satu engine, konfigurasi lewat tabel ini.

| txn_code | Skenario | Dir | SAP doc | Ref wajib | Owner stok | Masuk stok SAP | Harus balik | Approval |
|---|---|---|---|---|---|---|---|---|
| IN-PO-BRANCH | PO cabang diterima di WH lain (mis. PO Balikpapan diterima Jakarta) | IN | GRPO | PO | BRANCH (owner_branch) | Ya | Tidak | Tidak |
| IN-CUST-OWN | Barang milik customer (SCBA kosong refill) | IN | Tidak ada | Customer | CUSTOMER | **Tidak** (asset ledger) | Ya | Tidak |
| IN-FS-VENDOR | Free sample vendor non PO | IN | GR non-PO | Tidak | WAHANA (value 0) | Ya (FOC) | Tidak | **Ya** |
| IN-EX-SAMPLE | Ex sample sales / ex exhibition | IN | Inventory Transfer | OUT asal | WAHANA | Ya | Menutup loop | Tidak |
| IN-GIR | GIR antar cabang | IN | Inventory Transfer / GIR | GI pengirim | WAHANA | Ya | Tidak | Tidak |
| IN-RET-CUST | Return dari customer | IN | AR Return | SO/DO asal | WAHANA | Ya (setelah QC) | Tidak | Tidak |
| OUT-SO | SO normal | OUT | Delivery | SO | WAHANA | Ya | Tidak | Tidak |
| OUT-SO-XBRANCH | SO cabang, dikirim dari WH lain (mis. SO Balikpapan dari stok Jakarta) | OUT | Delivery | SO | WAHANA | Ya | Tidak | Tidak |
| OUT-INVTRF-LOAN | Inventory transfer yang kembali (sample demo, sablon helm ke vendor) | OUT | Inventory Transfer | Tidak | WAHANA | Ya (pindah lokasi) | **Ya** | Ya |
| OUT-GI-BRANCH | Pengiriman antarcabang (GI from GIR) | OUT | GI | GIR | WAHANA | Ya | Tidak | Tidak |
| OUT-FS | Free sample ke customer | OUT | GI | Tidak | WAHANA | Ya (FOC) | Tidak | **Ya** |
| OUT-KOD | KOD | OUT | (konfirmasi) | (konfirmasi) | WAHANA | (konfirmasi) | (konfirmasi) | (konfirmasi) |
| OUT-TUKAR-GULING | Tukar guling | OUT | (konfirmasi) | Ya, link ke IN | WAHANA | Ya | Pasangan IN | Ya |
| OUT-PRET | Purchase return / reject ke vendor | OUT | Goods Return | GRPO/PO | WAHANA | Ya | Tidak | Tidak |

Field tambahan yang wajib ada karena skenario di atas:
- `owner_branch` vs `ship_from_wh` / `physical_wh` (dipisah!).
- `linked_doc` (untuk balik-ke-asal, tukar guling, GIR-GI).
- `in_transit` status untuk antarcabang.
- `reason_code` untuk FOC, override, reject.

---

## 6. Fase build (prompt per fase)

**Fase 1 Foundation**
```
Pakai konteks Master Prompt. Buat: struktur Sheets (semua tab di Schema),
Config.gs, Db.gs (repository generik berbasis header, batch I/O, LockService,
idempotency), Auth.gs (RBAC + warehouse scope), StateMachine.gs
(tabel transisi outbound dan inbound), LedgerService.gs (post, reversal,
balance), AuditService.gs. Sertakan Setup.gs yang membuat semua sheet +
seed m_txn_type dan data contoh. Plus Tests.gs.
```

**Fase 2 Outbound inti (SO sampai Packing)**
```
Buat SoService (intake + validasi, notif tim validasi), PickService,
BinRecommender (FEFO/FIFO, pecah multi-bin), CheckService (picker != checker),
PackService (koli + pilih INTERNAL/EXTERNAL). UI mobile-first HTML Service
per role: validator, picker (scan bin/item + kamera), checker, packer.
Termasuk exception: qty kurang, salah bin, override supervisor.
```

**Fase 3 Pengiriman**
```
Buat DeliveryService internal: assign driver, validasi driver, check-in awal
(KM awal + GPS), multi-stop (KM, GPS, foto penerima, nama penerima), close.
ManifestService external: generate manifest (koli, ekspedisi, driver, plat,
kontak) + signature pad, simpan TTD ke Drive, output PDF manifest.
```

**Fase 4 Inbound + OCR**
```
Buat OcrService pluggable (Gemini default) dengan prompt ekstraksi JSON
(no dokumen, vendor, tanggal, items[kode, nama, qty, uom]) dan validasi
skema hasil. UI review OCR (editable). ReceivingService cek 1-1 per line
(BAIK/RUSAK, kurang, lebih, foto, batch, expiry, serial), diskrepansi flow.
```

**Fase 5 Put-away + bin recommender**
```
Buat PutawayService: generate task dari inbound_line, rekomendasi bin sesuai
aturan prioritas (quarantine, FEFO, FIFO, konsolidasi, zona, ABC), konfirmasi
scan bin, posting ledger. Alert jika tidak ada bin cocok. Unit test untuk
recommender dengan minimal 10 kasus.
```

**Fase 6 Skenario khusus**
```
Implement lewat m_txn_type: customer asset ledger (IN-CUST-OWN), open_loop
tracker + aging + notif overdue (loan, ex sample), in-transit antarcabang
(GIR/GI), cross-branch SO (owner_branch vs physical WH), return customer
dengan QC grading (restock/reject/scrap), purchase return dari quarantine,
approval flow untuk FOC dan loan.
```

**Fase 7 Dashboard**
```
Control tower: SO by status + aging per tahap, pick/check accuracy per user,
stok per WH/bin/expiry, in-transit, open loop overdue, delivery on-time,
foto/GPS audit. Satu halaman per role + satu manager view multi-WH.
```

---

## 7. Asumsi yang perlu dikonfirmasi
1. **SO input**: dari mana? Pilihan: (a) admin input manual di app, (b) upload/export dari SAP (CSV/Excel) yang di-ingest, (c) integrasi SAP Service Layer. Prompt di atas mengasumsikan (a) atau (b).
2. **"Cek 1-1" inbound**: diasumsikan per line item (dan per serial untuk item serialized seperti SCBA), bukan per pcs semua item.
3. **KOD dan Tukar Guling**: definisi dokumen SAP dan alurnya perlu dikunci (ditandai "konfirmasi" di tabel).
4. **Put away**: diasumsikan operator tetap konfirmasi dengan scan bin setelah menaruh (bukan sekadar lihat rekomendasi). Kalau tidak mau scan, bisa dibuat opsional.
5. **Notifikasi**: email bawaan Apps Script, atau tambah Telegram/WhatsApp gateway.
6. **Kapasitas Sheets**: aman untuk volume 1-2 WH awal. Kalau ledger mendekati ratusan ribu baris atau 6 WH sudah jalan, rencanakan pindah DB (BigQuery / Cloud SQL) tanpa ubah layer Service.
