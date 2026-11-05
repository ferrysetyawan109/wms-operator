/** Antrean.gs - dua penambal untuk layar Checking & Packing. Berdiri sendiri: Core.gs / Api.gs / Index.html tidak perlu diubah
 *  (kecuali satu blok tempel kecil di Index untuk menampilkan kartunya). Letakkan DI BAWAH Core.gs dan Api.gs.
 *
 *  1. DO tanpa baris item (sisa impor) tidak lagi memenuhi antrean. Dipisah ke daftar "perlu dicek" supaya tetap kelihatan.
 *  2. SO yang sudah divalidasi READY / PARTIAL tapi belum dibuatkan DO ikut ditampilkan, supaya pekerjaan itu tidak menggantung.
 */
var Antrean = {
  LIMIT: 60,
  /** doc_id -> jumlah baris item */
  nLine_: function(){
    var n = {}; Db.all('DOC_LINE').forEach(function(l){ n[l.doc_id] = (n[l.doc_id] || 0) + 1; }); return n;
  },
  /** DO BARU tanpa baris item sama sekali (tidak bisa dipick / dipack) */
  kosong_: function(){
    var n = Antrean.nLine_(), out = [];
    Db.where('DOC', function(d){ return d.type === 'DO' && d.status === 'BARU'; }).forEach(function(d){
      if (n[d.doc_id]) return;
      out.push({doc_id: d.doc_id, doc_no: d.doc_no, doc_date: normDate_(d.doc_date), party: str_(d.party), so_no: str_(d.so_no || d.so_ref), note: str_(d.note).slice(0, 80), by: str_(d.created_by)});
    });
    out.sort(function(x, y){ return x.doc_date < y.doc_date ? -1 : 1; });
    return out;
  },
  /** SO sudah divalidasi, masih ada item READY / PARTIAL, tapi belum ada DO sama sekali */
  readyNoDo_: function(){
    var punyaDo = {};
    Db.where('DOC', function(d){ return d.type === 'DO' && d.status !== 'VOID'; }).forEach(function(d){
      var k = str_(d.so_no) || str_(d.so_ref); if (k) punyaDo[k] = 1;
    });
    var lines = {};
    Db.all('SO_LINE').forEach(function(l){
      var st = String(l.line_status || '').toUpperCase(); if (st !== 'READY' && st !== 'PARTIAL') return;
      var a = lines[l.so_no] = lines[l.so_no] || {n: 0, qty: 0, partial: 0, items: []};
      a.n++; a.qty = round_(a.qty + num_(l.qty)); if (st === 'PARTIAL') a.partial++;
      if (a.items.length < 4) a.items.push(l.item);
    });
    var today = todayStr_(), out = [];
    Db.where('SO', function(s){ return s.status === 'OPEN' && s.validated && !punyaDo[s.so_no] && lines[s.so_no]; }).forEach(function(s){
      var a = lines[s.so_no], sejak = normDate_(String(s.validated_at || '').slice(0, 10)) || normDate_(s.so_date);
      out.push({so_no: s.so_no, customer: str_(s.customer), sales: str_(s.sales), so_date: normDate_(s.so_date), validated_at: str_(s.validated_at),
        umur: sejak ? Math.max(daysBetween_(sejak, today), 0) : 0, hold: !!s.hold, hold_note: str_(s.hold_note), n_item: a.n, qty: a.qty, partial: a.partial, items: a.items});
    });
    out.sort(function(x, y){ return y.umur - x.umur || (x.so_no < y.so_no ? -1 : 1); });
    return out;
  },
  /** dipakai layar Checking & Packing (kartu "Perlu perhatian") */
  pending: function(a){
    need_('track'); a = a || {};
    var k = Antrean.kosong_(), r = Antrean.readyNoDo_();
    return {kosong: k.slice(0, Antrean.LIMIT), ready: r.slice(0, Antrean.LIMIT), n_kosong: k.length, n_ready: r.length, wh: WH, can_do: can_('doin') || can_('doc')};
  }
};

/** ===== Pendaftaran mandiri ===== */
(function(){
  try {
    // DO tanpa baris item dikeluarkan dari antrean kerja (tetap tampil di kartu "Perlu perhatian")
    var tt = API && API['track.tasks'];
    if (tt && !tt.fn.__antrean) {
      var f0 = tt.fn;
      tt.fn = function(a){
        var out = f0(a);
        try {
          if (Object.prototype.toString.call(out) === '[object Array]') {
            var n = Antrean.nLine_();
            out = out.filter(function(t){ return n[t.doc_id] > 0; });
          }
        } catch (e) {}
        return out;
      };
      tt.fn.__antrean = 1;
    }
  } catch (e) {}
  try {
    // Validasi SO / Monitoring SO: naikkan batas baris supaya tidak ada SO yang tertinggal di layar.
    // Layar mengirim limit 150; di gudang dengan ratusan SO terbuka sisanya tidak ikut tampil dan tidak ada tombol halaman berikutnya.
    var sl = API && API['so.list'];
    if (sl && !sl.fn.__antrean) {
      var g0 = sl.fn, MIN = 500;
      sl.fn = function(a){ a = a || {}; if (!(num_(a.limit) >= MIN)) a = Object.assign({}, a, {limit: MIN}); return g0(a); };
      sl.fn.__antrean = 1;
    }
  } catch (e) {}
  try { if (API && !API['trk.pending']) API['trk.pending'] = {p: 'track', fn: function(a){ return Antrean.pending(a); }}; } catch (e) {}
})();
