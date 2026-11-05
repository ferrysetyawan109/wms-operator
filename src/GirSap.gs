/** GirSap.gs - GIR yang tercatat di SAP (kolom "GIR Reference" di PR List) tapi BELUM ADA di ledger WMS.
 *  Tiap tarikan PR List (jadwal wmsJam), nomor GIR di PR List dicocokkan dengan dokumen di gudangnya.
 *  Yang belum ada:
 *   - AMAN  -> diposting otomatis sebagai GIR (type GR) ke ledger gudang itu, lewat jalur resmi Docs.save
 *              (item master ditambah otomatis, ledger + jejak tercatat). Syarat aman:
 *                · satu nomor GIR di sel (bukan "263000462, 263000464"),
 *                · semua baris PR-nya sudah Closed di SAP dan tanpa PO (qty = PR Quantity),
 *                · tanggal PR >= tanggal Stock Today terakhir gudang itu (supaya tidak dobel dengan stok awal),
 *                · tanggal PR >= config GIR_SAP_DARI (bila diisi).
 *   - CEK   -> ditampilkan di Monitoring PO > Barang masuk > GIR SAP belum di WMS, dengan alasannya.
 *              Petugas GIR bisa "Posting" (qty bisa dikoreksi) atau "Abaikan" (wajib alasan).
 *  Saklar: config GIR_SAP_AUTO = N mematikan posting otomatis (daftar tetap tampil).
 *  Letakkan DI BAWAH PoMon.gs, PoSheet.gs, LedgerSrc.gs (di atas Jadwal.gs dan Cepat.gs).
 */
