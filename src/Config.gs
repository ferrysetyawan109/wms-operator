/** Config.gs - skema tabel, peran, pengaturan bawaan. Sengaja kecil: 12 tabel. */
var APP_VERSION = 'FIX42-lean';
var WH = 'WBJ21';   // gudang aktif untuk request ini (diubah Wh.use). Gudang utama: WBJ21
var WH_MAIN = 'WBJ21';
/** tabel bersama semua gudang (di spreadsheet utama / hub). Tabel lain ada di spreadsheet masing-masing gudang. */
var HUB_TABLES = ['USER', 'USER_PROFILE', 'CONFIG', 'WAREHOUSE', 'CARRIER', 'TARIF', 'PATCH', 'PATCH_ROW'];

var ID_FORMAT = {
  USER: ['U', 3], SO_LINE: ['SL', 6], DOC_LINE: ['DL', 6], LEDGER: ['LG', 7], TRACK: ['TK', 7], MANIFEST_LINE: ['ML', 6],
  DRIVER_TASK: ['DT', 5], RILIS: ['RL', 5], WA_LOG: ['WL', 6], TARIF: ['TF', 5], CHANGE: ['CR', 5], DRIVER_TRACK: ['DTK', 7], FUEL_LOG: ['FUEL', 5], SERVICE_LOG: ['SV', 5], COUNT: ['CNT', 3], COUNT_LINE: ['CL', 7], STOCK_SNAP: ['SNP', 5], AUDIT: ['AUD', 5], BOM: ['BOM', 5], SAMPLE: ['SMP', 4], SAMPLE_LINE: ['SPL', 6], TITIPAN: ['TT', 4], TITIPAN_LINE: ['TTL', 6], TITIPAN_DOK: ['TTD', 6], MANUAL_STOCK: ['MS', 6], NOTIF: ['NT', 6], PATCH_ROW: ['PR', 6], INBOUND: ['INB', 4], INBOUND_LINE: ['INL', 6], GIRQ_LINE: ['GQL', 6], GIRQ_VP: ['GQV', 6]
};

