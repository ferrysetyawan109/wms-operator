/** LedgerSrc.gs - ledger gudang ditarik dari Google Sheet (format lama tab WMS_Stock_Ledger), otomatis tiap 1 jam.
 *
 *  Dipakai untuk gudang yang transaksinya masih dicatat di sheet (contoh Balikpapan WB11) sebelum semua DO / GR
 *  diinput langsung di WMS.
 *
 *  Aturan supaya stok tidak dobel:
 *   1. Titik awal = Stock Today terakhir. Hanya baris ledger SETELAH tanggal snapshot Stock Today yang ditarik
 *      (atau mulai tanggal di config LEDGER_SRC_DARI_<GUDANG>). Saldo awal (OPENING) tidak pernah ditarik.
 *      Jadi selama belum ada transaksi baru, stok = Stock Today.
 *   2. Tiap baris sumber punya sidik unik (#kode di catatan ledger): ditarik sekali saja walau sinkron tiap jam.
 *   3. Dokumen yang sudah diposting dari WMS sendiri (Input DO, GR, IT) tidak ditarik lagi dari sheet.
 *   4. Hanya baris dengan Lokasi berawalan kode gudang (mis. "WB11 | ...") bila kolom Lokasi ada.
 *
 *  Config per gudang: LEDGER_SRC_<KODE> (link / ID sheet), LEDGER_SRC_TAB (bawaan WMS_Stock_Ledger),
 *  LEDGER_SRC_DARI_<KODE> (opsional, yyyy-mm-dd).
 *  Berdiri sendiri. Letakkan DI BAWAH Setup.gs (memakai typeFromJenis_).
 */