var GirSap = {
  TAB: 'GIR_SAP',
  auto_: function(){ return String(Cfg.get('GIR_SAP_AUTO') || 'Y').toUpperCase() !== 'N'; },
  dari_: function(){ return normDate_(Cfg.get('GIR_SAP_DARI')); },
  log_: function(){ var m = {}; try { PoMon.ensure_(); Db.all(GirSap.TAB).forEach(function(r){ var k = r.wh + '|' + r.gir_no; if (!m[k] || String(r.at) > String(m[k].at)) m[k] = r; }); } catch (e) {} return m; },

  /** kumpulkan GIR dari PO_LINE untuk gudang wh -> {no: {gir_no, wh, lines:[], alasan:[]}} */
  kumpul_: function(wh){
    var g = {};
    Db.all('PO_LINE').forEach(function(l){
      if (!l.gir_ref || l.canceled === 'Y' || l.miss === 'Y' || str_(l.wh).toUpperCase() !== wh) return;
      var toks = String(l.gir_ref).split(/[^0-9]+/).filter(function(t){ return /^\d{9}$/.test(t); });
      toks.forEach(function(t){
        var x = g[t] = g[t] || {gir_no: t, wh: wh, lines: [], alasan: [], pr: {}, pr_date: ''};
        x.lines.push({item: str_(l.item).toUpperCase(), name: str_(l.name), uom: str_(l.uom), qty: num_(l.qty_pr), pr_no: PoMon.no_(l.pr_no), po_no: str_(l.po_no), st: str_(l.pr_status).toUpperCase()});
        x.pr[PoMon.no_(l.pr_no)] = 1; var pd = normDate_(l.pr_date); if (pd > x.pr_date) x.pr_date = pd;
        if (toks.length > 1) x.multi = 1;
      });
    });
    return g;
  },
  /** daftar GIR SAP yang belum ada di ledger gudang aktif (WH) */
  scan_: function(){
    var wh = String(WH).toUpperCase(), g = GirSap.kumpul_(wh), out = [], log = GirSap.log_();
    var ada = {}; Db.all('DOC').forEach(function(d){ ada[str_(d.doc_no)] = d.status; });
    var snap = ''; try { snap = String(LedgerSrc.snap_() || '').slice(0, 10); } catch (e) {}
    var dari = GirSap.dari_();
    Object.keys(g).forEach(function(no){
      var x = g[no], lg = log[wh + '|' + no];
      if (ada[no] !== undefined) return;                            // sudah ada di WMS (GIR / dokumen lain dengan nomor sama)
      if (lg && (lg.status === 'ABAIKAN' || lg.status === 'AUTO' || lg.status === 'MANUAL')) return;
      var it = {}; x.lines.forEach(function(l){ var k = l.item; if (!it[k]) it[k] = {item: k, name: l.name, uom: l.uom, qty: 0}; it[k].qty = round_(it[k].qty + l.qty); });
      var items = Object.keys(it).map(function(k){ return it[k]; }), al = [];
      if (x.multi) al.push('satu sel berisi beberapa nomor GIR');
      if (x.lines.some(function(l){ return l.po_no; })) al.push('baris dengan PO (qty diterima tidak ada di PR List)');
      if (x.lines.some(function(l){ return l.st !== 'C'; })) al.push('PR belum Closed di SAP');
      if (items.some(function(i){ return !(i.qty > 0); })) al.push('ada qty 0');
      if (items.some(function(i){ return /\s/.test(i.item) || !i.item; })) al.push('kode item tidak valid');
      if (!snap) al.push('gudang belum punya Stock Today (tidak bisa memastikan tidak dobel)');
      else if (!x.pr_date || x.pr_date < snap) al.push('PR ' + (x.pr_date || '?') + ' lebih tua dari Stock Today ' + snap + ': bisa sudah termasuk stok awal');
      if (dari && (!x.pr_date || x.pr_date < dari)) al.push('PR sebelum GIR_SAP_DARI ' + dari);
      out.push({gir_no: no, wh: wh, pr_no: Object.keys(x.pr).join(', '), pr_date: x.pr_date, items: items, n_item: items.length, qty: round_(items.reduce(function(s, i){ return s + i.qty; }, 0)),
        status: al.length ? 'CEK' : 'AMAN', alasan: al, gagal: lg && lg.status === 'GAGAL' ? str_(lg.note) : ''});
    });
    out.sort(function(a, b){ return a.gir_no < b.gir_no ? -1 : 1; });
    return {wh: wh, snap: snap, dari: dari, auto: GirSap.auto_(), rows: out};
  },
  /** posting satu GIR ke ledger gudang aktif. items opsional (qty dikoreksi petugas). */
  post_: function(r, items, via){
    var lines = (items && items.length ? items : r.items).map(function(i){ return {item: str_(i.item).toUpperCase(), qty: num_(i.qty)}; }).filter(function(i){ return i.item && i.qty > 0; });
    assert_(lines.length, 'Tidak ada item dengan qty > 0');
    var res = Docs.save({type: 'GR', doc_no: r.gir_no, doc_date: todayStr_(), party: 'GIR SAP' + (r.pr_no ? ' · PR ' + r.pr_no : ''), lines: lines, nowa: true,
      note: (via === 'AUTO' ? 'Otomatis dari PR List (GIR Reference SAP). ' : 'Dari PR List (GIR Reference SAP), diposting manual. ') + 'Tanggal GIR asli tidak ada di PR List; tanggal = hari posting.'});
    Db.insert(GirSap.TAB, {gir_no: r.gir_no, wh: r.wh, status: via, n_item: lines.length, qty: round_(lines.reduce(function(s, i){ return s + i.qty; }, 0)), doc_id: res.doc_id, note: (res.warns || []).join(' | ').slice(0, 400), by: who_(), at: nowStr_()});
    return res;
  },

  list: function(){ need_('gr'); PoMon.ensure_(); var s = GirSap.scan_(); s.can = can_('gr'); s.log = Db.all(GirSap.TAB).filter(function(r){ return r.wh === s.wh; }).sort(function(a, b){ return String(b.at) < String(a.at) ? -1 : 1; }).slice(0, 30); return s; },
  postOne: function(a){
    need_('gr'); a = a || {}; PoMon.ensure_();
    var r = GirSap.scan_().rows.filter(function(x){ return x.gir_no === str_(a.gir_no); })[0];
    assert_(r, 'GIR ' + str_(a.gir_no) + ' tidak ada di daftar (sudah ada di WMS / diabaikan / bukan gudang ' + WH + ')');
    var res = GirSap.post_(r, a.items, 'MANUAL'); return {ok: true, doc_id: res.doc_id, warns: res.warns};
  },
  abaikan: function(a){
    need_('gr'); a = a || {}; PoMon.ensure_(); assert_(str_(a.alasan), 'Alasan wajib');
    Db.insert(GirSap.TAB, {gir_no: str_(a.gir_no), wh: String(WH).toUpperCase(), status: 'ABAIKAN', n_item: 0, qty: 0, doc_id: '', note: str_(a.alasan).slice(0, 200), by: who_(), at: nowStr_()});
    return {ok: true};
  },
  /** jadwal: semua gudang WMS, hanya yang AMAN */
  auto_run_: function(){
    var out = {}; if (!GirSap.auto_()) return {off: true};
    var whs = []; try { whs = Wh.rows_().filter(function(w){ return w.active !== false && w.active !== 'N'; }).map(function(w){ return String(w.code).toUpperCase(); }); } catch (e) {}
    if (whs.indexOf(WH_MAIN) < 0) whs.unshift(WH_MAIN);
    whs.forEach(function(w){
      if (w === 'DEMO') return;
      var n = 0, gagal = 0;
      try {
        PoMon.inWh_(w, function(){
          GirSap.scan_().rows.forEach(function(r){
            if (r.status !== 'AMAN') return;
            try { GirSap.post_(r, null, 'AUTO'); n++; }
            catch (e) { gagal++; Db.insert(GirSap.TAB, {gir_no: r.gir_no, wh: r.wh, status: 'GAGAL', n_item: r.n_item, qty: r.qty, doc_id: '', note: String(e && e.message || e).slice(0, 200), by: 'sinkron-otomatis', at: nowStr_()}); }
          });
        });
      } catch (e) { out[w + '_error'] = String(e && e.message || e).slice(0, 120); }
      if (n || gagal) out[w] = {posting: n, gagal: gagal};
    });
    return out;
  }
};

