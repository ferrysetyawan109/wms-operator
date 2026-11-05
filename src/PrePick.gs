/** PrePick.gs - barang diambil duluan dan ditumpuk di rak outbound sambil menunggu DO (pre-pick / staging).
 *  Ledger TIDAK diubah: barang memang belum keluar gudang. Yang dicatat hanya "barang ini sudah dialokasikan
 *  ke SO mana, ditaruh di mana, oleh siapa, sejak kapan" - supaya opname tetap ketemu dan tidak ada barang
 *  nganggur tanpa pemilik di rak kirim.
 *  Berdiri sendiri: Config.gs / Core.gs / Api.gs tidak diubah. Letakkan DI BAWAH Core.gs dan Api.gs.
 *
 *  Aturan yang dipaksakan sistem:
 *   1. hanya SO yang sudah TERVALIDASI, dan hanya baris READY / PARTIAL;
 *   2. qty pre-pick tidak boleh lebih dari sisa SO, dan untuk baris PARTIAL tidak lebih dari qty yang
 *      dinyatakan siap saat validasi (ValPartial);
 *   3. satu SO satu lokasi staging, diberi label STAGING-<no SO>;
 *   4. lewat batas hari (config PREPICK_HARI, bawaan 3 hari kerja) ditandai merah dan masuk daftar tagihan.
 *  Saat DO untuk SO itu dibuat, baris staging-nya otomatis ditutup (status KIRIM).
 */
