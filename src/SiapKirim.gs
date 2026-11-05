/** SiapKirim.gs - DO yang sudah selesai dipacking tapi belum juga dikirim.
 *  Kasus nyata: DO 263003924 dipacking 23/10 jam 15:04, lalu diam 11 hari dengan status "Siap kirim" tanpa
 *  ekspedisi, tanpa driver, tanpa catatan. Gudang selesai di hari yang sama, yang macet keputusan kirimnya,
 *  dan tidak ada yang tercatat kenapa.
 *
 *  Yang dilakukan file ini:
 *   1. Umur "siap kirim" dihitung dari jam PACK (hari kalender, weekend ikut dihitung).
 *   2. Lewat batas hari (config SIAP_KIRIM_HARI, bawaan 2) DO wajib diberi alasan + rencana tanggal kirim.
 *      Lewat rencana tanggal kirim dan masih belum berangkat -> merah lagi, alasan harus diperbarui.
 *   3. Alasan tampil di: kartu "Perlu perhatian" (Checking & Packing), riwayat/detail DO, Tracking Resi,
 *      dan Lacak PO.
 *   4. Pengingat WA harian ke manager gudang (fungsi siapKirimCek, pasang trigger lewat siapKirimPasang).
 *
 *  Status DO dan ledger TIDAK diubah. Berdiri sendiri: Config.gs / Core.gs / Api.gs tidak diubah.
 *  Letakkan DI BAWAH Core.gs, Api.gs, PoMon.gs dan PoLacak.gs.
 */