var LedgerSrc = {
  key_: function(w){ return 'LEDGER_SRC_' + String(w || WH).toUpperCase(); },
  id_: function(v){ v = str_(v); var m = /\/d\/([A-Za-z0-9_-]{20,})/.exec(v); return m ? m[1] : (/^[A-Za-z0-9_-]{20,}$/.test(v) ? v : ''); },
  src_: function(w){ return LedgerSrc.id_(Cfg.get(LedgerSrc.key_(w))); },
  tab_: function(){ return str_(Cfg.get('LEDGER_SRC_TAB')) || 'WMS_Stock_Ledger'; },
  hn_: function(x){ return String(x).toLowerCase().replace(/[^a-z]/g, ''); },

  /** tanggal snapshot Stock Today terakhir di gudang ini */
  snap_: function(){
    var at = ''; try { Db.all('STOCK_SNAP').forEach(function(s){ var d = String(s.data_at || s.uploaded_at || ''); if (d > at) at = d; }); } catch (e) {}
    return at;
  },
  dari_: function(){
    var o = normDate_(Cfg.get('LEDGER_SRC_DARI_' + String(WH).toUpperCase()));
    if (o) return {tgl: o, asal: 'config'};
    var s = LedgerSrc.snap_();
    return s ? {tgl: addDays_(String(s).slice(0, 10), 1), asal: 'Stock Today ' + String(s).slice(0, 16)} : {tgl: '', asal: ''};
  },
  sidik_: function(parts){
    var b = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, parts.join('|'), Utilities.Charset.UTF_8);
    return Utilities.base64Encode(b).replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
  },

  baca_: function(id){
    var book = SpreadsheetApp.openById(id), sh = book.getSheetByName(LedgerSrc.tab_());
    assert_(sh, 'Tab ' + LedgerSrc.tab_() + ' tidak ada di sheet ' + book.getName());
    var data = sh.getDataRange().getValues(), h = (data[0] || []).map(LedgerSrc.hn_);
    var col = function(re){ for (var i = 0; i < h.length; i++) if (re.test(h[i])) return i; return -1; };
    var c = {date: col(/^tanggal/), item: col(/^kodebarang|^itemcode/), name: col(/^namabarang|^itemname|^description/), loc: col(/^lokasi/), jenis: col(/^jenispergerakan|^jenis/), qin: col(/^qtymasuk/), qout: col(/^qtykeluar/), ref: col(/^nomorreferensi|^noref/)};
    assert_(c.item >= 0 && c.qin >= 0 && c.qout >= 0 && c.date >= 0, 'Kolom ledger tidak lengkap (perlu Tanggal, Kode Barang, Qty Masuk, Qty Keluar)');
    return {title: book.getName(), data: data, c: c};
  },

  info: function(){
    var id = LedgerSrc.src_(), last = {}; try { last = JSON.parse(str_(Cfg.get('LEDGER_SRC_LAST_' + String(WH).toUpperCase())) || '{}'); } catch (e) {}
    var d = LedgerSrc.dari_(), nLed = 0, nImp = 0;
    try { Db.all('LEDGER').forEach(function(l){ nLed++; if (/#[A-Za-z0-9]{12}$/.test(str_(l.note))) nImp++; }); } catch (e) {}
    var jadwal = null; try { jadwal = ScriptApp.getProjectTriggers().some(function(t){ return t.getHandlerFunction() === 'ledgerSrcSync'; }); } catch (e) {}
    return {wh: WH, id: id, url: id ? 'https://docs.google.com/spreadsheets/d/' + id : '', tab: LedgerSrc.tab_(), dari: d.tgl, dari_asal: d.asal,
      snap: LedgerSrc.snap_(), n_ledger: nLed, n_impor: nImp, mode: nLed ? 'Stock Today + ' + nLed + ' baris ledger' : 'Stock Today (belum ada transaksi ledger)',
      last: last, jadwal: jadwal, can: can_('koreksi')};
  },
  set: function(a){
    need_('koreksi'); a = a || {};
    var id = LedgerSrc.id_(a.url); assert_(id, 'Tempel link Google Sheet ledger (https://docs.google.com/spreadsheets/d/...)');
    Cfg.set(LedgerSrc.key_(), id);
    if (str_(a.tab)) Cfg.set('LEDGER_SRC_TAB', str_(a.tab));
    if (a.dari !== undefined) Cfg.set('LEDGER_SRC_DARI_' + String(WH).toUpperCase(), normDate_(a.dari));
    var r;
    try { r = LedgerSrc.baca_(id); } catch (e) { throw new Error('Sheet tidak bisa dibuka: ' + e.message + '. Share sheet itu ke akun pemilik script (minimal Viewer).'); }
    return {ok: true, title: r.title, baris: r.data.length - 1, info: LedgerSrc.info()};
  },

  /** tarik baris baru. a.dry: hanya hitung */
  sync: function(a){
    a = a || {};
    var id = LedgerSrc.src_(); assert_(id, 'Link sheet ledger gudang ' + WH + ' belum diisi');
    var d = LedgerSrc.dari_(); assert_(d.tgl, 'Gudang ' + WH + ' belum punya Stock Today. Upload Stock Today dulu sebagai titik awal stok.');
    var src = LedgerSrc.baca_(id), c = src.c, data = src.data, W = String(WH).toUpperCase(), now = nowStr_();
    var rep = {wh: W, title: src.title, dari: d.tgl, baris_sheet: data.length - 1, baru: 0, sudah: 0, sebelum: 0, lokasi_lain: 0, saldo_awal: 0, sudah_wms: 0, dok_baru: 0, item_baru: 0, contoh: []};
    /* yang sudah ada di ledger WMS */
    var adaSidik = {}, wmsDoc = {};
    Db.all('LEDGER').forEach(function(l){
      var m = /#([A-Za-z0-9]{12})$/.exec(str_(l.note));
      if (m) adaSidik[m[1]] = 1; else if (l.doc_no) wmsDoc[str_(l.doc_no)] = 1;
    });
    var urut = {}, baru = [];
    for (var i = 1; i < data.length; i++) {
      var r = data[i], item = str_(r[c.item]); if (!item) continue;
      var qi = numId_(r[c.qin]), qo = numId_(r[c.qout]); if (!qi && !qo) continue;
      if (c.loc >= 0 && str_(r[c.loc]) && String(r[c.loc]).toUpperCase().indexOf(W) !== 0) { rep.lokasi_lain++; continue; }
      var tv = r[c.date], tgl = Object.prototype.toString.call(tv) === '[object Date]' ? (isNaN(tv.getTime()) ? '' : fmtDate_(tv)) : normDate_(tv), jenis = c.jenis >= 0 ? str_(r[c.jenis]) : '', ref = c.ref >= 0 ? str_(r[c.ref]) : '';
      if (/^OPENING/i.test(jenis)) { rep.saldo_awal++; continue; }
      if (!tgl || tgl < d.tgl) { rep.sebelum++; continue; }
      var k0 = [tgl, item, jenis.toUpperCase(), ref, qi, qo].join('|'), n = urut[k0] = (urut[k0] || 0) + 1, sid = LedgerSrc.sidik_([k0, n]);
      if (adaSidik[sid]) { rep.sudah++; continue; }
      if (ref && wmsDoc[ref]) { rep.sudah_wms++; continue; }
      baru.push({tgl: tgl, item: item, name: c.name >= 0 ? str_(r[c.name]) : '', jenis: jenis, ref: ref, qi: qi, qo: qo, sid: sid});
    }
    rep.baru = baru.length;
    rep.contoh = baru.slice(0, 15).map(function(x){ return [x.tgl, x.item, x.jenis, x.ref, x.qi ? '+' + x.qi : '-' + x.qo].join(' · '); });
    if (a.dry || !baru.length) { if (!a.dry) LedgerSrc.catat_(rep, now); return rep; }

    var tipe = function(j){ try { return (typeof typeFromJenis_ === 'function') ? typeFromJenis_(j) : null; } catch (e) { return null; } };
    var docOf = {}, items = {};
    baru.forEach(function(x){
      var base = tipe(x.jenis), arah = x.qi > 0 && !x.qo ? 'IN' : (x.qo > 0 && !x.qi ? 'OUT' : '');
      var docId = '';
      if (base && x.ref && arah) {
        var kk = base + '|' + x.ref;
        if (!docOf[kk]) {
          var did = base + '-' + x.ref, doc = Db.get('DOC', did) || Db.where('DOC', function(z){ return z.type === base && str_(z.doc_no) === x.ref; })[0] || null, isNew = false;
          if (!doc) {
            doc = Db.insert('DOC', {doc_id: did, doc_no: x.ref, type: base, doc_date: x.tgl, party: '', from_wh: base === 'IT' && arah === 'OUT' ? W : '', to_wh: base === 'IT' && arah === 'IN' ? W : '', status: 'POSTED', total_qty: 0, note: 'impor ledger GSheet', created_by: 'impor', created_at: now}, {noValidate: true});
            isNew = true; rep.dok_baru++;
          }
          docOf[kk] = {doc: doc, isNew: isNew};
        }
        var dd = docOf[kk]; docId = dd.doc.doc_id;
        if (dd.isNew) { Db.insert('DOC_LINE', {doc_id: docId, item: x.item, qty: x.qi + x.qo}, {noValidate: true}); Db.update('DOC', dd.doc, {total_qty: num_(dd.doc.total_qty) + x.qi + x.qo}); }
      }
      if (!items[x.item]) { items[x.item] = 1; try { if (!Db.get('ITEM', x.item)) { Db.insert('ITEM', {code: x.item, name: x.name, uom: ''}); rep.item_baru++; } } catch (e) {} }
      Db.insert('LEDGER', {led_date: x.tgl, doc_id: docId, doc_no: x.ref, type: base || 'LAIN', item: x.item, qty_in: x.qi, qty_out: x.qo, ref: x.ref, note: ('impor: ' + x.jenis).slice(0, 120) + ' #' + x.sid, by: 'impor', at: now}, {noValidate: true});
    });
    LedgerSrc.catat_(rep, now);
    return rep;
  },
  catat_: function(rep, now){
    try { Cfg.set('LEDGER_SRC_LAST_' + rep.wh, JSON.stringify({at: now, baru: rep.baru, sudah: rep.sudah, sudah_wms: rep.sudah_wms, sebelum: rep.sebelum, dok_baru: rep.dok_baru, dari: rep.dari})); } catch (e) {}
  }
};

/** ===== Pendaftaran mandiri ===== */
(function(){
  try {
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG && !EXTRA_CONFIG.some(function(x){ return x[0] === 'LEDGER_SRC_TAB'; }))
      EXTRA_CONFIG.push(['LEDGER_SRC_TAB', 'WMS_Stock_Ledger', 'Nama tab ledger di sheet sumber (link per gudang di LEDGER_SRC_<KODE>)']);
  } catch (e) {}
  try {
    if (API) {
      if (!API['ledger.src']) API['ledger.src'] = {p: 'ledger', fn: function(){ return LedgerSrc.info(); }};
      if (!API['ledger.srcSet']) API['ledger.srcSet'] = {w: 1, p: 'koreksi', fn: function(a){ return LedgerSrc.set(a); }};
      if (!API['ledger.srcSync']) API['ledger.srcSync'] = {w: 1, p: 'koreksi', fn: function(a){ return LedgerSrc.sync(a); }};
      if (!API['ledger.srcPasang']) API['ledger.srcPasang'] = {w: 1, p: 'koreksi', fn: function(){ return ledgerSrcPasang(); }};
    }
  } catch (e) {}
})();

/** trigger per jam: semua gudang yang punya LEDGER_SRC_<KODE> */
function ledgerSrcSync(){
  try { resetState_(); } catch (e) {}
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) return {ok: false, why: 'sibuk'};
  var out = {};
  try {
    var whs = []; try { whs = Wh.rows_().map(function(w){ return str_(w.code).toUpperCase(); }); } catch (e) { whs = [WH]; }
    whs.forEach(function(w){
      if (!LedgerSrc.src_(w)) return;
      try { out[w] = (w === String(WH).toUpperCase()) ? LedgerSrc.sync({}) : Wh.with(w, function(){ return LedgerSrc.sync({}); }); Db.flush(); }
      catch (e) { try { Db.discard(); } catch (x) {} out[w] = 'gagal: ' + e.message; try { Cfg.set('LEDGER_SRC_LAST_' + w, JSON.stringify({at: nowStr_(), error: String(e.message).slice(0, 200)})); Db.flush(); } catch (x) {} }
    });
    return {ok: true, hasil: out};
  } finally { try { lock.releaseLock(); } catch (x) {} }
}
function ledgerSrcPasang(){
  var ada = ScriptApp.getProjectTriggers().filter(function(t){ return t.getHandlerFunction() === 'ledgerSrcSync'; });
  if (ada.length === 1) return 'ledgerSrcSync: sudah terpasang (tiap 1 jam)';
  ada.forEach(function(t){ ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('ledgerSrcSync').timeBased().everyHours(1).create();
  return 'ledgerSrcSync: dipasang tiap 1 jam';
}