var TABLE_DEFS = [
 ['USER', 'user_id', 'user_id:id, email:text*, name:text*, role:enum(ADMIN_WH|SALES_ADMIN|MANAGER|KOORDINATOR|OPERATOR|HELPER_GUDANG|KURIR|INVENTORY|FINANCE)*, pin_hash:text, active:bool, last_login_at:datetime, whs:text'],
 ['WAREHOUSE', 'code', 'code:text*, name:text*, address:text, ss_id:text, active:bool, created_by:text, created_at:datetime'],
 ['USER_PROFILE', 'email', 'email:text*, jabatan:text, photo:text, avatar:text, updated_at:datetime'],
 ['ITEM', 'code', 'code:text*, name:text, uom:text, bin:text'],
 ['CARRIER', 'name', 'name:text*, kind:enum(INTERNAL|EXTERNAL)*, active:bool'],
 ['SO', 'so_no', 'so_no:text*, so_date:date, customer:text, sales:text, status:enum(OPEN|CANCELLED)*, validated:bool, validated_by:text, validated_at:datetime, note:text, created_by:text, created_at:datetime, hold:bool, hold_note:text, po:text'],
 ['SO_LINE', 'line_id', 'line_id:id, so_no:text*, item:text*, qty:num, line_status:text, line_note:text'],
 ['DOC', 'doc_id', 'doc_id:text*, doc_no:text*, type:enum(DO|IT|RETURN|DAMAGE|GR|ADJ)*, doc_date:date*, so_no:text, party:text, from_wh:text, to_wh:text, ship_mode:enum(INTERNAL|EXTERNAL), carrier:text, status:enum(BARU|DIKIRIM|DITERIMA|DO_BALIK|POSTED|VOID)*, manifest_no:text, total_qty:num, sent_at:datetime, received_at:datetime, returned_at:datetime, note:text, warn:text, created_by:text, created_at:datetime, so_ref:text, received_by:text, pod_url:text, tujuan:text, koli:num, resi_no:text, resi_url:text'],
 ['DOC_LINE', 'line_id', 'line_id:id, doc_id:text*, item:text*, qty:num'],
 ['LEDGER', 'led_id', 'led_id:id, led_date:date, doc_id:text, doc_no:text, type:text, item:text*, qty_in:num, qty_out:num, ref:text, note:text, by:text, at:datetime'],
 ['TRACK', 'trk_id', 'trk_id:id, doc_id:text*, step:enum(VALIDASI|LEDGER|PICK_MULAI|PICK_SELESAI|CHECK|CHECK_ITEM|PACK|PACK_FOTO|MANIFEST|DIKIRIM|DITERIMA|DO_BALIK|RESI|HOLD|VOID|KOREKSI)*, by:text, at:datetime, note:text, photo_url:text'],
 ['TARIF', 'tarif_id', 'tarif_id:id, carrier:text*, tujuan:text*, harga:num*, satuan:enum(KG|KOLLI|FLAT)*, min_charge:num, sla_hari:num, note:text, berlaku_sd:date, active:bool, uploaded_by:text, uploaded_at:datetime'],
 ['STOCK_TODAY', 'item', 'item:text*, name:text, in_stock:num, committed:num, ordered:num, available:num, uom:text, snap_id:text, data_at:datetime'],
 ['STOCK_SNAP', 'snap_id', 'snap_id:id, uploaded_at:datetime, uploaded_by:text, data_at:datetime, sesi:enum(PAGI|SIANG|SORE|LAIN), whse:text, n_item:num, n_commit:num, n_minus:num, n_konflik:num, n_selisih:num, ke_ledger:bool, adj_doc:text, note:text'],
 ['BOM', 'bom_id', 'bom_id:id, parent:text*, component:text*, qty_per:num*, note:text, active:bool'],
 ['MANUAL_STOCK', 'mv_id', 'mv_id:id, mv_date:date*, kategori:enum(KARDUS|SOUVENIR|ATK)*, item:text*, uom:text, dir:enum(IN|OUT)*, qty:num*, tujuan:text, peruntukan:text, do_no:text, note:text, void:bool, void_by:text, void_at:datetime, void_reason:text, by:text, at:datetime'],
 ['SAMPLE', 'sample_id', 'sample_id:id, no:text, doc_id:text, customer:text*, sales:text, out_date:date, sla_days:num, due_date:date, status:text, note:text, created_by:text, created_at:datetime, returned_at:date, last_wa_at:datetime, wa_count:num, h1_at:datetime'],
 ['SAMPLE_LINE', 'line_id', 'line_id:id, sample_id:text*, item:text*, qty:num, qty_back:num'],
 ['GIRQ', 'gir_no', 'gir_no:id, gir_date:date, party:text, note:text, created_at:datetime, updated_at:datetime, alert_at:datetime'],
 ['GIRQ_LINE', 'line_id', 'line_id:id, gir_no:text*, item:text*, nth:num, name:text, uom:text, qty_req:num, qty_gi:num, remark:text, resi:text, resi_date:date, closed:text, st_wh:text, wh_note:text, updated_at:datetime, updated_by:text'],
 ['GIRQ_VP', 'vp_id', 'vp_id:id, src:text*, po_no:text, pr_no:text, pr_date:date, po_date:date, item:text*, nth:num, name:text, qty:num, uom:text, remark:text, resi:text, eta:text, fin_submit:date, fin_pay:date, st_wh:text, wh_note:text, alert_at:datetime, updated_at:datetime, updated_by:text'],
 ['TITIPAN', 'titipan_id', 'titipan_id:id, no:text*, customer:text*, sales:text, jenis:text, received_date:date, received_by:text, status:text*, vendor:text, vendor_kind:text, po_jasa:text, biaya:num, est_selesai:date, kondisi_awal:text, foto_url:text, sert_url:text, note:text, created_by:text, created_at:datetime, closed_at:date'],
 ['TITIPAN_LINE', 'line_id', 'line_id:id, titipan_id:text*, item:text*, serial:text, qty:num, qty_back:num, hasil:text, kondisi_balik:text'],
 ['TITIPAN_DOK', 'dok_id', 'dok_id:id, titipan_id:text*, jenis:text*, no:text*, tanggal:date, via:text, carrier:text, resi:text, tujuan:text, alamat:text, task_id:text, status:text, foto_url:text, penerima:text, note:text, by:text, at:datetime, confirmed_at:datetime'],
 ['INBOUND', 'inb_id', 'inb_id:id, no:text*, jenis:enum(ANTAR_WH|VENDOR|ECOMMERCE|RETURN)*, source:text, ref_doc:text, carrier:text, resi_no:text, koli_exp:num, koli_in:text, in_date:date, status:enum(DRAFT|DIHITUNG|MENUNGGU_APPROVAL|SELESAI|BATAL)*, doc_id:text, pdf_url:text, foto_url:text, note:text, log:text, created_by:text, created_at:datetime, approved_by:text, approved_at:datetime, closed_at:datetime, sales:text, eta:date, mode:text'],
 ['INBOUND_LINE', 'line_id', 'line_id:id, inb_id:text*, ref_doc:text, item:text*, name:text, uom:text, qty_exp:num, qty_in:num, qty_rusak:num, counted:bool, pola:text, batch:text, exp_date:date, foto_url:text, note:text, bin_rek:text, bin_final:text, koli:num, non_stok:bool, src_n:num, langsung:bool, thn_prod:text, ed_est:bool, keluar_at:datetime'],
 ['WA_LOG', 'wa_id', 'wa_id:id, at:datetime, wh:text, kind:text, doc:text, sales:text, to:text, name:text, status:text, err:text, tries:num, msg:text, by:text, manual:bool'],
 ['RILIS', 'rilis_id', 'rilis_id:id, at:datetime, by:text, aksi:text, files:text, note:text, ok:bool, versi_lama:text, versi_baru:text, backup_id:text, hasil:text'],
 ['BIN', 'code', 'code:text*, tipe:text, zona:text, lantai:text, kolom:text, sisi:text, level:text, no:text, ukuran:text, kat:text, status:text, label:text, note:text'],
 ['ITEM_META', 'item', 'item:text*, kat:text, pola:text, bin:text, confirmed:bool, umur_bln:num'],
 ['NOTIF', 'notif_id', 'notif_id:id, kind:text*, ref:text, title:text*, body:text, perm:text, seen:text, at:datetime, by:text'],
 ['AUDIT', 'aud_id', 'aud_id:id, action:text*, ref_no:text, reason:text, summary:text, n_change:int, by:text, at:datetime, undone:bool, undone_by:text, undone_at:datetime'],
 ['AUDIT_DATA', 'part_id', 'part_id:text, aud_id:text*, part:int, data:text'],
 ['CHANGE', 'req_id', 'req_id:id, kind:enum(CANCEL_DO|CANCEL_SO|EDIT_SO|KOREKSI|REOPEN_SO|LINE_STATUS|CLOSE_SO|RESTORE_DO|DO_STATUS|EDIT_DO|EDIT_HEAD|EDIT_LEDGER|REVERSE_LEDGER|DELETE_LEDGER|ADD_LEDGER|SYNC_LEDGER|SYNC_DOC)*, ref_no:text*, reason:text, payload:text, status:enum(PENDING|APPROVED|REJECTED)*, req_by:text, req_at:datetime, dec_by:text, dec_at:datetime, dec_note:text'],
 ['MANIFEST', 'mf_no', 'mf_no:text*, mf_date:date, carrier:text, driver:text, plate:text, status:enum(AKTIF|BATAL)*, created_by:text, created_at:datetime'],
 ['MANIFEST_LINE', 'ml_id', 'ml_id:id, mf_no:text*, doc_id:text*'],
 ['DRIVER_TASK', 'task_id', 'task_id:id, task_type:enum(DELIVERY|PICKUP|TRANSFER|TITIPAN)*, task_date:date, driver_email:text, driver_name:text, ref_no:text, doc_id:text, party:text, address:text, description:text, qty:num, priority:enum(NORMAL|HIGH|URGENT), planned_at:text, moda:text, status:enum(ASSIGNED|STARTED|ARRIVED|HOLD|COMPLETED|CANCELLED)*, notes:text, vehicle:text, odo_start:text, odo_end:text, km_gps:text, km_odo:text, km_rute:text, rute_min:text, trip_end_at:datetime, km_balik:text, km_balik_rute:text, odo_finish:text, balik_note:text, started_at:datetime, arrived_at:datetime, completed_at:datetime, received_by:text, pod_url:text, last_lat:text, last_lng:text, last_at:datetime, created_by:text, created_at:datetime'],
 ['DRIVER_TRACK', 'track_id', 'track_id:id, task_id:text*, driver_email:text, event:text, lat:text, lng:text, accuracy_m:num, speed_kmh:num, captured_at:datetime'],
 ['FUEL_LOG', 'fuel_id', 'fuel_id:id, driver_email:text, driver_name:text, vehicle:text*, task_id:text, liters:num*, amount:num, odometer:text, station:text, photo_url:text, fueled_at:datetime, notes:text, lat:text, lng:text'],
 ['VEHICLE', 'plate', 'plate:text*, jenis:enum(MOBIL|MOTOR)*, nama:text, interval_km:num, km_now:num, km_now_at:datetime, svc_km_last:text, svc_at_last:date, alert_level:text, alert_at:datetime, active:bool, note:text, created_by:text, created_at:datetime'],
 ['SERVICE_LOG', 'svc_id', 'svc_id:id, plate:text*, svc_date:date, odometer:num, jenis_servis:text, note:text, cost:num, by:text, created_at:datetime'],
 ['COUNT', 'count_id', 'count_id:id, scope_note:text, blind:bool, tol_pct:num, max_rounds:int, status:enum(DRAFT|COUNTING|REVIEW|PENDING_APPROVAL|DONE|CANCELLED)*, round_no:int, created_by:text, created_at:datetime, closed_at:datetime, note:text'],
 ['PATCH', 'patch_id', 'patch_id:text*, name:text*, spec:text*, active:bool, installed_by:text, installed_at:datetime, note:text'],
 ['PATCH_ROW', 'row_id', 'row_id:id, patch_id:text*, tbl:text*, data:text, created_by:text, created_at:datetime, deleted:bool, wh:text'],
 ['COUNT_LINE', 'cl_id', 'cl_id:id, count_id:text*, item:text*, round_no:int, qty_system:num, qty_counted:num, variance:num, counter:text, counted_at:datetime, status:enum(OPEN|COUNTED)*']
];
var SYSTEM_SHEETS = [['CONFIG', ['key', 'value', 'note']], ['SEQ', ['key', 'value']]];

