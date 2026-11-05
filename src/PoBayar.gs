/** PoBayar.gs - status pembayaran PO vendor, diisi Finance, dibaca purchasing dan gudang.
 *  Finance membuka menu "Pembayaran PO" (perm 'pobayar'), memilih PO, lalu mencatat statusnya. Setiap simpan
 *  menjadi satu baris riwayat di tabel PO_BAYAR (hub, satu untuk semua gudang); status terkini = baris terbaru.
 *  Hasilnya tampil sebagai pill "Bayar: ..." di Monitoring PO, rincian PO, dan Lacak PO.
 *  Purchasing dikabari lewat WhatsApp saat status berubah. Tidak ada hubungan dengan stok / ledger.
 *  Letakkan DI BAWAH PoMon.gs dan PoLacak.gs.
 */
var PoBayar = {
  TAB: 'PO_BAYAR',
  ST: {BELUM: 'Belum dibayar', PROSES: 'Proses pembayaran', TAHAN: 'Ditahan', DP: 'DP / bayar sebagian', LUNAS: 'Lunas'},
  URUT: ['BELUM', 'PROSES', 'TAHAN', 'DP', 'LUNAS'],
  PILL: {BELUM: 'k', PROSES: 'b', TAHAN: 'r', DP: 'y', LUNAS: 'g'},
  ALASAN_TAHAN: ['Menunggu invoice / faktur', 'Menunggu GIR / bukti terima', 'Qty atau harga tidak sesuai', 'Menunggu approval', 'Lain-lain'],
  METODE: ['Transfer', 'Giro', 'Kartu kredit / e-commerce', 'Tunai', 'Lain-lain'],

  ensure_: function(){ try { God.ensure_([PoBayar.TAB]); } catch (e) {} },
  /** >0 bila baris a lebih baru dari b (jam simpan, lalu nomor urut bila tersimpan di detik yang sama) */
  baru_: function(a, b){ var x = String(a.at), y = String(b.at); if (x !== y) return x > y ? 1 : -1; return String(a.bayar_id) > String(b.bayar_id) ? 1 : String(a.bayar_id) < String(b.bayar_id) ? -1 : 0; },
  /** po_no -> status terkini (dibaca sekali per panggilan) */
  map_: function(){
    PoBayar.ensure_(); var m = {};
    Db.all(PoBayar.TAB).forEach(function(r){
      var k = str_(r.po_no), cur = m[k];
      if (!cur || PoBayar.baru_(r, cur) > 0) m[k] = r;
    });
    return m;
  },
  pub_: function(r){
    if (!r) return null;
    var st = str_(r.status);
    return {status: st, label: PoBayar.ST[st] || st, pill: PoBayar.PILL[st] || 'k', jumlah: num_(r.jumlah), tgl: normDate_(r.tgl), jatuh_tempo: normDate_(r.jatuh_tempo),
      no_bukti: str_(r.no_bukti), metode: str_(r.metode), alasan: str_(r.alasan), note: str_(r.note), by: str_(r.by), at: str_(r.at),
      lewat_tempo: st !== 'LUNAS' && !!normDate_(r.jatuh_tempo) && todayStr_() > normDate_(r.jatuh_tempo)};
  },
  riwayat_: function(poNo){
    PoBayar.ensure_();
    return Db.where(PoBayar.TAB, function(r){ return str_(r.po_no) === str_(poNo); })
      .sort(function(x, y){ return PoBayar.baru_(y, x); }).map(PoBayar.pub_);
  },

  /** daftar PO untuk Finance. a: {mode: 'perlu'|'belum'|'tahan'|'dp'|'lunas'|'semua', wh, q} */
  list: function(a){
    need_('pobayar'); PoMon.ensure_(); a = a || {};
    var mode = str_(a.mode) || 'perlu', wh = str_(a.wh).toUpperCase(), q = str_(a.q).toLowerCase(), bm = PoBayar.map_();
    var K = {semua: 0, kosong: 0, belum: 0, proses: 0, tahan: 0, dp: 0, lunas: 0, lewat: 0}, perWh = {};
    var rows = [];
    PoMon.build_().forEach(function(p){
      if (p.canceled) return;
      var b = PoBayar.pub_(bm[p.po_no]), st = b ? b.status : '';
      K.semua++; if (!b) K.kosong++; else K[st.toLowerCase()] = (K[st.toLowerCase()] || 0) + 1; if (b && b.lewat_tempo) K.lewat++;
      perWh[p.wh || '-'] = (perWh[p.wh || '-'] || 0) + 1;
      if (wh && p.wh !== wh) return;
      if (mode === 'perlu' && st === 'LUNAS') return;
      if (mode === 'belum' && st && st !== 'BELUM') return;
      if (mode === 'tahan' && st !== 'TAHAN') return;
      if (mode === 'dp' && st !== 'DP' && st !== 'PROSES') return;
      if (mode === 'lunas' && st !== 'LUNAS') return;
      if (q && [p.po_no, p.pr_no, p.so_no, p.customer, b && b.no_bukti, p.items.map(function(i){ return i.item + ' ' + i.name; }).join(' ')].join(' ').toLowerCase().indexOf(q) < 0) return;
      rows.push({po_no: p.po_no, po_date: p.po_date, wh: p.wh, so_no: p.so_no, customer: p.customer, umur: p.umur, n_item: p.n_item, qty: p.qty, rcv: p.rcv,
        full: p.full, sap_closed: p.sap_closed, open: p.open, terima: p.full ? 'Diterima penuh' : p.rcv > 0 ? 'Diterima ' + p.rcv + ' dari ' + p.qty : 'Belum diterima',
        sumber_label: p.sumber_label, item1: p.items[0] ? p.items[0].item + ' ' + (p.items[0].name || '') : '', bayar: b});
    });
    /* yang perlu perhatian dulu: lewat jatuh tempo, ditahan, barang sudah diterima tapi belum ada status */
    rows.sort(function(x, y){
      var sx = (x.bayar && x.bayar.lewat_tempo ? 4 : 0) + (x.bayar && x.bayar.status === 'TAHAN' ? 2 : 0) + (!x.bayar && x.full ? 1 : 0);
      var sy = (y.bayar && y.bayar.lewat_tempo ? 4 : 0) + (y.bayar && y.bayar.status === 'TAHAN' ? 2 : 0) + (!y.bayar && y.full ? 1 : 0);
      return sy - sx || (String(y.po_date) < String(x.po_date) ? -1 : 1);
    });
    return {rows: rows.slice(0, 400), total: rows.length, ringkas: K, per_wh: perWh, st: PoBayar.ST, urut: PoBayar.URUT,
      alasan_tahan: PoBayar.ALASAN_TAHAN, metode: PoBayar.METODE, impor: PoMon.imporInfo_()};
  },

  /** Finance mencatat status. a: {po_no, status, tgl, jumlah, no_bukti, metode, jatuh_tempo, alasan, note} */
  set: function(a){
    need_('pobayar'); PoBayar.ensure_(); a = a || {};
    var po = PoMon.noPo_(a.po_no); assert_(po, 'No PO kosong');
    var l0 = Db.where('PO_LINE', function(l){ return l.po_no === po; })[0]; assert_(l0, 'PO ' + po + ' tidak ditemukan di Monitoring PO');
    var st = str_(a.status).toUpperCase(); assert_(PoBayar.ST[st], 'Pilih status pembayaran');
    var tgl = normDate_(a.tgl), jt = normDate_(a.jatuh_tempo), jml = round_(num_(a.jumlah), 2), bukti = str_(a.no_bukti).slice(0, 60), al = str_(a.alasan).slice(0, 120);
    if (tgl) assert_(tgl <= addDays_(todayStr_(), 1), 'Tanggal bayar tidak boleh di masa depan');
    if (st === 'LUNAS' || st === 'DP') { assert_(tgl, 'Isi tanggal bayar'); assert_(bukti, 'Isi No bukti / voucher pembayaran'); }
    if (st === 'DP') assert_(jml > 0, 'DP: isi jumlah yang sudah dibayar');
    if (st === 'TAHAN') assert_(al, 'Ditahan: pilih alasannya supaya purchasing tahu apa yang harus dilengkapi');
    assert_(jml >= 0, 'Jumlah tidak boleh minus');
    var lama = PoBayar.pub_(PoBayar.map_()[po]);
    var r = Db.insert(PoBayar.TAB, {po_no: po, status: st, jumlah: jml, tgl: tgl, no_bukti: bukti, metode: str_(a.metode).slice(0, 40), jatuh_tempo: jt,
      alasan: al, note: str_(a.note).slice(0, 300), wh: str_(l0.wh), by: who_(), at: nowStr_()});
    if (!lama || lama.status !== st) {
      try {
        if (typeof PoNotif !== 'undefined' && PoNotif.on_()) {
          var msg = 'Status pembayaran PO ' + po + (l0.wh ? ' (' + l0.wh + ')' : '') + ': ' + PoBayar.ST[st].toUpperCase() +
            (tgl ? '\nTanggal: ' + PoNotif.tgl_(tgl) : '') + (jml ? '\nJumlah: ' + PoNotif.n_(jml) : '') + (bukti ? '\nNo bukti: ' + bukti : '') +
            (jt && st !== 'LUNAS' ? '\nJatuh tempo: ' + PoNotif.tgl_(jt) : '') + (al ? '\nAlasan: ' + al : '') + (a.note ? '\nCatatan: ' + str_(a.note) : '') +
            '\nDicatat oleh Finance (' + who_() + ').';
          var to = PoNotif.purch_().concat(PoNotif.nums_('WA_PO_BAYAR'));
          PoNotif.kirim_(to, msg, {kind: 'PO_BAYAR', doc: po});
        }
      } catch (e) {}
    }
    return {po_no: po, bayar: PoBayar.pub_(r), riwayat: PoBayar.riwayat_(po)};
  }
};