var PrePick = {
  TAB: 'PREPICK',
  FOTO: 'PREPICK_FOTO',
  MAKS_FOTO: 45000,
  ensure_: function(){ try { God.ensure_([PrePick.TAB, PrePick.FOTO]); } catch (e) {} },
  hari_: function(){ var n = num_(Cfg.get('PREPICK_HARI')); return n > 0 ? n : 3; },
  /** gudang mana yang memakai cara ini. Bawaan hanya WB11; '*' = semua gudang. */
  whList_: function(){
    var v = str_(Cfg.get('PREPICK_WH')); if (v === '') v = 'WB11';
    return v.toUpperCase().split(/[,;\s]+/).filter(function(x){ return x; });
  },
  aktif_wh_: function(){ var l = PrePick.whList_(); return l.indexOf('*') >= 0 || l.indexOf(String(WH).toUpperCase()) >= 0; },
  gate_: function(){ assert_(PrePick.aktif_wh_(), 'Rak outbound (pre-pick) tidak dipakai di gudang ' + WH + '. Gudang yang memakainya: ' + PrePick.whList_().join(', ') + ' (config PREPICK_WH).'); },
  bin_: function(soNo){ return 'STAGING-' + str_(soNo); },

  aktif_: function(soNo){
    PrePick.ensure_();
    return Db.where(PrePick.TAB, function(r){ return str_(r.status) === 'STAGED' && (!soNo || r.so_no === soNo); });
  },
  /** so_no -> {item: qty} yang masih nongkrong di rak outbound */
  peta_: function(){
    var m = {};
    PrePick.aktif_().forEach(function(r){ var s = m[r.so_no] = m[r.so_no] || {}; s[r.item] = round_((s[r.item] || 0) + num_(r.qty)); });
    return m;
  },
  nama_: function(){
    var m = {}; Db.all('ITEM').forEach(function(i){ m[i.code] = i.name; }); return m;
  },
  tutup_: function(rows, status, cat){
    var me = who_(), now = nowStr_();
    rows.forEach(function(r){ Db.update(PrePick.TAB, r, {status: status, out_by: me, out_at: now, note: str_(cat || r.note).slice(0, 160)}); });
    return rows.length;
  },

  /* ---------- foto bukti per item ---------- */
  cekFoto_: function(d, item){
    var v = str_(d);
    assert_(v, item + ': foto wajib diambil saat barang diangkat ke rak outbound');
    assert_(/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+\/=]+$/i.test(v), item + ': format foto tidak dikenal, pakai kamera atau foto JPG');
    assert_(v.length <= PrePick.MAKS_FOTO, item + ': foto terlalu besar (' + Math.round(v.length / 1024) + ' KB)');
    return v;
  },
  fotoDel_: function(ids){
    PrePick.ensure_(); var set = {}; (ids || []).forEach(function(x){ set[x] = 1; });
    var n = 0;
    Db.where(PrePick.FOTO, function(f){ return set[f.pp_id]; }).forEach(function(f){ Db.remove(PrePick.FOTO, f); n++; });
    return n;
  },
  /** foto adalah bukti sementara: dihapus saat barang dikembalikan, dan otomatis hilang
   *  setelah lewat batas hari (config PREPICK_HARI). Arsip tetap foto Checking & Packing. */
  bersih_: function(){
    try {
      PrePick.ensure_();
      var batas = PrePick.hari_(), today = todayStr_(), n = 0;
      Db.all(PrePick.FOTO).forEach(function(f){
        var tgl = String(f.at).slice(0, 10);
        if (tgl && daysBetween_(tgl, today) > batas) { Db.remove(PrePick.FOTO, f); n++; }
      });
      return n;
    } catch (e) { return 0; }
  },
  /** semua foto satu SO: pp_id -> data */
  fotoMap_: function(soNo){
    PrePick.ensure_(); var m = {};
    Db.where(PrePick.FOTO, function(f){ return !soNo || f.so_no === soNo; }).forEach(function(f){ m[f.pp_id] = {data: str_(f.data), by: str_(f.by), at: str_(f.at), item: str_(f.item)}; });
    return m;
  },

  /** cocokkan isi rak dengan SO, lengkap dengan foto saat barang diangkat.
   *  Dipakai di Checking & Packing sebelum DO dipacking. */
  cek: function(a){
    need_('track'); PrePick.gate_(); PrePick.ensure_(); a = a || {};
    var soNo = str_(a.so_no); assert_(soNo, 'Nomor SO wajib diisi');
    var nm = PrePick.nama_(), fm = PrePick.fotoMap_(soNo), rows = PrePick.aktif_(soNo);
    var calc = null; try { calc = (So.calc() || {})[soNo]; } catch (e) { calc = null; }
    var soQty = {}, soSisa = {};
    if (calc) calc.lines.forEach(function(l){ soQty[l.item] = round_((soQty[l.item] || 0) + num_(l.qty)); soSisa[l.item] = round_((soSisa[l.item] || 0) + num_(l.sisa)); });
    var per = {};
    rows.forEach(function(r){
      var x = per[r.item] = per[r.item] || {item: r.item, name: nm[r.item] || '', qty_rak: 0, foto: []};
      x.qty_rak = round_(x.qty_rak + num_(r.qty));
      var f = fm[r.pp_id];
      if (f && f.data) x.foto.push({pp_id: r.pp_id, data: f.data, by: f.by, at: f.at});
    });
    var lines = Object.keys(per).map(function(k){
      var x = per[k];
      x.qty_so = soQty[k] === undefined ? 0 : soQty[k];
      x.sisa_so = soSisa[k] === undefined ? 0 : soSisa[k];
      x.cocok = x.sisa_so > 0 && Math.abs(x.qty_rak - x.sisa_so) < 1e-9;
      x.n_foto = x.foto.length;
      return x;
    }).sort(function(p, q){ return p.item < q.item ? -1 : 1; });
    var kurang = calc ? calc.lines.filter(function(l){ return !l.closed && !per[l.item]; }).map(function(l){ return {item: l.item, name: nm[l.item] || l.name || '', sisa: num_(l.sisa)}; }) : [];
    return {so_no: soNo, customer: calc && calc.so ? str_(calc.so.customer) : '', lines: lines, belum: kurang, hari: PrePick.hari_()};
  },

  /** daftar tumpukan di rak outbound, satu baris per SO */
  list: function(a){
    need_('track'); PrePick.gate_(); PrePick.ensure_(); a = a || {};
    var nm = PrePick.nama_(), hari = PrePick.hari_(), today = todayStr_(), calc = null;
    try { calc = So.calc(); } catch (e) { calc = {}; }
    var grup = {};
    PrePick.aktif_().forEach(function(r){
      var g = grup[r.so_no] = grup[r.so_no] || {so_no: r.so_no, at: r.at, by: r.by, bin: r.bin || PrePick.bin_(r.so_no), qty: 0, items: []};
      if (String(r.at) < String(g.at)) { g.at = r.at; g.by = r.by; }
      g.qty = round_(g.qty + num_(r.qty));
      g.items.push({pp_id: r.pp_id, item: r.item, name: nm[r.item] || '', qty: num_(r.qty), at: r.at, by: r.by});
    });
    var rows = Object.keys(grup).map(function(k){
      var g = grup[k], c = calc[k], tgl = String(g.at).slice(0, 10);
      g.umur = tgl ? Math.max(daysBetween_(tgl, today), 0) : 0;
      g.lewat = g.umur > hari;
      g.n_item = g.items.length;
      g.customer = c && c.so ? str_(c.so.customer) : '';
      g.sales = c && c.so ? str_(c.so.sales) : '';
      g.so_status = c ? str_(c.status) : '';
      g.sisa_so = c ? num_(c.sisa_qty) : 0;
      g.hilang = !c;   /* SO sudah tidak ada / tertutup tapi barang masih di rak */
      g.items.sort(function(x, y){ return x.item < y.item ? -1 : 1; });
      return g;
    }).sort(function(x, y){ return (y.lewat ? 1 : 0) - (x.lewat ? 1 : 0) || y.umur - x.umur; });
    return {rows: rows, hari: hari, today: today,
      wh: WH, wh_list: PrePick.whList_(),
      ringkas: {so: rows.length, item: rows.reduce(function(s, r){ return s + r.n_item; }, 0), qty: round_(rows.reduce(function(s, r){ return s + r.qty; }, 0)), lewat: rows.filter(function(r){ return r.lewat; }).length},
      can_pick: can_('pick')};
  },

  /** baris SO yang boleh dipre-pick, lengkap dengan batas qty-nya */
  so: function(a){
    need_('track'); PrePick.gate_(); PrePick.ensure_(); a = a || {};
    var soNo = str_(a.so_no); assert_(soNo, 'Nomor SO wajib diisi');
    var c = (So.calc() || {})[soNo]; assert_(c, 'SO ' + soNo + ' tidak ada di gudang ini');
    assert_(c.so && bool_(c.so.validated), 'SO ' + soNo + ' belum divalidasi. Validasi dulu sebelum barang diambil ke rak outbound.');
    var nm = PrePick.nama_(), sudah = PrePick.peta_()[soNo] || {};
    var lines = c.lines.filter(function(l){ return !l.closed && (l.lstat === 'READY' || l.lstat === 'PARTIAL'); }).map(function(l){
      var cap = null; try { cap = ValPartial.cap_(l.line_id); } catch (e) { cap = null; }
      var batas = num_(l.sisa);
      if (l.lstat === 'PARTIAL' && cap !== null) batas = Math.min(batas, cap);
      batas = Math.min(batas, num_(l.tersedia) + num_(sudah[l.item] || 0));   /* yang sudah di rak tetap miliknya */
      var sdh = num_(sudah[l.item] || 0);
      return {line_id: l.line_id, item: l.item, name: nm[l.item] || l.name || '', uom: l.uom || '', qty: num_(l.qty), sisa: num_(l.sisa),
        lstat: l.lstat, tersedia: num_(l.tersedia), siap: cap, sudah: sdh, batas: round_(Math.max(batas - sdh, 0)), note: str_(l.note)};
    });
    var ditolak = c.lines.filter(function(l){ return !l.closed && l.lstat !== 'READY' && l.lstat !== 'PARTIAL'; })
      .map(function(l){ return {item: l.item, lstat: l.lstat || 'BELUM', sisa: num_(l.sisa)}; });
    return {so_no: soNo, customer: str_(c.so.customer), sales: str_(c.so.sales), status: str_(c.status), kondisi: str_(c.kondisi || ''),
      bin: PrePick.bin_(soNo), lines: lines, ditolak: ditolak, hari: PrePick.hari_()};
  },

  /** catat barang yang sudah diambil ke rak outbound. a: {so_no, lines: [{item, qty}], bin, note} */
  save: function(a){
    need_('pick'); PrePick.gate_(); PrePick.ensure_(); a = a || {};
    var d = PrePick.so({so_no: a.so_no}), soNo = d.so_no, me = who_(), now = nowStr_();
    var batas = {}; d.lines.forEach(function(l){ batas[l.item] = l; });
    PrePick.bersih_();
    var want = (Array.isArray(a.lines) ? a.lines : []).map(function(x){ return {item: str_(x.item).toUpperCase(), qty: round_(num_(x.qty)), foto: str_(x.foto)}; })
      .filter(function(x){ return x.item && x.qty > 0; });
    assert_(want.length, 'Isi dulu berapa yang diambil ke rak outbound');
    want.forEach(function(x){
      var l = batas[x.item];
      assert_(l, x.item + ' tidak ada di SO ' + soNo + ', atau barisnya belum divalidasi READY / PARTIAL');
      assert_(x.qty <= l.batas + 1e-9, x.item + ': maksimal ' + l.batas + ' (sisa SO ' + l.sisa + (l.siap !== null && l.lstat === 'PARTIAL' ? ', hasil validasi PARTIAL ' + l.siap : '') + ', stok tersedia ' + l.tersedia + ', sudah di rak ' + l.sudah + ')');
      x.foto = PrePick.cekFoto_(x.foto, x.item);
    });
    var bin = str_(a.bin) || PrePick.bin_(soNo), out = [];
    want.forEach(function(x){
      var row = Db.insert(PrePick.TAB, {so_no: soNo, line_id: batas[x.item].line_id, item: x.item, qty: x.qty, bin: bin,
        status: 'STAGED', by: me, at: now, note: str_(a.note).slice(0, 160), out_by: '', out_at: ''});
      Db.insert(PrePick.FOTO, {pp_id: row.pp_id, so_no: soNo, item: x.item, data: x.foto, by: me, at: now});
      out.push(row);
    });
    return {so_no: soNo, bin: bin, n: out.length, qty: round_(want.reduce(function(s, x){ return s + x.qty; }, 0)),
      label: 'STAGING ' + soNo + ' · ' + (d.customer || '-') + ' · ' + nowStr_().slice(0, 10) + ' · ' + me};
  },

  /** barang dikembalikan ke rak asal. a: {so_no, pp_id (opsional, kosong = semua), alasan, tutup_sisa}
   *  Fotonya ikut dihapus: bukti pre-pick tidak disimpan untuk barang yang batal.
   *  tutup_sisa = true menutup sisa baris SO itu juga (butuh izin 'doin': Manager / Koordinator). */
  kembali: function(a){
    need_('pick'); PrePick.ensure_(); a = a || {};
    var soNo = str_(a.so_no), id = str_(a.pp_id);
    assert_(soNo || id, 'Pilih dulu yang mau dikembalikan');
    var rows = PrePick.aktif_(soNo || null).filter(function(r){ return !id || r.pp_id === id; });
    assert_(rows.length, 'Tidak ada barang staging yang cocok');
    var alasan = str_(a.alasan); assert_(alasan, 'Isi alasan dikembalikan (SO batal, qty berubah, lewat batas hari, dll.)');
    if (bool_(a.tutup_sisa)) { need_('doin'); assert_(soNo, 'Tutup sisa hanya bisa untuk satu SO'); }
    PrePick.bersih_();
    var items = {}; rows.forEach(function(r){ items[r.item] = 1; });
    var n = PrePick.tutup_(rows, 'KEMBALI', 'Dikembalikan: ' + alasan);
    var nf = PrePick.fotoDel_(rows.map(function(r){ return r.pp_id; }));
    var tutup = 0;
    if (bool_(a.tutup_sisa)) {
      var it = Object.keys(items);
      try { API['so.tutupsisa'].fn({so_no: soNo, items: it, reason: 'Barang dikembalikan dari rak outbound: ' + alasan}); tutup = it.length; }
      catch (e) { throw new Error('Barang sudah dicatat kembali, tapi sisa SO gagal ditutup: ' + (e && e.message ? e.message : e)); }
    }
    return {so_no: soNo, n: n, n_foto: nf, n_tutup: tutup};
  },

  /** dipanggil otomatis saat DO untuk SO itu dibuat: tumpukan staging-nya ditutup */
  afterDo_: function(soNo, docNo){
    try {
      var rows = PrePick.aktif_(str_(soNo));
      if (rows.length) PrePick.tutup_(rows, 'KIRIM', 'Masuk DO ' + str_(docNo));
      return rows.length;
    } catch (e) { return 0; }
  }
};

