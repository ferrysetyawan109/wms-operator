/** ItPack.gs - IT keluar (GI) ikut masuk Checking & Packing, persis seperti DO.
 *  Alasannya: barang IT juga dipilih, dicek dan dipacking orang yang sama, cuma tujuannya gudang lain,
 *  bukan customer. Sebelum ini IT keluar tidak pernah muncul di antrean, jadi tidak ada catatan siapa
 *  yang packing, berapa koli, dan tidak ada foto.
 *  Berdiri sendiri: Core.gs / Api.gs tidak diubah. Letakkan DI BAWAH Core.gs dan Api.gs.
 *
 *  Arah stok tidak diubah sama sekali: IT keluar sudah mengurangi ledger saat GI disimpan, IT masuk
 *  menambah saat gudang tujuan menekan Terima. Checking & Packing di sini murni catatan langkah kerja,
 *  sama seperti pada DO.
 */
var ItPack = {
  on_: function(){ var v = str_(Cfg.get('IT_PACK')); return v === '' || v.toUpperCase() === 'Y'; },
  /** IT lama sebelum tanggal ini tidak ikut antrean / riwayat packing (cutover) */
  dari_: function(){ var d = normDate_(Cfg.get('IT_PACK_DARI')); return d || '2026-11-01'; },

  /** IT yang KELUAR dari gudang ini (bukan IT masuk dari gudang lain) */
  keluar_: function(d){
    if (!d || d.type !== 'IT' || d.status === 'VOID') return false;
    var f = str_(d.from_wh).toUpperCase(), t = str_(d.to_wh).toUpperCase(), w = String(WH).toUpperCase();
    if (t === w && f !== w) return false;          /* ini IT masuk, bukan urusan packing kita */
    return f === w || f === '';
  },
  doc_: function(id){
    var d = Db.get('DOC', str_(id));
    if (!ItPack.keluar_(d)) return null;
    return normDate_(d.doc_date) < ItPack.dari_() ? null : d;
  },

  /** jalankan fungsi bawaan dengan dokumen IT ini dianggap DO sebentar, supaya
   *  Track.add / finish / detail bisa dipakai apa adanya tanpa menyalin logikanya
   *  (foto, koli, selisih, riwayat). Tipe dikembalikan sebelum data ditulis ke sheet. */
  asDo_: function(id, fn){
    var d = ItPack.doc_(id);
    if (!d) return fn();
    var t0 = d.type;
    d.type = 'DO';
    try { return fn(); } finally { d.type = t0; }
  },

  label_: function(d){ return 'IT ke ' + (str_(d.to_wh) || str_(d.tujuan) || str_(d.party) || '-'); },

  /** baris antrean untuk IT keluar yang belum dipacking, bentuknya sama dengan baris DO */
  antrean_: function(q){
    var by = groupBy_(Db.all('TRACK'), function(t){ return t.doc_id; });
    var lines = groupBy_(Db.all('DOC_LINE'), function(l){ return l.doc_id; });
    var out = [];
    Db.all('DOC').forEach(function(d){
      if (!ItPack.keluar_(d)) return;
      if (normDate_(d.doc_date) < ItPack.dari_()) return;
      if (d.status === 'DITERIMA' || d.status === 'DO_BALIK') return;
      var s = Track.steps_(d.doc_id, by[d.doc_id]); if (s.PACK) return;
      var next = !s.PICK_MULAI ? 'PICK_MULAI' : !s.PICK_SELESAI ? 'PICK_SELESAI' : 'PACK';
      out.push({doc_id: d.doc_id, doc_no: d.doc_no, party: ItPack.label_(d), so_no: '', it: true, to_wh: str_(d.to_wh),
        total_qty: num_(d.total_qty), doc_date: d.doc_date, next: next,
        mine: !!(s.PICK_MULAI && s.PICK_MULAI.by === who_()), picker: s.PICK_MULAI ? nameOf_(s.PICK_MULAI.by) : '',
        items: (lines[d.doc_id] || []).map(function(l){ return {item: l.item, name: So.nameOf(l.item), uom: So.uomOf_(l.item), qty: num_(l.qty)}; })});
    });
    var k = str_(q).toLowerCase();
    if (k.length >= 3) out = out.filter(function(t){ return (t.doc_no + ' ' + t.party + ' ' + t.items.map(function(i){ return i.item + ' ' + i.name; }).join(' ')).toLowerCase().indexOf(k) >= 0; });
    return out;
  },

  /** baris riwayat untuk IT keluar, bentuknya sama dengan baris DO di track.list */
  riwayat_: function(a){
    a = a || {}; var q = str_(a.q).toLowerCase(), by = groupBy_(Db.all('TRACK'), function(t){ return t.doc_id; }), out = [];
    Db.all('DOC').forEach(function(d){
      if (!ItPack.keluar_(d)) return;
      if (normDate_(d.doc_date) < ItPack.dari_()) return;
      if (a.from && d.doc_date < normDate_(a.from)) return;
      if (q && (d.doc_no + ' ' + ItPack.label_(d)).toLowerCase().indexOf(q) < 0) return;
      var s = Track.steps_(d.doc_id, by[d.doc_id]);
      out.push({doc_id: d.doc_id, doc_no: d.doc_no, party: ItPack.label_(d), so_no: '', it: true,
        total_qty: num_(d.total_qty), status: d.status, carrier: '', doc_date: d.doc_date,
        dots: [!!s.LEDGER, !!s.PICK_SELESAI, !!s.CHECK, !!s.PACK, d.status === 'DITERIMA']});
    });
    return out;
  }
};