/** ===== Pendaftaran ===== */
(function(){
  try {
    var n = GirSap.TAB, spec = 'gs_id:id, gir_no:text*, wh:text, status:text, n_item:num, qty:num, doc_id:text, note:text, by:text, at:datetime';
    if (PoMon.TABS.indexOf(n) < 0) PoMon.TABS.push(n);
    if (HUB_TABLES.indexOf(n) < 0) HUB_TABLES.push(n);
    if (!ID_FORMAT[n]) ID_FORMAT[n] = ['GSP', 6];
    if (!TABLE_DEFS.some(function(x){ return x[0] === n; })) TABLE_DEFS.push([n, 'gs_id', spec]);
    if (!SCHEMA[n]) {
      var cols = spec.split(',').map(function(sp){ var t = sp.trim(), req = false; if (t.charAt(t.length - 1) === '*') { req = true; t = t.slice(0, -1); } var i = t.indexOf(':'); return {name: t.slice(0, i), req: req, type: t.slice(i + 1)}; });
      SCHEMA[n] = {name: n, pk: 'gs_id', cols: cols, colNames: cols.map(function(c){ return c.name; }), colMap: cols.reduce(function(o, c){ o[c.name] = c; return o; }, {})};
    }
  } catch (e) {}
  try {
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG) {
      [['GIR_SAP_AUTO', 'Y', 'GIR di PR List (GIR Reference SAP) yang belum ada di WMS: Y = yang aman diposting otomatis ke ledger, N = hanya ditampilkan'],
       ['GIR_SAP_DARI', '', 'GIR SAP otomatis: hanya PR mulai tanggal ini (kosong = mulai tanggal Stock Today terakhir gudang)']].forEach(function(c){
        if (!EXTRA_CONFIG.some(function(x){ return x[0] === c[0]; })) EXTRA_CONFIG.push(c);
      });
    }
  } catch (e) {}
  try {
    if (API) {
      if (!API['gir.sap']) API['gir.sap'] = {p: 'gr', fn: function(){ return GirSap.list(); }};
      if (!API['gir.sapPost']) API['gir.sapPost'] = {w: 1, p: 'gr', fn: function(a){ return GirSap.postOne(a); }};
      if (!API['gir.sapAbaikan']) API['gir.sapAbaikan'] = {w: 1, p: 'gr', fn: function(a){ return GirSap.abaikan(a); }};
    }
  } catch (e) {}
})();

/** jadwal (ikut wmsJam, setelah tarik PR List) */
function girSapSync(){
  try { resetState_(); } catch (e) {}
  var lock = LockService.getScriptLock(); if (!lock.tryLock(60000)) return {ok: false, why: 'sibuk'};
  var u0 = CTX.user, e0 = CTX.elev;
  try {
    if (!CTX.user) CTX.user = {email: 'sinkron-otomatis', name: 'Sinkron otomatis', role: 'MANAGER'};
    CTX.elev = 'gr';
    var r = GirSap.auto_run_(); Db.flush(); return r;
  } catch (e) { try { Db.discard(); } catch (x) {} return {ok: false, error: String(e && e.message || e)}; }
  finally { CTX.user = u0; CTX.elev = e0; try { lock.releaseLock(); } catch (x) {} }
}
