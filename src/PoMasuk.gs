/** PoMasuk.gs - akses BACA untuk purchasing: barang masuk semua gudang WMS dan GIR Report (permintaan ke Jakarta).
 *  Purchasing tidak diberi izin GIR / Monitoring GIR (izin itu juga membuka tombol tulis: impor, ubah status,
 *  tutup GIR). Di sini mereka hanya bisa melihat, lewat tab "Barang masuk" di Monitoring PO.
 *   - pur.masuk : dokumen masuk (GIR / IT masuk / Return) dari setiap gudang WMS, dengan No PO yang tersambung.
 *   - pur.girq  : GIR Report gudang yang memakainya (config GIRQ_WH), dibuka read-only.
 *  Tidak menulis apa pun. Letakkan DI BAWAH PoMon.gs dan GirRep.gs.
 */
var PoMasuk = {
  JENIS: {GR: 'GIR', IT: 'IT masuk', RETURN: 'Return'},
  CACHE_DETIK: 300,

  /** dokumen masuk satu gudang (dibaca di gudang itu) */
  baca_: function(code, dari, sampai){
    var docs = Db.all('DOC').filter(function(d){
      if (d.status === 'VOID') return false;
      var masuk = d.type === 'GR' || d.type === 'RETURN' || (d.type === 'IT' && str_(d.to_wh).toUpperCase() === code);
      if (!masuk) return false;
      var t = normDate_(d.doc_date) || String(d.created_at || '').slice(0, 10);
      return t >= dari && t <= sampai;
    });
    var ids = {}; docs.forEach(function(d){ ids[d.doc_id] = []; });
    Db.all('DOC_LINE').forEach(function(l){ if (ids[l.doc_id]) ids[l.doc_id].push({item: str_(l.item), qty: num_(l.qty)}); });
    var nm = {}; try { Db.all('ITEM').forEach(function(i){ nm[i.code] = i.name; }); } catch (e) {}
    return docs.map(function(d){
      var ls = ids[d.doc_id] || [];
      return {wh: code, doc_id: d.doc_id, doc_no: str_(d.doc_no), type: d.type, jenis: PoMasuk.JENIS[d.type] || d.type,
        tgl: normDate_(d.doc_date) || String(d.created_at || '').slice(0, 10), party: str_(d.party), from_wh: str_(d.from_wh), status: str_(d.status),
        qty: round_(ls.reduce(function(s, l){ return s + l.qty; }, 0)), n_item: ls.length, note: str_(d.note).slice(0, 120),
        items: ls.slice(0, 12).map(function(l){ return {item: l.item, name: nm[l.item] || '', qty: l.qty}; })};
    });
  },
  /** satu gudang, dengan cache singkat supaya membuka tab tidak membuka spreadsheet gudang lain tiap kali */
  gudang_: function(code, dari, sampai){
    var key = 'PMASUK|' + code + '|' + dari + '|' + sampai, cache = null, hit = null;
    try { cache = CacheService.getScriptCache(); hit = cache.get(key); } catch (e) { cache = null; }
    if (hit) { try { return JSON.parse(hit); } catch (e) {} }
    var rows = [];
    try { rows = code === String(WH).toUpperCase() ? PoMasuk.baca_(code, dari, sampai) : Wh.with(code, function(){ return PoMasuk.baca_(code, dari, sampai); }); }
    catch (e) { return {err: String(e && e.message || e).slice(0, 160), rows: []}; }
    var out = {rows: rows};
    try { if (cache) { var s = JSON.stringify(out); if (s.length < 95000) cache.put(key, s, PoMasuk.CACHE_DETIK); } } catch (e) {}
    return out;
  },

  /** a: {dari, sampai, wh, q, po: 'ada'|'tanpa'|'', jenis: 'GR'|'IT'|'RETURN'|''} */
  masuk: function(a){
    need_('pomon'); a = a || {};
    var today = todayStr_(), sampai = normDate_(a.sampai) || today, dari = normDate_(a.dari) || addDays_(sampai, -13);
    assert_(dari <= sampai, 'Tanggal awal lebih besar dari tanggal akhir');
    assert_(daysBetween_(dari, sampai) <= 92, 'Rentang maksimal 3 bulan. Persempit tanggalnya.');
    var whs = PoMon.whs_().map(function(w){ return w.code; }), pilih = str_(a.wh).toUpperCase();
    if (pilih) { assert_(whs.indexOf(pilih) >= 0, 'Gudang ' + pilih + ' bukan gudang WMS'); whs = [pilih]; }
    /* No PO yang tersambung: dari PO_RCV (tabel hub, semua gudang) */
    var po = {};
    Db.all('PO_RCV').forEach(function(r){ var k = str_(r.wh).toUpperCase() + '|' + str_(r.doc_no); (po[k] = po[k] || {})[str_(r.po_no)] = 1; });
    var rows = [], gagal = [], per = {};
    whs.forEach(function(code){
      var g = PoMasuk.gudang_(code, dari, sampai);
      if (g.err) gagal.push(code + ': ' + g.err);
      per[code] = 0;
      (g.rows || []).forEach(function(r){ r.po = Object.keys(po[code + '|' + r.doc_no] || {}); rows.push(r); per[code]++; });
    });
    var q = str_(a.q).toLowerCase(), pf = str_(a.po), jn = str_(a.jenis).toUpperCase();
    var all = rows.filter(function(r){
      if (pf === 'ada' && !r.po.length) return false;
      if (pf === 'tanpa' && r.po.length) return false;
      if (jn && r.type !== jn) return false;
      if (q && [r.doc_no, r.party, r.from_wh, r.note, r.po.join(' '), r.items.map(function(i){ return i.item + ' ' + i.name; }).join(' ')].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function(x, y){ return (y.tgl + y.doc_no) < (x.tgl + x.doc_no) ? -1 : 1; });
    var ring = {dok: all.length, tanpa_po: all.filter(function(r){ return !r.po.length && r.type === 'GR'; }).length,
      qty: round_(all.reduce(function(s, r){ return s + r.qty; }, 0))};
    return {rows: all.slice(0, 400), total: all.length, dari: dari, sampai: sampai, per_wh: per, ringkas: ring, gagal: gagal, whs: PoMon.whs_()};
  },

  /** GIR Report read-only. a: {mode: 'open'|'telat'|'selesai'|'all', q} */
  girq: function(a){
    need_('pomon'); a = a || {};
    if (typeof GirRep === 'undefined') return {aktif: false, pesan: 'GIR Report belum terpasang'};
    var kode = String(Cfg.get('GIRQ_WH') || '').toUpperCase().split(/[,\s]+/).filter(String);
    if (!kode.length) return {aktif: false, pesan: 'GIR Report belum diaktifkan di gudang mana pun (config GIRQ_WH)'};
    var code = kode.indexOf(String(WH).toUpperCase()) >= 0 ? String(WH).toUpperCase() : kode[0];
    var jalan = function(){
      var e0 = CTX.elev; CTX.elev = 'girmon';                    /* hanya untuk membaca; fungsi tulis GIR Report tetap tertutup */
      try { return GirRep.list({mode: a.mode, q: a.q}); } finally { CTX.elev = e0; }
    };
    var r = code === String(WH).toUpperCase() ? jalan() : Wh.with(code, jalan);
    /* ringkas supaya kiriman ke layar tidak berat */
    var rows = (r.rows || []).slice(0, 150).map(function(x){
      return {gir_no: x.gir_no, date: x.date, party: x.party, note: x.note, umur: x.umur, n_baris: x.n_baris, n_open: x.n_open, belum: x.belum, sebagian: x.sebagian, kirim: x.kirim,
        telat: x.telat, selesai: x.selesai, qty_req: x.qty_req, qty_gi: x.qty_gi, wms: x.wms, resi: x.resi,
        lines: (x.lines || []).slice(0, 25).map(function(l){ return {item: l.item, name: l.name, uom: l.uom, qty_req: l.qty_req, qty_gi: l.qty_gi, wms: l.wms, st: l.st, resi: l.resi}; })};
    });
    return {aktif: true, wh: code, mode: r.mode, ringkas: r.ringkas, sla: r.sla, rows: rows, total: r.total, items: (r.items || []).slice(0, 60)};
  }
};

(function(){
  try {
    if (API && !API['pur.masuk']) API['pur.masuk'] = {p: 'pomon', fn: function(a){ return PoMasuk.masuk(a); }};
    if (API && !API['pur.girq']) API['pur.girq'] = {p: 'pomon', fn: function(a){ return PoMasuk.girq(a); }};
  } catch (e) {}
})();