/** ===== Pendaftaran mandiri ===== */
(function(){
  var T = {
    PREPICK: ['PP', 6, 'pp_id', 'pp_id:id, so_no:text*, line_id:text, item:text*, qty:num, bin:text, status:text*, by:text, at:datetime, out_by:text, out_at:datetime, note:text'],
    PREPICK_FOTO: ['PF', 6, 'pf_id', 'pf_id:id, pp_id:text*, so_no:text*, item:text*, data:text, by:text, at:datetime']
  };
  function col_(sp){
    var s = sp.trim(), req = false;
    if (s.charAt(s.length - 1) === '*') { req = true; s = s.slice(0, -1); }
    var i = s.indexOf(':'), c = {name: s.slice(0, i), req: req}, t = s.slice(i + 1), m = t.match(/^enum\((.*)\)$/);
    if (m) { c.type = 'enum'; c.values = m[1].split('|'); } else c.type = t;
    return c;
  }
  Object.keys(T).forEach(function(NAME){
    var d = T[NAME], PK = d[2], SPEC = d[3];
    try {
      if (!ID_FORMAT[NAME]) ID_FORMAT[NAME] = [d[0], d[1]];
      if (!TABLE_DEFS.some(function(x){ return x[0] === NAME; })) TABLE_DEFS.push([NAME, PK, SPEC]);
      if (!SCHEMA[NAME]) {
        var cols = SPEC.split(',').map(col_);
        SCHEMA[NAME] = {name: NAME, pk: PK, cols: cols, colNames: cols.map(function(c){ return c.name; }), colMap: cols.reduce(function(a, c){ a[c.name] = c; return a; }, {})};
      }
      try { Peng.lazy_ = Peng.lazy_ || []; if (Peng.lazy_.indexOf(NAME) < 0) Peng.lazy_.push(NAME); } catch (e) {}
    } catch (e) {}
  });

  /* config batas hari */
  try {
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG && !EXTRA_CONFIG.some(function(x){ return x[0] === 'PREPICK_HARI'; }))
      EXTRA_CONFIG.push(['PREPICK_HARI', '3', 'Batas hari barang boleh menumpuk di rak outbound sebelum DO dibuat']);
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG && !EXTRA_CONFIG.some(function(x){ return x[0] === 'PREPICK_WH'; }))
      EXTRA_CONFIG.push(['PREPICK_WH', 'WB11', 'Gudang yang memakai rak outbound / pre-pick, pisah koma. Isi * untuk semua gudang']);
  } catch (e) {}

  /* DO dibuat -> tumpukan staging SO itu otomatis ditutup */
  try {
    var ds = API && API['doc.save'];
    if (ds && !ds.fn.__pp) {
      var f0 = ds.fn;
      ds.fn = function(a){
        var res = f0(a);
        try { if (a && str_(a.type) === 'DO' && str_(a.so_no)) PrePick.afterDo_(a.so_no, (res && (res.doc_no || res.no)) || str_(a.doc_no)); } catch (e) {}
        return res;
      };
      ds.fn.__pp = 1;
    }
  } catch (e) {}

  /* gudang yang tidak memakai: menunya disembunyikan lewat menu_off */
  try {
    var wm = API && API['wh.mine'];
    if (wm && !wm.fn.__pp) {
      var w0 = wm.fn;
      wm.fn = function(a){
        var r = w0(a);
        try { if (r && !PrePick.aktif_wh_()) { r.menu_off = (r.menu_off || []).slice(); if (r.menu_off.indexOf('prepick') < 0) r.menu_off.push('prepick'); } } catch (e) {}
        return r;
      };
      wm.fn.__pp = 1;
    }
  } catch (e) {}

  try {
    if (API) {
      if (!API['prepick.list']) API['prepick.list'] = {p: 'track', fn: function(a){ return PrePick.list(a); }};
      if (!API['prepick.so']) API['prepick.so'] = {p: 'track', fn: function(a){ return PrePick.so(a); }};
      if (!API['prepick.save']) API['prepick.save'] = {w: 1, p: 'pick', fn: function(a){ return PrePick.save(a); }};
      if (!API['prepick.kembali']) API['prepick.kembali'] = {w: 1, p: 'pick', fn: function(a){ return PrePick.kembali(a); }};
      if (!API['prepick.cek']) API['prepick.cek'] = {p: 'track', fn: function(a){ return PrePick.cek(a); }};
    }
  } catch (e) {}
})();

/** dijalankan harian (pasang trigger sendiri bila mau): foto pre-pick yang sudah lewat batas hari dibuang */
function prepickBersih(){ var n = PrePick.bersih_(); try { Db.flush(); } catch (e) {} return n; }
