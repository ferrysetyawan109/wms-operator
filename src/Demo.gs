/** Demo.gs - gudang DEMO + akun demo untuk presentasi ke owner / direksi, dan untuk latihan tim gudang baru.
 *
 *  Isinya:
 *   1. Pagar: data gudang DEMO tidak pernah tercampur dengan gudang asli.
 *      - WA tidak pernah terkirim dari gudang DEMO (Notify dimatikan selama berada di DEMO).
 *      - Email ke gudang asal dari Monitoring PO tidak terkirim dari DEMO.
 *      - PO demo (tabel hub PO_*) hanya terlihat saat berada di gudang DEMO dan di halaman tracking umum.
 *        Digest WA purchasing, Monitoring PO, Lacak PO dan laporan gudang asli tidak ikut menghitungnya.
 *      - Akun demo hanya bisa masuk gudang DEMO. Pengguna asli tidak melihat gudang DEMO di pilihan gudang,
 *        kecuali emailnya dicantumkan di config DEMO_AKSES.
 *   2. demoSiapkan(pin): isi gudang DEMO dengan cerita lengkap "PO jadi sampai diterima customer" (6 contoh di tiap
 *      tahap + 1 SO kosong untuk diperagakan langsung) dan 7 akun demo per peran.
 *   3. demoReset(pin): hapus semua data DEMO lalu isi ulang (dipakai sebelum tiap presentasi / sesi latihan).
 *
 *  Nomor demo memakai awalan 99 (SO 9900200xx, DO 9900300xx, PO 9900100xx) supaya tidak mungkin bentrok
 *  dengan nomor SAP. Customer demo semuanya fiktif dan berakhiran "(DEMO)".
 *
 *  Berdiri sendiri: Core.gs / Api.gs / Config.gs tidak diubah. Letakkan PALING BAWAH (setelah PubPo.gs).
 *  Gudang DEMO dibuat sekali lewat Mode Manager+ > Gudang > Tambah gudang (kode DEMO), atau otomatis oleh demoSiapkan.
 */
