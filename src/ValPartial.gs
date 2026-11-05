/** ValPartial.gs - validasi SO: hasil tetap tiga (READY / PARTIAL / HOLD), tapi PARTIAL sekarang menyimpan
 *  BERAPA yang siap dan APA alasannya. Berdiri sendiri: Core.gs / Api.gs tidak diubah.
 *  Letakkan DI BAWAH Core.gs dan Api.gs.
 *
 *  - Qty siap disimpan di tabel baru SO_VAL (tidak mengubah kolom SO_LINE yang sudah ada).
 *  - Catatan baris ditulis "Siap N dari M · <alasan>" supaya angkanya ikut terlihat di semua layar lama.
 *  - Saat DO dibuat, baris PARTIAL dibatasi qty siap itu (selain batas stok tersedia yang sudah ada).
 */
var ValPartial = {
  TAB: 'SO_VAL',
  ensure_: function(){ try { God.ensure_([ValPartial.TAB]); } catch (e) {} },
  /** line_id -> {qty, note} */
  map_: function(soNo){
    ValPartial.ensure_(); var m = {};
    Db.where(ValPartial.TAB, function(v){ return !soNo || v.so_no === soNo; }).forEach(function(v){ m[v.line_id] = v; });
    return m;
  },
  /** simpan qty siap untuk baris PARTIAL; baris lain dihapus catatannya */
  set_: function(soNo, lineId, item, qty, note){
    ValPartial.ensure_();
    var old = Db.where(ValPartial.TAB, function(v){ return v.line_id === lineId; });
    old.forEach(function(v){ Db.remove(ValPartial.TAB, v); });
    if (!(qty > 0)) return null;
    return Db.insert(ValPartial.TAB, {so_no: soNo, line_id: lineId, item: item, qty_ready: round_(qty), note: str_(note).slice(0, 160), by: who_(), at: nowStr_()});
  },
  /** batas qty DO untuk satu baris SO: qty siap hasil validasi bila ada */
  cap_: function(lineId){
    var v = Db.where(ValPartial.TAB, function(x){ return x.line_id === lineId; })[0];
    return v ? round_(num_(v.qty_ready)) : null;
  }
};

/** ===== Pendaftaran mandiri ===== */
(function(){
  var NAME = 'SO_VAL', PK = 'val_id';
  var SPEC = 'val_id:id, so_no:text*, line_id:text*, item:text*, qty_ready:num, note:text, by:text, at:datetime';
  function col_(sp){
    var s = sp.trim(), req = false;
    if (s.charAt(s.length - 1) === '*') { req = true; s = s.slice(0, -1); }
    var i = s.indexOf(':'), c = {name: s.slice(0, i), req: req}, t = s.slice(i + 1), m = t.match(/^enum\((.*)\)$/);
    if (m) { c.type = 'enum'; c.values = m[1].split('|'); } else c.type = t;
    return c;
  }
  try {
    if (!ID_FORMAT[NAME]) ID_FORMAT[NAME] = ['SV', 6];
    if (!TABLE_DEFS.some(function(x){ return x[0] === NAME; })) TABLE_DEFS.push([NAME, PK, SPEC]);
    if (!SCHEMA[NAME]) {
      var cols = SPEC.split(',').map(col_);
      SCHEMA[NAME] = {name: NAME, pk: PK, cols: cols, colNames: cols.map(function(c){ return c.name; }), colMap: cols.reduce(function(a, c){ a[c.name] = c; return a; }, {})};
    }
    try { Peng.lazy_ = Peng.lazy_ || []; if (Peng.lazy_.indexOf(NAME) < 0) Peng.lazy_.push(NAME); } catch (e) {}
  } catch (e) {}

  /* simpan qty siap saat validasi per item */
  try {
    var vl = API && API['so.validateLines'];
    if (vl && !vl.fn.__val) {
      var f0 = vl.fn;
      vl.fn = function(a){
        a = a || {}; var soNo = str_(a.so_no), lines = Array.isArray(a.lines) ? a.lines : [];
        var ls = {}; Db.where('SO_LINE', function(l){ return l.so_no === soNo; }).forEach(function(l){ ls[l.line_id] = l; });
        var calc = null; try { calc = So.calc()[soNo]; } catch (e) {}
        var sisaOf = {}; if (calc) calc.lines.forEach(function(l){ sisaOf[l.line_id] = num_(l.sisa); });
        var kirim = lines.map(function(x){
          var r = String(x.result || '').toUpperCase(), id = str_(x.line_id), l = ls[id], note = str_(x.note);
          if (r !== 'PARTIAL' || !l) return {line_id: id, result: r, note: note};
          var sisa = sisaOf[id] !== undefined ? sisaOf[id] : num_(l.qty), q = round_(num_(x.qty));
          assert_(q > 0, l.item + ': PARTIAL harus diisi berapa yang siap (lebih dari 0)');
          assert_(q < sisa + 1e-9, l.item + ': qty siap ' + q + ' tidak boleh lebih dari sisa ' + sisa + '. Kalau semuanya siap, pilih READY');
          if (Math.abs(q - sisa) < 1e-9) return {line_id: id, result: 'READY', note: note};
          assert_(note, l.item + ': PARTIAL wajib diisi alasannya');
          return {line_id: id, result: r, note: 'Siap ' + q + ' dari ' + sisa + ' · ' + note, _q: q, _item: l.item};
        });
        var res = f0({so_no: soNo, lines: kirim.map(function(x){ return {line_id: x.line_id, result: x.result, note: x.note}; })});
        kirim.forEach(function(x){ ValPartial.set_(soNo, x.line_id, x._item || '', x.result === 'PARTIAL' ? x._q : 0, x.note); });
        return res;
      };
      vl.fn.__val = 1;
    }
  } catch (e) {}

  /* batasi qty DO baris PARTIAL ke qty siap hasil validasi */
  try {
    var ds = API && API['doc.save'];
    if (ds && !ds.fn.__val) {
      var g0 = ds.fn;
      ds.fn = function(a){
        try {
          a = a || {};
          if (str_(a.type) === 'DO' && str_(a.so_no)) {
            var c = So.calc()[str_(a.so_no)];
            if (c) {
              var want = {}; parseLines_(a.lines).forEach(function(l){ want[l.item] = round_((want[l.item] || 0) + num_(l.qty)); });
              c.lines.forEach(function(l){
                if (l.closed || l.lstat !== 'PARTIAL' || want[l.item] === undefined) return;
                var cap = ValPartial.cap_(l.line_id);
                if (cap !== null && want[l.item] > cap + 1e-9)
                  assert_(false, l.item + ': hasil validasi PARTIAL hanya ' + cap + ' yang siap, jadi DO maksimal ' + cap + ' (diminta ' + want[l.item] + '). Sisanya tetap di SO.');
              });
            }
          }
        } catch (e) { if (e && e.message && e.message.indexOf('hasil validasi PARTIAL') >= 0) throw e; }
        return g0(a);
      };
      ds.fn.__val = 1;
    }
  } catch (e) {}

  /* kirim qty siap ke layar (dipakai form validasi untuk mengisi ulang angkanya) */
  try { if (API && !API['so.valQty']) API['so.valQty'] = {p: 'so', fn: function(a){
    var m = ValPartial.map_(str_((a || {}).so_no)), o = {};
    Object.keys(m).forEach(function(k){ o[k] = {qty: num_(m[k].qty_ready), note: str_(m[k].note)}; });
    return o;
  }}; } catch (e) {}
})();