/** target KPI dan pengaturan lain. Semua bisa diubah Manager di layar Beranda; tidak perlu setup lain. */
var DEFAULT_CONFIG = [
 ['CHECK_FOTO_WAJIB', '1', 'Checking: 1 = foto tiap item wajib, 0 = foto item opsional (berlaku bila FOTO_ITEM_MAX lebih dari 0)'],
 ['FOTO_ITEM_MAX', '1', 'Checking: maksimal foto per item (0-2). Bawaan 1 = satu foto per item. 0 = tanpa foto'],
 ['FOTO_PACK_MAX', '5', 'Packing: maksimal foto packing per DO (0-5). Bawaan 5; selain 0, minimal 1 foto wajib. 0 = tanpa foto'],
 ['KPI_ADMIN_DO_JAM', '2', 'Target Admin WH: SO tervalidasi sampai DO diinput (jam)'],
 ['KPI_SALES_VALID_JAM', '4', 'Target Sales Admin: SO masuk sampai divalidasi (jam)'],
 ['KPI_SO_VALID_MENIT', '60', 'Target Operator: SO diupload sampai tervalidasi (semua item READY) (menit)'],
 ['KPI_DO_PACK_JAM', '2', 'Target Operator: DO diinput sampai selesai packing (jam)'],
 ['KPI_ASSIGN_MENIT', '60', 'Target Admin WH: DO selesai packing sampai driver ditugaskan (menit)'],
 ['KPI_DRIVER_ANTAR_PERSEN', '99', 'Target Driver: penugasan antar yang terantar (%)'],
 ['KPI_OPERATOR_MENIT', '45', 'Target Operator: mulai pick sampai selesai packing (menit)'],
 ['KPI_KURIR_BALIK_HARI', '3', 'Target Kurir/ekspedisi: DO terkirim sampai DO balik (hari)'],
 ['SESSION_HOURS', '6', 'Lama sesi login (jam)'],
 ['STOCK_KELUAR_BELUM_POSTING', 'Y', 'Stock Today: Y = DO yang sudah diinput tapi belum diposting SAP (In Stock & Committed masih memuatnya) tetap dipotong dari stok; N = matikan'],
 ['STOCK_UNPOSTED_HARI', '2', 'Stock Today: DO yang dianggap mungkin belum diposting SAP hanya yang berumur sampai N hari sebelum waktu tarik'],
 ['STOCK_MASUK_SETELAH_SNAP', 'Y', 'Stock Today: Y = GR/masuk yang diinput SETELAH waktu tarik menambah stok; N = diabaikan (dianggap sudah ada di tarikan berikutnya)'],
 ['DRIVER_TRACK_SEC', '30', 'Interval kirim lokasi driver saat tugas berjalan (detik)'],
 ['DRIVER_MIN_MOVE_M', '40', 'Lokasi baru disimpan bila bergeser minimal N meter'],
 ['DRIVER_IDLE_MIN', '30', 'Driver berstatus Jalan dianggap diam bila tidak berpindah lebih dari ... menit'],
 ['GIRQ_WH', 'WB11', 'GIR Report: kode gudang yang memakai menu GIR Report (pisah koma). Gudang lain tidak melihat menu, datanya tidak dibuat, dan tidak ada alert'],
 ['SERVICE_KM_MOBIL', '2000', 'Servis & ganti oli mobil: setiap berapa km'],
 ['SERVICE_KM_MOTOR', '2500', 'Servis & ganti oli motor: setiap berapa km'],
 ['SERVICE_WARN_KM', '200', 'Alert SEGERA servis bila sisa km sudah segini atau kurang (alert aplikasi driver dan WA ke manager WH)'],
 ['FUEL_MIN_KML', '3', 'Km per liter di bawah angka ini ditandai janggal pada laporan solar'],
 ['COUNT_TOL_PCT', '2', 'Toleransi selisih opname (%) sebelum hitung ulang'],
 ['COUNT_MAX_ROUNDS', '3', 'Maksimum putaran hitung opname']
];
/** Kunci tambahan yang dikelola dari Mode Manager+ (tidak tampil di daftar target Beranda) */
var EXTRA_CONFIG = [['INBOUND_FEFO_KAT','RS,FA','Inbound: kode kategori yang otomatis memakai pola FEFO (pisah koma)'],
  ['INBOUND_NEAR_ED_HARI','90','Inbound: sisa umur (hari) di bawah ini diberi peringatan ED dekat'],
  ['UMUR_SIMPAN','HP:60,FT:60,RS:36,FA:36','Inbound: umur simpan default (bulan) per kode kategori, dipakai menghitung ED dari tahun produksi'],
  ['INBOUND_TRANSIT_HARI','7','Inbound: barang e-commerce langsung kirim, diingatkan bila belum keluar lebih dari N hari'],
  ['INBOUND_GIR_HARI','3','Inbound: barang sudah dicek tapi GIR (GR / IT / Return) belum dibuat lebih dari N hari ditandai telat di Monitoring GIR'],
  ['INBOUND_TUNGGU_HARI','7','Inbound: info barang (draft) tanpa perkiraan tiba dianggap telat bila lebih dari N hari belum dicek'],
  ['WA_GIR','Y','WhatsApp: kirim pesan ke sales (sesuai info Inbound) saat GIR dibuat. Y atau N'],
  ['INBOUND_AGING_HARI','90','Inbound: barang di bin yang sudah lebih dari N hari sejak diterima ditandai tua (aging)'],
  ['INBOUND_RAK_MAX_QTY','1000','Inbound: qty per baris di atas ini disarankan ke bin lantai, bukan rak'],
  ['SAMPLE_ULANG_HARI','3','Sample: ulangi pengingat WhatsApp tiap N hari selama belum kembali'],
  ['SAMPLE_H1','N','Sample: Y = kirim juga pengingat H-1 sebelum jatuh tempo'],
  ['GIRQ_SLA_HARI','14','GIR Report: SLA. GIR / PO vendor yang masih terbuka lebih dari N hari ditandai merah dan dialert ke WhatsApp manager WH'],
  ['GIRQ_ULANG_HARI','7','GIR Report: ulangi alert WhatsApp tiap N hari selama GIR / PO yang sama masih lewat SLA'],
  ['SAMPLE_SLA_DEFAULT','7','Sample: isian awal lama SLA (hari) di form; tetap bisa diubah per sample'],
  ['WA_ON','N','Notifikasi WhatsApp: Y = kirim ke sales & manager saat DO terkirim / diserahkan ke ekspedisi'],
  ['WA_MANAGER','6281253333554','WhatsApp: nomor manager sales (pisahkan koma)'],
  ['WA_MGR_WH','6282322752224','WhatsApp: nomor manager WH, menerima pesan terkirim & ekspedisi untuk semua DO (pisahkan koma)'],
  ['WA_SALES_MAP','ardhian=6281255542533;chandra=6287816300023;vechy=6282150307721','WhatsApp: pemetaan sales ke nomor, format Nama=0812xxx; Nama2=0813xxx (nama sama persis dengan kolom Sales di SO)'],
  ['WA_JEDA_DETIK','3','WhatsApp: jeda antar pengiriman ke penerima berbeda, detik (0-30). Jeda membuat nomor bot lebih aman'],
  ['WA_OWNER','61411160698','WhatsApp: nomor owner penerima laporan harian (pisahkan koma)'],
  ['WA_DIREKTUR','628164823320','WhatsApp: nomor direktur penerima laporan harian (pisahkan koma; isi - untuk mengosongkan)'],
  ['TERKIRIM_OLEH','AUTO','Status terkirim ke customer diupdate oleh: AUTO (admin bila gudang belum punya driver aktif, otomatis kembali ke driver begitu ada driver) | ADMIN | DRIVER. Admin yang menandai diterima ikut memicu WhatsApp terkirim'],
  ['WA_OWNER_WH','','WhatsApp: kode gudang yang dilaporkan ke owner (pisahkan koma; kosong = gudang utama)'],
  ['DO_AUTO_PARTIAL', 'Y', 'Input DO otomatis: Y = item PARTIAL ikut DO (sebesar stok tersedia, misal SO 6 stok 2 jadi 2); N = hanya item READY yang ikut'], ['ALAMAT_GUDANG_UTAMA', 'Grand Palace Park, Jl. A. Yani Km 32.5, Guntung Payung, Landasan Ulin, Banjar Baru, Kalimantan Selatan', 'Alamat asal untuk hitung jarak rute otomatis gudang utama'], ['AI_MODEL_CLAUDE', 'claude-sonnet-5-5', ''], ['AI_MODEL_OPENAI', 'gpt-4o', ''], ['AI_MAX_PER_JAM', '20', ''], ['BACKUP_SIMPAN', '14', 'Backup: jumlah file backup terbaru yang disimpan per gudang (yang lebih lama dibuang ke tempat sampah Drive)'], ['MODE_DO_BUTUH_VALIDASI', 'Y', ''], ['STOK_SUMBER', 'SAP', ''], ['ROLE_OVERRIDE', '', ''], ['USER_OVERRIDE', '', ''], ['UI_MENU', '', ''], ['UI_DEFAULT', '', '']];