var Demo = {
  WH: 'DEMO',
  DOMAIN: '@demo.wms',
  PRE: '99',
  USERS: [
    ['owner', 'Owner (demo)', 'MANAGER'],
    ['sales', 'Sales Admin (demo)', 'SALES_ADMIN'],
    ['purchasing', 'Purchasing (demo)', 'PURCHASING'],
    ['admin', 'Admin Gudang (demo)', 'ADMIN_WH'],
    ['operator', 'Operator (demo)', 'OPERATOR'],
    ['driver', 'Driver (demo)', 'KURIR'],
    ['finance', 'Finance (demo)', 'FINANCE']
  ],
  email_: function(k){ return k + Demo.DOMAIN; },
  di_: function(){ return String(typeof WH === 'undefined' ? '' : WH).toUpperCase() === Demo.WH; },
  isUser_: function(u){ return !!u && String(u.email || '').toLowerCase().slice(-Demo.DOMAIN.length) === Demo.DOMAIN; },
  /** pengguna asli yang boleh melihat gudang DEMO (config DEMO_AKSES, pisah koma) */
  boleh_: function(u){
    if (!u) return false; if (Demo.isUser_(u)) return true;
    var v = ''; try { v = str_(Cfg.get('DEMO_AKSES')).toLowerCase(); } catch (e) {}
    return !!v && v.split(/[,;\s]+/).indexOf(String(u.email || '').toLowerCase()) >= 0;
  },
  __pub: false,
  /** baris PO hub milik DEMO? */
  poDemo_: function(p){ return str_(p && p.wh).toUpperCase() === Demo.WH; },
  /** PO demo tampil hanya bila sedang di DEMO, atau dari halaman tracking umum */
  tampilPo_: function(p){ var d = Demo.poDemo_(p); return Demo.di_() ? d : (Demo.__pub ? true : !d); },

  /* ---------- isi data ---------- */
  tgl_: function(n){ return addDays_(todayStr_(), -n); },
  jam_: function(n, hm){ return Demo.tgl_(n) + ' ' + (hm || '10:00') + ':00'; },

  siapkan: function(pin){
    pin = str_(pin);
    assert_(/^\d{4,8}$/.test(pin), 'Isi PIN akun demo 4-8 angka, contoh: demoSiapkan("246810")');
    Demo.pastikanWh_();
    var hasil = Wh.with(Demo.WH, function(){
      Demo.tabel_();
      if (Db.get('SO', Demo.PRE + '0020010')) return {sudah_ada: true};
      Demo.isi_();
      return {sudah_ada: false};
    });
    var akun = Demo.akun_(pin);
    try { Db.flush(); } catch (e) {}
    return {gudang: Demo.WH, data: hasil.sudah_ada ? 'sudah ada (pakai demoReset untuk isi ulang)' : 'terisi', akun: akun};
  },
  reset: function(pin){
    Demo.pastikanWh_();
    var n = Wh.with(Demo.WH, function(){ Demo.tabel_(); return Demo.hapus_(); });
    try { Db.flush(); } catch (e) {}
    var r = Demo.siapkan(pin);
    r.dihapus = n;
    return r;
  },
  pastikanWh_: function(){
    var ada = function(){ try { return Wh.rows_().some(function(w){ return str_(w.code).toUpperCase() === Demo.WH; }); } catch (e) { return false; } };
    if (ada()) return;
    try { Wh.create({code: Demo.WH, name: 'DEMO Presentasi', address: 'Data contoh, bukan gudang asli'}); Db.flush(); } catch (e) {}
    assert_(ada(), 'Gudang DEMO belum ada. Buat dulu lewat Mode Manager+ > Gudang > Tambah gudang dengan kode DEMO, lalu jalankan lagi.');
  },
  tabel_: function(){
    try { PoMon.ensure_(); } catch (e) {}
    try { SiapKirim.ensure_(); } catch (e) {}
    try { God.ensure_(['PO_BAYAR']); } catch (e) {}
  },
  akun_: function(pin){
    var out = [];
    Demo.USERS.forEach(function(x){
      var em = Demo.email_(x[0]), u = Db.where('USER', function(r){ return String(r.email).toLowerCase() === em; })[0];
      if (!u) u = Db.insert('USER', {email: em, name: x[1], role: x[2], active: true, whs: Demo.WH});
      else Db.update('USER', u, {name: x[1], role: x[2], active: true, whs: Demo.WH});
      try { Auth.setPin(em, pin); } catch (e) {}
      out.push({email: em, peran: x[2]});
    });
    return out;
  },
  hapus_: function(){
    var n = 0, hub = (typeof HUB_TABLES !== 'undefined') ? HUB_TABLES : [];
    /* tabel per gudang DEMO: kosongkan semua */
    Object.keys(SCHEMA).forEach(function(t){
      if (hub.indexOf(t) >= 0) return;
      try { Db.all(t).slice().forEach(function(r){ Db.remove(t, r); n++; }); } catch (e) {}
    });
    /* tabel hub: hanya baris DEMO */
    var poDemo = {};
    try { Db.all('PO_LINE').forEach(function(l){ if (str_(l.wh).toUpperCase() === Demo.WH || String(l.po_no).indexOf(Demo.PRE + '001') === 0) poDemo[l.po_no] = 1; }); } catch (e) {}
    ['PO_LINE', 'PO_UPD', 'PO_RCV', 'PO_SHIP', 'PO_SISA', 'PO_NOTIF', 'PO_BAYAR', 'PO_PICKUP'].forEach(function(t){
      try {
        if (hub.indexOf(t) < 0) return;
        Db.all(t).slice().forEach(function(r){
          var w = str_(r.wh || r.wh_minta).toUpperCase();
          if (w === Demo.WH || poDemo[r.po_no] || String(r.po_no || '').indexOf(Demo.PRE + '001') === 0) { Db.remove(t, r); n++; }
        });
      } catch (e) {}
    });
    return n;
  },

  /** cerita demo: satu baris per tahap */
  isi_: function(){
    var P = Demo.PRE, me = Demo.email_('admin'), op = Demo.email_('operator'), drv = Demo.email_('driver'), pur = Demo.email_('purchasing');
    var IT = [
      ['ALS-801N95', 'Masker respirator N95', 'Ea', 600],
      ['SAB-SO200', 'Safety shoes S3 ukuran 42', 'Psg', 40],
      ['MSA-VGARD', 'Helm safety V-Gard putih', 'Ea', 0],
      ['3M-1100', 'Earplug foam (box 200)', 'Box', 30],
      ['ALS-APAR6', 'APAR powder 6 kg', 'Ea', 0],
      ['ALS-HRN01', 'Full body harness double lanyard', 'Set', 14]
    ];
    var snapAt = Demo.jam_(20, '07:00');
    Db.insert('STOCK_SNAP', {uploaded_at: snapAt, uploaded_by: me, data_at: snapAt, sesi: 'PAGI', whse: Demo.WH, n_item: IT.length, n_commit: 0, n_minus: 0, n_konflik: 0, n_selisih: 0, ke_ledger: false, note: 'stok awal demo'});
    var snap = Db.all('STOCK_SNAP').slice(-1)[0];
    IT.forEach(function(i){
      try { if (!Db.get('ITEM', i[0])) Db.insert('ITEM', {code: i[0], name: i[1], uom: i[2], bin: 'D1-A-0' + (IT.indexOf(i) + 1)}); } catch (e) {}
      Db.insert('STOCK_TODAY', {item: i[0], name: i[1], in_stock: i[3], committed: 0, ordered: 0, available: i[3], uom: i[2], snap_id: snap ? snap.snap_id : '', data_at: snapAt});
    });
    try { Db.insert('CARRIER', {name: 'Kurir WH', kind: 'INTERNAL', active: true}); } catch (e) {}

    var C = ['PT Contoh Tambang Nusantara (DEMO)', 'PT Sinar Batubara Kaltim (DEMO)', 'CV Mitra Konstruksi (DEMO)', 'PT Agro Lestari Mahakam (DEMO)', 'PT Energi Borneo (DEMO)', 'PT Pelabuhan Teluk (DEMO)', 'PT Presentasi Owner (DEMO)'];
    var so = function(no, cust, hari, lines, validated, status){
      Db.insert('SO', {so_no: no, so_date: Demo.tgl_(hari), customer: cust, sales: 'Rina (demo)', status: 'OPEN', validated: !!validated, validated_by: validated ? op : '', validated_at: validated ? Demo.jam_(hari - 1 > 0 ? hari - 1 : 0, '09:00') : '', note: '', created_by: Demo.email_('sales'), created_at: Demo.jam_(hari, '08:00'), hold: false, hold_note: '', po: 'PO-CUST-' + no.slice(-3)});
      lines.forEach(function(l){ Db.insert('SO_LINE', {so_no: no, item: l[0], qty: l[1], line_status: validated ? (l[2] || 'READY') : '', line_note: ''}); });
    };
    var led = function(d, item, qin, qout, at){ Db.insert('LEDGER', {led_date: String(at).slice(0, 10), doc_id: d.doc_id, doc_no: d.doc_no, type: d.type, item: item, qty_in: qin, qty_out: qout, ref: d.so_no || '', note: 'demo', by: me, at: at}); };
    var trk = function(id, step, by, at, note){ Db.insert('TRACK', {doc_id: id, step: step, by: by, at: at, note: note || '', photo_url: ''}); };
    var doc = function(o, lines){
      var d = Db.insert('DOC', Object.assign({from_wh: '', to_wh: '', manifest_no: '', note: '', warn: '', so_ref: '', received_by: '', pod_url: '', tujuan: '', resi_no: '', resi_url: ''}, o));
      lines.forEach(function(l){ Db.insert('DOC_LINE', {doc_id: d.doc_id, item: l[0], qty: l[1]}); });
      return d;
    };
    var pol = function(po, pr, item, qty, sono, cust, hari, closed){
      var it = IT.filter(function(x){ return x[0] === item; })[0];
      Db.insert('PO_LINE', {key: 'DEMO|' + po + '|' + item, po_no: po, item: item, nth: 1, sheet: 'DEMO', po_date: Demo.tgl_(hari), pr_no: pr, pr_date: Demo.tgl_(hari + 1), pr_remark: '', so_no: sono, customer: cust, wh: Demo.WH, name: it[1], uom: it[2], qty_pr: qty, qty_po: qty, po_status: closed ? 'C' : 'O', pr_status: 'C', canceled: '', gir_ref: '', exec: '', sap_by: 'purchasing demo', miss: '', first_at: nowStr_(), updated_at: nowStr_(), updated_by: pur});
    };
    var upd = function(po, hari, status, week, ef, et, note){ Db.insert('PO_UPD', {po_no: po, upd_date: Demo.tgl_(hari), status: status, week: week || '', est_from: ef || '', est_to: et || '', resi: '', note: note || '', by: pur, at: Demo.jam_(hari, '11:00')}); };

    /* 1. barang dibeli ke supplier, sedang produksi */
    so(P + '0020001', C[0], 6, [['MSA-VGARD', 20]], false);
    pol(P + '0010001', P + '0000001', 'MSA-VGARD', 20, P + '0020001', C[0], 5);
    upd(P + '0010001', 3, 'PRODUKSI', 46, addDays_(todayStr_(), 6), addDays_(todayStr_(), 12), 'konfirmasi supplier: produksi 2 minggu');

    /* 2. barang dari WH Jakarta, sudah dikirim ke gudang */
    so(P + '0020002', C[1], 9, [['ALS-APAR6', 5]], false);
    pol(P + '0010002', P + '0000002', 'ALS-APAR6', 5, P + '0020002', C[1], 8);
    upd(P + '0010002', 6, 'WHS_JKT', 0, '', '', 'stok ada di Jakarta');
    upd(P + '0010002', 2, 'DIKIRIM', 45, addDays_(todayStr_(), 1), addDays_(todayStr_(), 3), 'dikirim via ekspedisi laut');
    try { Db.insert('PO_SHIP', {po_no: P + '0010002', sumber: 'JKT', eta: addDays_(todayStr_(), 2), carrier: 'Ekspedisi laut (demo)', resi: 'DEMO-RESI-002', koli: 2, by: pur, at: Demo.jam_(2, '11:05')}); } catch (e) {}

    /* 3. SO siap, belum dibuatkan DO */
    so(P + '0020003', C[2], 2, [['SAB-SO200', 10], ['3M-1100', 5]], true);

    /* 4. DO sudah dipacking 4 hari lalu, belum berangkat dan belum ada alasan (kartu merah Siap kirim) */
    so(P + '0020004', C[3], 6, [['ALS-801N95', 100]], true);
    var d4 = doc({doc_id: 'DO-' + P + '0030004', doc_no: P + '0030004', type: 'DO', doc_date: Demo.tgl_(5), so_no: P + '0020004', party: C[3], ship_mode: 'EXTERNAL', carrier: '', status: 'BARU', total_qty: 100, created_by: me, created_at: Demo.jam_(5, '09:30'), koli: 2}, [['ALS-801N95', 100]]);
    led(d4, 'ALS-801N95', 0, 100, d4.created_at);
    trk(d4.doc_id, 'LEDGER', me, d4.created_at, 'stok keluar 100');
    trk(d4.doc_id, 'PICK_MULAI', op, Demo.jam_(4, '13:00')); trk(d4.doc_id, 'PICK_SELESAI', op, Demo.jam_(4, '13:20'));
    trk(d4.doc_id, 'CHECK_ITEM', op, Demo.jam_(4, '13:30'), 'ALS-801N95|100|100'); trk(d4.doc_id, 'CHECK', op, Demo.jam_(4, '13:30'), 'selisih:0 Ok'); trk(d4.doc_id, 'PACK', op, Demo.jam_(4, '13:31'), 'koli:2 Ok');

    /* 5. DO dalam perjalanan bersama driver */
    so(P + '0020005', C[4], 3, [['ALS-HRN01', 2]], true);
    var d5 = doc({doc_id: 'DO-' + P + '0030005', doc_no: P + '0030005', type: 'DO', doc_date: Demo.tgl_(1), so_no: P + '0020005', party: C[4], ship_mode: 'INTERNAL', carrier: 'Kurir WH', status: 'DIKIRIM', total_qty: 2, created_by: me, created_at: Demo.jam_(1, '08:40'), sent_at: Demo.jam_(0, '09:15'), koli: 1}, [['ALS-HRN01', 2]]);
    led(d5, 'ALS-HRN01', 0, 2, d5.created_at);
    [['LEDGER', me, '1', '08:40', 'stok keluar 2'], ['PICK_MULAI', op, '1', '10:00'], ['PICK_SELESAI', op, '1', '10:10'], ['CHECK', op, '1', '10:20', 'selisih:0 Ok'], ['PACK', op, '1', '10:21', 'koli:1 Ok'], ['DIKIRIM', drv, '0', '09:15', 'Berangkat · Driver (demo)']].forEach(function(s){ trk(d5.doc_id, s[0], s[1], Demo.jam_(Number(s[2]), s[3]), s[4]); });
    try { Db.insert('DRIVER_TASK', {task_type: 'DELIVERY', task_date: todayStr_(), driver_email: drv, driver_name: 'Driver (demo)', ref_no: d5.doc_no, doc_id: d5.doc_id, party: C[4], address: 'Jl. Contoh No. 5 (demo)', description: 'Full body harness 2 set', qty: 2, priority: 'NORMAL', status: 'STARTED', notes: '', started_at: Demo.jam_(0, '09:15'), created_by: me, created_at: Demo.jam_(1, '10:30')}); } catch (e) {}

    /* 6. lengkap: PO dibeli -> tiba di gudang (GR) -> DO -> diterima customer, sudah lunas */
    so(P + '0020006', C[5], 14, [['ALS-801N95', 50]], true);
    pol(P + '0010006', P + '0000006', 'ALS-801N95', 50, P + '0020006', C[5], 13, true);
    upd(P + '0010006', 11, 'SIAP', 0, '', '', '');
    upd(P + '0010006', 10, 'DIKIRIM', 44, Demo.tgl_(9), Demo.tgl_(8), '');
    var g6 = doc({doc_id: 'GR-' + P + '0040006', doc_no: P + '0040006', type: 'GR', doc_date: Demo.tgl_(8), so_no: '', party: 'Supplier (demo)', ship_mode: '', carrier: '', status: 'POSTED', total_qty: 50, created_by: me, created_at: Demo.jam_(8, '14:00'), note: P + '0010006', koli: 0}, [['ALS-801N95', 50]]);
    led(g6, 'ALS-801N95', 50, 0, g6.created_at); trk(g6.doc_id, 'LEDGER', me, g6.created_at, 'stok masuk 50');
    Db.insert('PO_RCV', {po_no: P + '0010006', doc_id: g6.doc_id, doc_no: g6.doc_no, item: 'ALS-801N95', qty: 50, wh: Demo.WH, by: me, at: g6.created_at, via: 'GR'});
    var d6 = doc({doc_id: 'DO-' + P + '0030006', doc_no: P + '0030006', type: 'DO', doc_date: Demo.tgl_(7), so_no: P + '0020006', party: C[5], ship_mode: 'INTERNAL', carrier: 'Kurir WH', status: 'DITERIMA', total_qty: 50, created_by: me, created_at: Demo.jam_(7, '08:30'), sent_at: Demo.jam_(6, '09:00'), received_at: Demo.jam_(6, '10:40'), received_by: 'Budi (penerima demo)', koli: 1}, [['ALS-801N95', 50]]);
    led(d6, 'ALS-801N95', 0, 50, d6.created_at);
    [['LEDGER', me, 7, '08:30', 'stok keluar 50'], ['PICK_MULAI', op, 7, '09:30'], ['PICK_SELESAI', op, 7, '09:45'], ['CHECK', op, 7, '10:00', 'selisih:0 Ok'], ['PACK', op, 7, '10:01', 'koli:1 Ok'], ['DIKIRIM', drv, 6, '09:00', 'Berangkat · Driver (demo)'], ['DITERIMA', drv, 6, '10:40', 'Diterima Budi (penerima demo)']].forEach(function(s){ trk(d6.doc_id, s[0], s[1], Demo.jam_(s[2], s[3]), s[4]); });
    try { Db.insert('DRIVER_TASK', {task_type: 'DELIVERY', task_date: Demo.tgl_(6), driver_email: drv, driver_name: 'Driver (demo)', ref_no: d6.doc_no, doc_id: d6.doc_id, party: C[5], address: 'Pelabuhan (demo)', description: 'Masker N95 50', qty: 50, priority: 'NORMAL', status: 'COMPLETED', notes: '', started_at: Demo.jam_(6, '09:00'), completed_at: Demo.jam_(6, '10:40'), received_by: 'Budi (penerima demo)', created_by: me, created_at: Demo.jam_(7, '10:30')}); } catch (e) {}
    try { Db.insert('PO_BAYAR', {po_no: P + '0010006', status: 'LUNAS', jumlah: 0, tgl: Demo.tgl_(4), no_bukti: 'BKK-DEMO-006', metode: 'Transfer', alasan: '', note: 'demo', wh: Demo.WH, by: Demo.email_('finance'), at: Demo.jam_(4, '15:00')}); } catch (e) {}
    try { Db.insert('PO_BAYAR', {po_no: P + '0010001', status: 'DP', jumlah: 5000000, tgl: Demo.tgl_(3), no_bukti: 'BKK-DEMO-001', metode: 'Transfer', alasan: '', note: 'demo', wh: Demo.WH, by: Demo.email_('finance'), at: Demo.jam_(3, '15:00')}); } catch (e) {}

    /* 7. SO kosong untuk diperagakan langsung saat presentasi (validasi -> DO -> pick -> pack -> kirim -> terima) */
    so(P + '0020010', C[6], 0, [['ALS-801N95', 30], ['3M-1100', 10], ['ALS-HRN01', 1]], false);
  }
};