/** ===== Pendaftaran mandiri ===== */
(function(){
  var NAME = 'PO_BAYAR', PK = 'bayar_id';
  var SPEC = 'bayar_id:id, po_no:text*, status:text*, jumlah:num, tgl:date, no_bukti:text, metode:text, jatuh_tempo:date, alasan:text, note:text, wh:text, by:text, at:datetime';
  function col_(sp){
    var s = sp.trim(), req = false;
    if (s.charAt(s.length - 1) === '*') { req = true; s = s.slice(0, -1); }
    var i = s.indexOf(':'), c = {name: s.slice(0, i), req: req}, t = s.slice(i + 1), m = t.match(/^enum\((.*)\)$/);
    if (m) { c.type = 'enum'; c.values = m[1].split('|'); } else c.type = t;
    return c;
  }
  try {
    if (HUB_TABLES.indexOf(NAME) < 0) HUB_TABLES.push(NAME);
    if (!ID_FORMAT[NAME]) ID_FORMAT[NAME] = ['PB', 6];
    if (!TABLE_DEFS.some(function(x){ return x[0] === NAME; })) TABLE_DEFS.push([NAME, PK, SPEC]);
    if (!SCHEMA[NAME]) {
      var cols = SPEC.split(',').map(col_);
      SCHEMA[NAME] = {name: NAME, pk: PK, cols: cols, colNames: cols.map(function(c){ return c.name; }), colMap: cols.reduce(function(a, c){ a[c.name] = c; return a; }, {})};
    }
    try { Peng.lazy_ = Peng.lazy_ || []; if (Peng.lazy_.indexOf(NAME) < 0) Peng.lazy_.push(NAME); } catch (e) {}
  } catch (e) {}

  /* izin: Finance dan Manager yang mengisi */
  try {
    ['FINANCE', 'MANAGER'].forEach(function(r){ if (ROLE_CAN[r] && ROLE_CAN[r].indexOf('pobayar') < 0) ROLE_CAN[r].push('pobayar'); });
    if (!PERMS.some(function(x){ return x[0] === 'pobayar'; })) PERMS.push(['pobayar', 'Pembayaran PO: input status bayar PO vendor (Finance)']);
  } catch (e) {}
  /* akun FINANCE dibatasi daftar fungsi di Api.gs (FIN_API); tambahkan yang dipakai layar Pembayaran PO */
  try {
    ['po.ui', 'po.whs', 'po.lacak', 'pay.list', 'pay.set', 'pay.po'].forEach(function(n){ if (FIN_API.indexOf(n) < 0) FIN_API.push(n); });
  } catch (e) {}
  try {
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG && !EXTRA_CONFIG.some(function(x){ return x[0] === 'WA_PO_BAYAR'; }))
      EXTRA_CONFIG.push(['WA_PO_BAYAR', '', 'Pembayaran PO: nomor WA tambahan yang dikabari saat Finance mengubah status bayar (pisah koma)']);
  } catch (e) {}

  /* tempelkan status bayar ke Monitoring PO, rincian PO, dan Lacak PO */
  var tempel = function(name, fn){
    try {
      var x = API && API[name]; if (!x || x.fn.__bayar) return;
      var f0 = x.fn;
      x.fn = function(a){ var r = f0(a); try { fn(r); } catch (e) {} return r; };
      Object.keys(f0).forEach(function(k){ if (k.indexOf('__') === 0) x.fn[k] = f0[k]; });   /* tanda pembungkus lain tetap terbaca (Cek.gs) */
      x.fn.__bayar = 1;
    } catch (e) {}
  };
  tempel('po.list', function(r){
    if (!r || !r.rows || !r.rows.length) return;
    var m = PoBayar.map_(); r.rows.forEach(function(p){ p.bayar = PoBayar.pub_(m[p.po_no]); });
  });
  tempel('po.detail', function(r){
    if (!r || !r.po_no) return;
    var h = PoBayar.riwayat_(r.po_no); r.bayar = h[0] || null; r.bayar_hist = h; r.can_bayar = can_('pobayar');
  });
  tempel('po.lacak', function(r){
    if (!r || r.mode !== 'po') return;
    var h = PoBayar.riwayat_(r.po_no); r.bayar = h[0] || null;
    h.slice().reverse().forEach(function(b){
      r.events.push({at: String(b.at).slice(0, 16), t: 'Pembayaran: ' + b.label, info: [b.tgl ? 'tgl ' + b.tgl : '', b.no_bukti ? 'bukti ' + b.no_bukti : '', b.jatuh_tempo && b.status !== 'LUNAS' ? 'jatuh tempo ' + b.jatuh_tempo : '', b.alasan, b.note, b.by].filter(Boolean).join(' · '), k: b.status === 'TAHAN' ? 'warn' : 'bayar', done: true});
    });
    r.events.sort(function(x, y){ return (x.at || '9999') < (y.at || '9999') ? -1 : (x.at || '9999') > (y.at || '9999') ? 1 : 0; });
  });

  try {
    if (API) {
      if (!API['pay.list']) API['pay.list'] = {p: 'pobayar', fn: function(a){ return PoBayar.list(a); }};
      if (!API['pay.set']) API['pay.set'] = {w: 1, p: 'pobayar', fn: function(a){ return PoBayar.set(a); }};
      if (!API['pay.po']) API['pay.po'] = {p: 'pobayar', fn: function(a){ return {po_no: str_((a || {}).po_no), riwayat: PoBayar.riwayat_((a || {}).po_no)}; }};
    }
  } catch (e) {}
})();