/** Pembagian tugas (Okt 2026):
 *  SALES_ADMIN: input/edit SO, input DO penuh (partial/tambahan, edit) + GR/IT/Return/Damage + master Kit/BOM seperti ADMIN_WH (Okt 2026), minta batal SO/DO, monitoring, tracking sales.
 *  ADMIN_WH: semua SA + input DO/GR/IT, laporan harian, assignment driver, manifest, rekomendasi ekspedisi.
 *  OPERATOR: validasi, picking, checking, packing.   MANAGER: semua + koreksi + approval.
 *  Perubahan terhadap SO yang sudah punya DO atau pembatalan DO oleh selain Manager menjadi permintaan (CHANGE) yang disetujui Manager. */
var ROLE_CAN = {
  MANAGER:     ['read', 'manual', 'pakai', 'so', 'request', 'salestrack', 'validate', 'pick', 'doc', 'doin', 'gr', 'void', 'manifest', 'track', 'receive', 'users', 'config', 'dispatch', 'count', 'countwork', 'approve', 'koreksi', 'report', 'tarif', 'ledger', 'stocktoday', 'bom', 'titipan', 'titipanfin', 'inbound', 'rilis', 'girmon', 'wamon', 'driver', 'vehicle'],
  KOORDINATOR: ['read', 'manual', 'pakai', 'so', 'request', 'salestrack', 'validate', 'pick', 'doc', 'doin', 'gr', 'manifest', 'track', 'receive', 'dispatch', 'count', 'countwork', 'report', 'tarif', 'ledger', 'stocktoday', 'bom', 'titipan', 'titipanfin', 'inbound', 'girmon', 'driver', 'vehicle'],   // semua menu operasional, tanpa menu Manager (approval, koreksi, Mode Manager+, onboarding, WA monitor, produktivitas, rilis) dan tanpa void / users / config
  ADMIN_WH:    ['read', 'manual', 'pakai', 'so', 'request', 'salestrack', 'doc', 'doin', 'gr', 'manifest', 'track', 'receive', 'dispatch', 'count', 'countwork', 'report', 'tarif', 'ledger', 'stocktoday', 'bom', 'titipan', 'titipanfin', 'inbound', 'girmon'],
  SALES_ADMIN: ['read', 'manual', 'pakai', 'so', 'request', 'salestrack', 'doin', 'doc', 'gr', 'bom', 'titipanfin', 'girmon'],
  OPERATOR:    ['read', 'salestrack', 'validate', 'pick', 'track', 'countwork', 'inbound'],
  HELPER_GUDANG: ['read', 'salestrack', 'validate', 'pick', 'track', 'countwork', 'inbound', 'vehicle'],   // = Operator + Kendaraan & Servis (update KM, catat servis)
  FINANCE:     ['titipan', 'titipanfin', 'pakai'],   // finance: semua menu titipan (input + monitor), tanpa akses lain
  INVENTORY:   ['manual'],   // staf gudang lain: hanya Stok Manual (lewat link ?app=inv), terbatas ke gudangnya (USER.whs)
  KURIR:       ['read', 'salestrack', 'receive', 'driver']   // KURIR = driver internal (tugas antar/pick up, GPS, solar)
};

var DOC_TYPES = {
  DO:     {dir: -1, label: 'DO', needSo: false},
  IT:     {dir: 0,  label: 'IT / Transfer'},
  RETURN: {dir: 1,  label: 'Return'},
  DAMAGE: {dir: -1, label: 'Damage'},
  GR:     {dir: 1,  label: 'GR'},
  ADJ:    {dir: 0,  label: 'Adjustment'}
};

var SCHEMA = (function(){
  var out = {};
  TABLE_DEFS.forEach(function(d){
    var cols = d[2].split(',').map(function(s){
      s = s.trim(); var req = false;
      if (s.charAt(s.length - 1) === '*') { req = true; s = s.slice(0, -1); }
      var i = s.indexOf(':'), name = s.slice(0, i), t = s.slice(i + 1), c = {name: name, req: req};
      var m = t.match(/^enum\((.*)\)$/);
      if (m) { c.type = 'enum'; c.values = m[1].split('|'); } else c.type = t;
      return c;
    });
    out[d[0]] = {name: d[0], pk: d[1], cols: cols, colNames: cols.map(function(c){ return c.name; }), colMap: cols.reduce(function(a, c){ a[c.name] = c; return a; }, {})};
  });
  return out;
})();