/** ===== Pendaftaran mandiri: pagar data DEMO ===== */
(function(){
  try { if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG && !EXTRA_CONFIG.some(function(x){ return x[0] === 'DEMO_AKSES'; }))
    EXTRA_CONFIG.push(['DEMO_AKSES', '', 'Email pengguna asli yang boleh membuka gudang DEMO (pisah koma). Akun *@demo.wms selalu boleh']); } catch (e) {}

  /* nomor SO 990... dipetakan ke gudang DEMO (dipakai Lacak PO untuk mencari DO) */
  try { if (PoMon.SO_WH && !PoMon.SO_WH['990']) PoMon.SO_WH['990'] = Demo.WH; } catch (e) {}

  /* WA mati total selama berada di gudang DEMO */
  try {
    if (typeof Notify !== 'undefined' && Notify && !Notify.__demo) {
      var q0 = Notify.queue_, on0 = Notify.on_;
      if (q0) Notify.queue_ = function(it){ if (Demo.di_()) return 0; return q0.apply(Notify, arguments); };
      if (on0) Notify.on_ = function(){ if (Demo.di_()) return false; return on0.apply(Notify, arguments); };
      Notify.__demo = 1;
    }
  } catch (e) {}

  /* email ke gudang asal (Monitoring PO) tidak dikirim dari DEMO */
  try {
    var ek = API && API['po.emailKirim'];
    if (ek && !ek.fn.__demo) { var e0 = ek.fn; ek.fn = function(a){ if (Demo.di_()) return {ok: true, demo: true, terkirim: 0, pesan: 'Mode demo: email tidak dikirim'}; return e0(a); }; ek.fn.__demo = 1; }
  } catch (e) {}

  /* PO demo terpisah dari PO asli */
  try {
    if (PoMon && PoMon.build_ && !PoMon.build_.__demo) { var b0 = PoMon.build_; PoMon.build_ = function(){ return b0.apply(PoMon, arguments).filter(Demo.tampilPo_); }; PoMon.build_.__demo = 1; }
    if (PoMon && PoMon.whs_ && !PoMon.whs_.__demo) {
      var w0 = PoMon.whs_;
      PoMon.whs_ = function(){ var r = w0.apply(PoMon, arguments); return Demo.di_() ? r.filter(function(w){ return w.code === Demo.WH; }) : r.filter(function(w){ return w.code !== Demo.WH; }); };
      PoMon.whs_.__demo = 1;
    }
  } catch (e) {}
  try {
    if (typeof PoLacak !== 'undefined' && PoLacak.cari_ && !PoLacak.cari_.__demo) {
      var c0 = PoLacak.cari_;
      PoLacak.cari_ = function(q){ var r = c0.apply(PoLacak, arguments); var f = function(x){ return Demo.tampilPo_(x); }; return {po: (r.po || []).filter(f), pr: (r.pr || []).filter(f)}; };
      PoLacak.cari_.__demo = 1;
    }
  } catch (e) {}
  /* halaman tracking umum: PO demo boleh tampil (supaya alur publik bisa diperagakan) */
  try {
    if (typeof Pub !== 'undefined' && Pub.search && !Pub.search.__demo) {
      var p0 = Pub.search;
      Pub.search = function(){ Demo.__pub = true; try { return p0.apply(Pub, arguments); } finally { Demo.__pub = false; } };
      Pub.search.__demo = 1; Pub.search.__po = p0.__po;
    }
  } catch (e) {}

  /* akun demo hanya gudang DEMO; pengguna asli tidak melihat DEMO kecuali di DEMO_AKSES */
  try {
    if (typeof Wh !== 'undefined' && Wh.allowed && !Wh.allowed.__demo) {
      var a0 = Wh.allowed;
      Wh.allowed = function(u){
        var r = a0.apply(Wh, arguments) || [];
        if (Demo.isUser_(u)) { var d = r.filter(function(w){ return str_(w.code).toUpperCase() === Demo.WH; }); if (!d.length) { try { d = Wh.rows_().filter(function(w){ return str_(w.code).toUpperCase() === Demo.WH; }); } catch (e) {} } return d; }
        return Demo.boleh_(u) ? r : r.filter(function(w){ return str_(w.code).toUpperCase() !== Demo.WH; });
      };
      Wh.allowed.__demo = 1;
    }
  } catch (e) {}
  try {
    if (typeof Wh !== 'undefined' && Wh.enter_ && !Wh.enter_.__demo) {
      var n0 = Wh.enter_;
      Wh.enter_ = function(u){
        var r = n0.apply(Wh, arguments);
        if (Demo.isUser_(u) && !Demo.di_()) throw new Error('Akun demo hanya bisa membuka gudang DEMO. Minta Manager menjalankan demoSiapkan.');
        if (!Demo.isUser_(u) && Demo.di_() && !Demo.boleh_(u)) throw new Error('Gudang DEMO hanya untuk presentasi. Pilih gudang lain.');
        return r;
      };
      Wh.enter_.__demo = 1;
    }
  } catch (e) {}
  try {
    var wm = API && API['wh.mine'];
    if (wm && !wm.fn.__demo) {
      var m0 = wm.fn;
      wm.fn = function(a){
        var r = m0(a);
        try { var u = CTX && CTX.user; if (r && r.list && !Demo.boleh_(u)) r.list = r.list.filter(function(w){ return str_(w.code).toUpperCase() !== Demo.WH; }); if (r && r.list && Demo.isUser_(u)) r.list = r.list.filter(function(w){ return str_(w.code).toUpperCase() === Demo.WH; }); } catch (e) {}
        return r;
      };
      wm.fn.__demo = 1;
    }
  } catch (e) {}
  try {
    var ws = API && API['wh.switch'];
    if (ws && !ws.fn.__demo) {
      var s0 = ws.fn;
      ws.fn = function(a){
        var to = str_(a && (a.code || a.wh)).toUpperCase(), u = CTX && CTX.user;
        if (to === Demo.WH) assert_(Demo.boleh_(u), 'Gudang DEMO hanya untuk presentasi');
        if (Demo.isUser_(u)) assert_(to === Demo.WH, 'Akun demo hanya untuk gudang DEMO');
        return s0(a);
      };
      ws.fn.__demo = 1;
    }
  } catch (e) {}
})();

/** jalankan dari editor: demoSiapkan("246810") - buat gudang DEMO (bila belum), isi data cerita, buat 7 akun demo */
function demoSiapkan(pin){ try { resetState_(); } catch (e) {} return Demo.siapkan(pin); }
/** jalankan dari editor sebelum tiap presentasi: data DEMO dihapus lalu diisi ulang dengan tanggal hari ini */
function demoReset(pin){ try { resetState_(); } catch (e) {} return Demo.reset(pin); }