var SiapKirim = {
  TAB: 'DO_TAHAN',
  ALASAN: [
    ['KONFIRMASI', 'Menunggu konfirmasi customer'],
    ['AMBIL', 'Menunggu diambil customer'],
    ['EKSPEDISI', 'Menunggu jadwal ekspedisi / armada'],
    ['BARANG_LAIN', 'Menunggu barang lain, kirim bareng'],
    ['IZIN', 'Menunggu izin kirim (sales / pembayaran)'],
    ['DOKUMEN', 'Menunggu dokumen (PO customer, faktur, surat)'],
    ['LAINNYA', 'Lainnya']
  ],
  MAKS_RENCANA: 14,

  ensure_: function(){ try { God.ensure_([SiapKirim.TAB]); } catch (e) {} },
  hari_: function(){ var n = num_(Cfg.get('SIAP_KIRIM_HARI')); return n > 0 ? n : 2; },
  /** packing sebelum tanggal ini tidak ikut dihitung (data lama sebelum Checking & Packing dipakai rutin) */
  dari_: function(){ return normDate_(Cfg.get('SIAP_KIRIM_DARI')) || '2026-10-01'; },
  label_: function(k){ var x = SiapKirim.ALASAN.filter(function(a){ return a[0] === k; })[0]; return x ? x[1] : str_(k); },
  /** admin gudang / koordinator / manager. Sales Admin punya 'doin' tapi tidak punya 'track', jadi tetap tidak masuk */
  bolehIsi_: function(){ return can_('track') && (can_('doin') || can_('dispatch') || can_('manifest')); },
  tgl_: function(d){ d = normDate_(d); if (!d) return '-'; var p = d.split('-'); return p[2] + '/' + p[1]; },

  /** doc_id -> baris alasan, terbaru dulu */
  alasanMap_: function(){
    SiapKirim.ensure_(); var m = {};
    Db.all(SiapKirim.TAB).forEach(function(r){ (m[r.doc_id] = m[r.doc_id] || []).push(r); });
    Object.keys(m).forEach(function(k){ m[k].sort(function(x, y){ return String(y.at) < String(x.at) ? -1 : String(y.at) > String(x.at) ? 1 : (String(y.th_id) < String(x.th_id) ? -1 : 1); }); });
    return m;
  },
  /** doc_id -> tugas driver yang masih aktif (sudah dijadwalkan, belum berangkat) */
  driverMap_: function(){
    var m = {};
    try { Db.all('DRIVER_TASK').forEach(function(t){ var st = str_(t.status); if (t.doc_id && (st === 'ASSIGNED' || st === 'HOLD')) m[t.doc_id] = t; }); } catch (e) {}
    return m;
  },
  ringkas_: function(r){
    if (!r) return '';
    return SiapKirim.label_(r.alasan) + (str_(r.ket) ? ': ' + str_(r.ket) : '') + ' · rencana kirim ' + SiapKirim.tgl_(r.target);
  },

  /** satu baris status untuk satu DO yang sudah dipacking dan masih BARU.
   *  level: ok (belum lewat batas) | jadwal (sudah ditugaskan ke driver) | tahan (ada alasan, rencana belum lewat)
   *         | perlu (lewat batas, belum ada alasan) | lewat (rencana kirim sudah lewat) */
  nilai_: function(d, pack, rows, task, today){
    var tglPack = String(pack.at || '').slice(0, 10), umur = Math.max(daysBetween_(tglPack, today), 0);
    var r0 = (rows || [])[0] || null, level;
    if (task) level = 'jadwal';
    else if (r0 && normDate_(r0.target) >= today) level = 'tahan';
    else if (r0) level = 'lewat';
    else if (umur >= SiapKirim.hari_()) level = 'perlu';
    else level = 'ok';
    return {doc_id: d.doc_id, doc_no: d.doc_no, so_no: str_(d.so_no || d.so_ref), party: str_(d.party), doc_date: normDate_(d.doc_date),
      qty: num_(d.total_qty), koli: num_(d.koli), carrier: str_(d.carrier), ship_mode: str_(d.ship_mode),
      pack_at: String(pack.at || ''), pack_by: nameOf_(pack.by), umur: umur, level: level,
      driver: task ? str_(task.driver_name) + (str_(task.status) === 'HOLD' ? ' (hold)' : '') : '',
      alasan: r0 ? {kode: r0.alasan, label: SiapKirim.label_(r0.alasan), ket: str_(r0.ket), target: normDate_(r0.target), by: nameOf_(r0.by), at: str_(r0.at)} : null,
      n_alasan: (rows || []).length};
  },

  /** semua DO di gudang ini yang sudah dipacking tapi belum berangkat */
  semua_: function(){
    var today = todayStr_(), dari = SiapKirim.dari_();
    var tr = groupBy_(Db.where('TRACK', function(t){ return t.step === 'PACK'; }), function(t){ return t.doc_id; });
    var am = SiapKirim.alasanMap_(), dm = SiapKirim.driverMap_(), out = [];
    Db.where('DOC', function(d){ return d.type === 'DO' && d.status === 'BARU'; }).forEach(function(d){
      var p = (tr[d.doc_id] || []).slice().sort(function(x, y){ return String(x.at) < String(y.at) ? -1 : 1; })[0];
      if (!p || String(p.at).slice(0, 10) < dari) return;
      out.push(SiapKirim.nilai_(d, p, am[d.doc_id], dm[d.doc_id], today));
    });
    var urut = {lewat: 0, perlu: 1, tahan: 2, jadwal: 3, ok: 4};
    out.sort(function(x, y){ return urut[x.level] - urut[y.level] || y.umur - x.umur || (x.doc_no < y.doc_no ? -1 : 1); });
    return out;
  },

  /** dipakai kartu "Perlu perhatian" */
  list: function(a){
    need_('track');
    assert_(SiapKirim.bolehIsi_(), 'Daftar DO siap kirim hanya untuk admin gudang, koordinator, dan manager');
    var rows = SiapKirim.semua_(), n = {ok: 0, jadwal: 0, tahan: 0, perlu: 0, lewat: 0};
    rows.forEach(function(r){ n[r.level]++; });
    return {rows: rows.slice(0, 120), n: n, hari: SiapKirim.hari_(), wh: WH, can_isi: SiapKirim.bolehIsi_(),
      alasan: SiapKirim.ALASAN.map(function(x){ return {kode: x[0], label: x[1]}; }), maks: SiapKirim.MAKS_RENCANA};
  },

  /** a: {doc_id, alasan, ket, target} */
  simpan: function(a){
    assert_(SiapKirim.bolehIsi_(), 'Alasan DO tertahan diisi admin gudang, koordinator, atau manager');
    a = a || {}; SiapKirim.ensure_();
    var d = Db.get('DOC', str_(a.doc_id));
    assert_(d && d.type === 'DO', 'DO tidak ditemukan');
    assert_(d.status === 'BARU', 'DO ' + d.doc_no + ' sudah ' + d.status + ', tidak perlu alasan tertahan');
    var kode = str_(a.alasan).toUpperCase();
    assert_(SiapKirim.ALASAN.some(function(x){ return x[0] === kode; }), 'Pilih alasan');
    var ket = str_(a.ket).slice(0, 200);
    assert_(kode !== 'LAINNYA' || ket.length >= 5, 'Alasan "Lainnya" wajib diberi keterangan');
    var today = todayStr_(), tg = normDate_(a.target);
    assert_(tg, 'Isi rencana tanggal kirim');
    assert_(tg >= today, 'Rencana tanggal kirim tidak boleh sebelum hari ini');
    assert_(daysBetween_(today, tg) <= SiapKirim.MAKS_RENCANA, 'Rencana kirim maksimal ' + SiapKirim.MAKS_RENCANA + ' hari dari hari ini. Lebih dari itu, bicarakan dulu dengan sales: VOID DO atau kembalikan barang ke rak.');
    var r = Db.insert(SiapKirim.TAB, {doc_id: d.doc_id, doc_no: d.doc_no, so_no: str_(d.so_no || d.so_ref), alasan: kode, ket: ket, target: tg, by: who_(), at: nowStr_()});
    return {ok: true, th_id: r.th_id, ringkas: SiapKirim.ringkas_(r)};
  },

  /** riwayat alasan satu DO, terbaru dulu */
  untukDoc_: function(docId){
    try { return (SiapKirim.alasanMap_()[docId] || []).slice(0, 5); } catch (e) { return []; }
  },

  /** pengingat harian per gudang: DO perlu alasan / lewat rencana kirim */
  cekWh_: function(){
    var rows = SiapKirim.semua_().filter(function(r){ return r.level === 'perlu' || r.level === 'lewat'; });
    if (!rows.length) return 0;
    var L = ['*DO siap kirim tertahan · ' + WH + '*', rows.length + ' DO sudah dipacking tapi belum berangkat dan perlu tindakan:'];
    rows.slice(0, 10).forEach(function(r, i){
      L.push((i + 1) + '. DO ' + r.doc_no + ' · ' + r.party + ' · ' + r.umur + ' hari' +
        (r.level === 'lewat' ? ' · rencana kirim ' + SiapKirim.tgl_(r.alasan.target) + ' sudah lewat' : ' · belum ada alasan'));
    });
    if (rows.length > 10) L.push('… dan ' + (rows.length - 10) + ' DO lain');
    L.push('', 'Isi alasan: Checking & Packing → Perlu perhatian → DO siap kirim.');
    var to = [];
    try { to = to.concat(Notify.mgrWh_() || []); } catch (e) {}
    try { var v = str_(Cfg.get('WA_SIAP_KIRIM')); if (v && v !== '-') v.split(/[,;\n]+/).forEach(function(x){ var n = Notify.num_(x); if (n) to.push(n); }); } catch (e) {}
    var uniq = to.filter(function(x, i){ return x && to.indexOf(x) === i; });
    if (!uniq.length) return 0;
    Notify.queue_({to: uniq, msg: L.join('\n'), doc: '', kind: 'SIAP_KIRIM', sales: '', sales_match: false, n: 0});
    return uniq.length;
  },
  cek_: function(){
    try { if (typeof Notify === 'undefined' || !Notify.on_()) return {ok: false, why: 'WA mati'}; } catch (e) { return {ok: false, why: 'WA mati'}; }
    if (String(Cfg.get('WA_SIAP_KIRIM_ON') || 'Y').toUpperCase() === 'N') return {ok: false, why: 'WA_SIAP_KIRIM_ON = N'};
    var out = {};
    var whs = []; try { whs = Wh.rows_().filter(function(w){ return w.active !== false; }).map(function(w){ return w.code; }); } catch (e) { whs = [WH]; }
    whs.forEach(function(w){
      try { out[w] = (w === WH) ? SiapKirim.cekWh_() : Wh.with(w, function(){ return SiapKirim.cekWh_(); }); } catch (e) { out[w] = 'gagal: ' + e.message; }
    });
    return {ok: true, kirim: out};
  },

  /** event untuk Lacak PO: DO dari SO ini yang tertahan */
  lacakEv_: function(so, whHint){
    var ev = [], today = todayStr_();
    if (!so) return ev;
    var cands = []; try { cands = PoMon.whCands_(so, whHint); } catch (e) { cands = [WH]; }
    cands.forEach(function(w){
      try {
        var f = function(){
          var dos = Db.where('DOC', function(d){ return d.type === 'DO' && d.status !== 'VOID' && str_(d.so_no || d.so_ref) === so; });
          if (!dos.length) return;
          var am = SiapKirim.alasanMap_();
          dos.forEach(function(d){
            (am[d.doc_id] || []).slice().reverse().forEach(function(r){
              ev.push({at: String(r.at).slice(0, 16), t: 'DO ' + d.doc_no + ' tertahan di gudang ' + w, info: SiapKirim.ringkas_(r) + (r.by ? ' · ' + nameOf_(r.by) : ''), k: 'warn', done: true});
            });
            if (d.status !== 'BARU') return;
            var p = Db.where('TRACK', function(t){ return t.doc_id === d.doc_id && t.step === 'PACK'; })[0];
            if (!p) return;
            var v = SiapKirim.nilai_(d, p, am[d.doc_id], SiapKirim.driverMap_()[d.doc_id], today);
            if (v.level === 'perlu') ev.push({at: today + ' 00:00', t: 'DO ' + d.doc_no + ' siap kirim ' + v.umur + ' hari, belum ada alasan', info: 'sudah dipacking ' + String(p.at).slice(0, 16) + ' di ' + w, k: 'warn', done: false});
            if (v.level === 'lewat') ev.push({at: today + ' 00:00', t: 'DO ' + d.doc_no + ' lewat rencana kirim ' + SiapKirim.tgl_(v.alasan.target), info: 'masih di gudang ' + w + ', alasan perlu diperbarui', k: 'warn', done: false});
          });
        };
        if (w === WH) f(); else Wh.with(w, f);
      } catch (e) {}
    });
    return ev;
  }
};