/** ===== Pendaftaran mandiri ===== */
(function(){
  try {
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG && !EXTRA_CONFIG.some(function(x){ return x[0] === 'IT_PACK'; }))
      EXTRA_CONFIG.push(['IT_PACK', 'Y', 'IT keluar (GI) ikut masuk antrean Checking & Packing seperti DO']);
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG && !EXTRA_CONFIG.some(function(x){ return x[0] === 'IT_PACK_DARI'; }))
      EXTRA_CONFIG.push(['IT_PACK_DARI', '2026-11-01', 'IT keluar sebelum tanggal ini tidak ikut Checking & Packing (data lama)']);
  } catch (e) {}

  /* antrean Checking & Packing: tambahkan IT keluar */
  try {
    var tt = API && API['track.tasks'];
    if (tt && !tt.fn.__it) {
      var f0 = tt.fn;
      tt.fn = function(a){
        var rows = f0(a) || [];
        try {
          if (!ItPack.on_()) return rows;
          var add = ItPack.antrean_((a || {}).q);
          if (!add.length) return rows;
          var all = rows.concat(add);
          all.sort(function(x, y){ return (x.doc_date + x.doc_no) < (y.doc_date + y.doc_no) ? 1 : -1; });
          all = all.slice(0, 400);
          if (a && a.order === 'asc') all.reverse();
          return all;
        } catch (e) { return rows; }
      };
      tt.fn.__it = 1;
    }
  } catch (e) {}

  /* riwayat Checking & Packing */
  try {
    var tl = API && API['track.list'];
    if (tl && !tl.fn.__it) {
      var g0 = tl.fn;
      tl.fn = function(a){
        var r = g0(a) || {rows: [], total: 0};
        try {
          if (!ItPack.on_()) return r;
          var add = ItPack.riwayat_(a);
          if (!add.length) return r;
          var dirT = (a && a.order === 'asc') ? -1 : 1, all = (r.rows || []).concat(add);
          all.sort(function(x, y){ return (y.doc_date + y.doc_no) < (x.doc_date + x.doc_no) ? -dirT : dirT; });
          return {rows: all.slice(0, (a && a.limit) || 200), total: num_(r.total) + add.length};
        } catch (e) { return r; }
      };
      tl.fn.__it = 1;
    }
  } catch (e) {}

  /* catat langkah, selesaikan, dan buka rincian untuk dokumen IT keluar */
  ['track.add', 'track.finish', 'track.detail'].forEach(function(name){
    try {
      var api0 = API && API[name];
      if (!api0 || api0.fn.__it) return;
      var f = api0.fn;
      api0.fn = function(a){
        a = a || {};
        if (ItPack.on_() && ItPack.doc_(a.doc_id)) return ItPack.asDo_(a.doc_id, function(){ return f(a); });
        return f(a);
      };
      api0.fn.__it = 1;
    } catch (e) {}
  });
})();