/** ===== Pendaftaran mandiri ===== */
(function(){
  var NAME = 'DO_TAHAN', PK = 'th_id',
      SPEC = 'th_id:id, doc_id:text*, doc_no:text, so_no:text, alasan:text*, ket:text, target:date, by:text, at:datetime';
  function col_(sp){
    var s = sp.trim(), req = false;
    if (s.charAt(s.length - 1) === '*') { req = true; s = s.slice(0, -1); }
    var i = s.indexOf(':'); return {name: s.slice(0, i), type: s.slice(i + 1), req: req};
  }
  try {
    if (!ID_FORMAT[NAME]) ID_FORMAT[NAME] = ['TH', 6];
    if (!TABLE_DEFS.some(function(x){ return x[0] === NAME; })) TABLE_DEFS.push([NAME, PK, SPEC]);
    if (!SCHEMA[NAME]) {
      var cols = SPEC.split(',').map(col_);
      SCHEMA[NAME] = {name: NAME, pk: PK, cols: cols, colNames: cols.map(function(c){ return c.name; }), colMap: cols.reduce(function(a, c){ a[c.name] = c; return a; }, {})};
    }
    try { Peng.lazy_ = Peng.lazy_ || []; if (Peng.lazy_.indexOf(NAME) < 0) Peng.lazy_.push(NAME); } catch (e) {}
  } catch (e) {}

  try {
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG) {
      [['SIAP_KIRIM_HARI', '2', 'DO yang sudah dipacking tapi belum berangkat lebih dari sekian hari wajib diberi alasan + rencana kirim'],
       ['SIAP_KIRIM_DARI', '2026-10-01', 'Packing sebelum tanggal ini tidak ikut dihitung (data lama)'],
       ['WA_SIAP_KIRIM_ON', 'Y', 'Pengingat WA harian DO siap kirim tertahan (Y/N)'],
       ['WA_SIAP_KIRIM', '', 'Nomor WA tambahan untuk pengingat DO tertahan (selain manager gudang), pisah koma']
      ].forEach(function(c){ if (!EXTRA_CONFIG.some(function(x){ return x[0] === c[0]; })) EXTRA_CONFIG.push(c); });
    }
  } catch (e) {}

  try {
    if (API) {
      if (!API['sk.list']) API['sk.list'] = {p: 'track', fn: function(a){ return SiapKirim.list(a); }};
      if (!API['sk.simpan']) API['sk.simpan'] = {w: 1, p: 'track', fn: function(a){ return SiapKirim.simpan(a); }};
    }
  } catch (e) {}

  /* riwayat & detail DO (Checking & Packing): alasan masuk ke garis waktu, tepat setelah PACK */
  try {
    var td = API && API['track.detail'];
    if (td && !td.fn.__sk) {
      var f0 = td.fn;
      td.fn = function(a){
        var det = f0(a);
        try {
          if (det && det.timeline && det.timeline.length) {
            var rows = SiapKirim.untukDoc_(det.doc_id || (a && a.doc_id));
            if (rows.length) {
              var i = -1; det.timeline.forEach(function(s, k){ if (s.key === 'PACK') i = k; });
              var add = rows.slice().reverse().map(function(r){
                return {key: 'TAHAN', title: 'Tertahan sebelum kirim', by: nameOf_(r.by), note: SiapKirim.ringkas_(r) + ' · dicatat ' + String(r.at).slice(5, 16), done: true, at: r.at};
              });
              det.timeline.splice.apply(det.timeline, [i >= 0 ? i + 1 : det.timeline.length, 0].concat(add));
            }
            det.tahan = rows.map(function(r){ return {label: SiapKirim.label_(r.alasan), ket: str_(r.ket), target: normDate_(r.target), by: nameOf_(r.by), at: str_(r.at)}; });
          }
        } catch (e) {}
        return det;
      };
      Object.keys(f0).forEach(function(k){ if (k.indexOf('__') === 0) td.fn[k] = f0[k]; });
      td.fn.__sk = 1;
    }
  } catch (e) {}

  /* Tracking Resi: sales melihat kenapa DO belum berangkat (label posisi saat ini) */
  try {
    var rd = API && API['resi.detail'];
    if (rd && !rd.fn.__sk) {
      var r0 = rd.fn;
      rd.fn = function(a){
        var det = r0(a);
        try {
          var hd = det && det.head;
          if (det && det.kind === 'DO' && hd && hd.doc_id && hd.status === 'BARU') {
            var rows = SiapKirim.untukDoc_(hd.doc_id);
            if (rows.length) {
              var r = rows[0];
              det.tahan = {label: SiapKirim.label_(r.alasan), ket: str_(r.ket), target: normDate_(r.target)};
              det.label = str_(det.label) + ' · ' + SiapKirim.label_(r.alasan).toLowerCase() + ' · rencana kirim ' + SiapKirim.tgl_(r.target);
            }
          }
        } catch (e) {}
        return det;
      };
      Object.keys(r0).forEach(function(k){ if (k.indexOf('__') === 0) rd.fn[k] = r0[k]; });
      rd.fn.__sk = 1;
    }
  } catch (e) {}

  /* Lacak PO: DO tertahan ikut garis waktu, dan posisi barang disebut apa adanya */
  try {
    var pl = API && API['po.lacak'];
    if (pl && !pl.fn.__sk) {
      var l0 = pl.fn;
      pl.fn = function(a){
        var r = l0(a);
        try {
          if (r && r.mode === 'po' && r.so_no) {
            var ev = SiapKirim.lacakEv_(String(r.so_no), r.wh);
            if (ev.length) {
              r.events = (r.events || []).concat(ev);
              r.events.sort(function(x, y){ return (x.at || '9999') < (y.at || '9999') ? -1 : (x.at || '9999') > (y.at || '9999') ? 1 : 0; });
              var buka = ev.filter(function(e){ return e.done === false; })[0];
              var tahan = ev.filter(function(e){ return e.done !== false; }).slice(-1)[0];
              if (buka) { r.posisi = buka.t; r.berikut = 'Gudang perlu mengisi / memperbarui alasan dan rencana kirim'; }
              else if (tahan && r.full) { r.posisi = tahan.t; r.berikut = tahan.info; }
            }
          }
        } catch (e) {}
        return r;
      };
      Object.keys(l0).forEach(function(k){ if (k.indexOf('__') === 0) pl.fn[k] = l0[k]; });
      pl.fn.__sk = 1;
    }
  } catch (e) {}
})();

/** trigger harian: pengingat WA DO siap kirim tertahan, semua gudang */
function siapKirimCek(){ try { resetState_(); } catch (e) {} var r = SiapKirim.cek_(); try { Db.flush(); } catch (e) {} return r; }
/** jalankan sekali dari editor untuk memasang trigger jam 08:30 */
function siapKirimPasang(){
  var ada = ScriptApp.getProjectTriggers().filter(function(t){ return t.getHandlerFunction() === 'siapKirimCek'; });
  if (ada.length === 1) return 'siapKirimCek: sudah ada';
  ada.forEach(function(t){ ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('siapKirimCek').timeBased().atHour(8).nearMinute(30).everyDays(1).inTimezone(Session.getScriptTimeZone()).create();
  return 'siapKirimCek: dipasang jam 08:30';
}
