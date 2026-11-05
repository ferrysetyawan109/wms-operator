/** PubPo.gs - halaman tracking umum (PublicPage) dari PO jadi sampai barang diterima customer, satu garis.
 *
 *  Sebelumnya halaman umum hanya mulai dari SO (order masuk -> diterima). Barang yang harus dibeli dulu
 *  (PR -> PO ke supplier -> dikirim ke gudang -> tiba) tidak kelihatan, jadi customer / sales hanya melihat
 *  "Order masuk" berhari-hari tanpa kabar. File ini menyambungkan data Monitoring PO ke hasil tracking umum.
 *
 *  Yang ditambahkan ke tiap hasil (field `pg`, `steps`):
 *   - tahap pengadaan: PO dibuat -> menuju gudang -> tiba di gudang, dengan estimasi minggu tiba;
 *   - garis waktu bertanggal per tahap (hanya bila yang dicari nomor persis, sama seperti foto bukti terima);
 *   - pencarian juga bisa pakai No PO beli / No PR (bukan hanya PO customer, SO, DO, customer).
 *  Tetap TIDAK ditampilkan: nama supplier, harga, qty, catatan internal purchasing, alasan DO tertahan, status bayar.
 *
 *  Berdiri sendiri: file yang berisi Pub (tracking umum), Core.gs dan PoMon.gs tidak diubah.
 *  Letakkan DI BAWAH file yang berisi `var Pub` dan DI BAWAH PoMon.gs.
 *  Tambahan: foto checking barang + foto packing + bukti terima ikut tampil (hanya bila yang dicari nomor PO/SO/DO
 *  persis, maksimal 4 dokumen per pencarian), dan cara kirim (kurir WH / ekspedisi + no resi).
 */
var PubPo = {
  MAKS_SO: 6,
  /** tahap umum, urut. key dipakai halaman untuk ikon / warna */
  ALUR_PO: [['order', 'Order diterima'], ['po', 'Pengadaan barang'], ['jalan', 'Menuju gudang'], ['tiba', 'Tiba di gudang'],
            ['siap', 'Disiapkan'], ['siapkirim', 'Siap kirim'], ['kirim', 'Dikirim'], ['terima', 'Diterima']],
  ALUR: [['order', 'Order diterima'], ['valid', 'Divalidasi'], ['siap', 'Disiapkan'], ['siapkirim', 'Siap kirim'], ['kirim', 'Dikirim'], ['terima', 'Diterima']],

  /** status purchasing -> kalimat untuk orang luar (tanpa nama supplier / kendala internal) */
  kata_: function(p){
    if (p.full || p.sap_closed) return 'Barang sudah tiba di gudang';
    if (p.rcv > 0) return 'Sebagian barang sudah tiba di gudang';
    var s = p.upd ? p.upd.status : '';
    if (s === 'DIKIRIM' || s === 'SELLER') return 'Barang dalam perjalanan ke gudang';
    if (s === 'WHS_JKT' || s === 'ALOKASI' || s === 'WH_ALOKASI' || s === 'WH_SIAP') return 'Barang disiapkan di gudang pusat untuk dikirim';
    if (s === 'SIAP') return 'Barang siap dikirim dari supplier';
    if (s === 'PRODUKSI') return 'Barang sedang diproduksi supplier';
    if (s === 'TERTUNDA') return 'Pengadaan tertunda, tim kami sedang konfirmasi ulang';
    if (s === 'ORDER') return 'Barang sudah dipesan';
    return 'Barang sedang dipesan ke supplier';
  },
  eta_: function(p){
    if (p.full || p.sap_closed || !p.upd) return '';
    if (p.upd.est_from && p.upd.est_to) return PubPo.dm_(p.upd.est_from) + ' – ' + PubPo.dm_(p.upd.est_to);
    return p.eta ? PubPo.dm_(p.eta) : '';
  },
  dm_: function(d){
    d = normDate_(d); if (!d) return '';
    var b = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'], p = d.split('-');
    return Number(p[2]) + ' ' + b[Number(p[1]) - 1];
  },

  /** so_no -> ringkasan pengadaan semua PO beli SO itu (yang tidak dibatalkan) */
  peta_: function(soList){
    var want = {}, any = false;
    soList.forEach(function(s){ s = PoMon.no_(s); if (s) { want[s] = 1; any = true; } });
    if (!any) return {};
    var ada = {}, hit = false;
    Db.all('PO_LINE').forEach(function(l){ var s = PoMon.no_(l.so_no); if (want[s] && l.po_no && l.canceled !== 'Y') { ada[s] = 1; hit = true; } });
    if (!hit) return {};
    var rc = {}; try { rc = PoMon.rcvMap_().rows || {}; } catch (e) {}
    var out = {};
    PoMon.build_().forEach(function(p){
      var s = PoMon.no_(p.so_no); if (!ada[s] || p.canceled) return;
      var o = out[s] = out[s] || {n: 0, selesai: 0, list: []};
      o.n++; if (p.full || p.sap_closed) o.selesai++;
      var kirimAt = '', poAt = p.po_date;
      (p._ups || []).forEach(function(u){ if ((u.status === 'DIKIRIM' || u.status === 'SELLER') && (!kirimAt || String(u.at || u.upd_date) < kirimAt)) kirimAt = String(u.at || u.upd_date); });
      var tibaAt = ''; (rc[p.po_no] || []).forEach(function(r){ if (!tibaAt || String(r.at) < tibaAt) tibaAt = String(r.at); });
      o.list.push({stage: p.stage, full: p.full || p.sap_closed, rcv: p.rcv > 0, kata: PubPo.kata_(p), eta: PubPo.eta_(p),
        tunda: !!(p.upd && p.upd.status === 'TERTUNDA'), lewat: !!p.lewat, po_at: poAt, kirim_at: kirimAt, tiba_at: tibaAt});
    });
    Object.keys(out).forEach(function(s){
      var o = out[s], buka = o.list.filter(function(x){ return !x.full; });
      /* yang paling lambat menentukan posisi */
      var lambat = buka.slice().sort(function(a, b){ return a.stage - b.stage; })[0] || null;
      var min = function(k){ var v = ''; o.list.forEach(function(x){ if (x[k] && (!v || x[k] < v)) v = x[k]; }); return v; };
      var max = function(k){ var v = ''; o.list.forEach(function(x){ if (x[k] && x[k] > v) v = x[k]; }); return v; };
      o.semua_tiba = !buka.length;
      o.sebagian = buka.length > 0 && o.list.some(function(x){ return x.full || x.rcv; });
      o.tahap = o.semua_tiba ? 3 : (lambat && lambat.stage >= 5 ? 2 : 1);   /* index di ALUR_PO: 1 pengadaan, 2 menuju gudang, 3 tiba */
      o.kata = o.semua_tiba ? 'Semua barang sudah tiba di gudang' : (o.sebagian ? 'Sebagian barang sudah tiba, sisanya: ' + lambat.kata.charAt(0).toLowerCase() + lambat.kata.slice(1) : lambat.kata);
      o.eta = lambat ? lambat.eta : '';
      o.tunda = !!(lambat && lambat.tunda);
      o.at = {po: min('po_at'), jalan: min('kirim_at'), tiba: o.semua_tiba ? max('tiba_at') : ''};
      delete o.list;
    });
    return out;
  },

  /** garis waktu bertanggal dari Resi (hanya label + jam, tanpa nama petugas) */
  /** id file Drive dari URL foto WMS (sama seperti Pub.proof_) */
  fid_: function(u){ var m = /drive\.google\.com\/(?:uc\?[^ ]*?id=|file\/d\/|thumbnail\?id=)([A-Za-z0-9_-]{10,})/.exec(String(u || '')); return m ? m[1] : ''; },

  /** rincian satu DO: waktu per tahap, foto (checking / packing / bukti terima), dan cara kirim */
  rinci_: function(docId){
    var at = {}, foto = {}, kirim = null;
    try {
      var det = docId ? Resi.detail({doc_id: docId}) : null; if (!det) return {at: at, foto: foto, kirim: kirim};
      var KEY = ['order', 'valid', 'siap', 'siap', 'siap', 'siapkirim', 'kirim', 'terima'];
      (det.steps || []).forEach(function(s, i){
        var k = KEY[Math.min(i, 7)];
        if (s.done && s.at && (!at[k] || String(s.at) < at[k])) at[k] = String(s.at);
        if (!s.done) return;
        (s.photos || []).forEach(function(u){ var id = PubPo.fid_(u); if (!id) return; foto[k] = foto[k] || []; if (foto[k].length < 6 && foto[k].indexOf(id) < 0) foto[k].push(id); });
      });
      var hd = det.head || {}, mode = String(hd.ship_mode || '').toUpperCase();
      if (!mode && hd.carrier) mode = /kurir wh|internal/i.test(String(hd.carrier)) ? 'INTERNAL' : 'EXTERNAL';
      if (mode || hd.carrier || hd.resi_no) kirim = {mode: mode || '', carrier: str_(hd.carrier), resi: str_(hd.resi_no)};
      if (det.transit_days !== null && det.transit_days !== undefined && kirim) kirim.hari = det.transit_days;
    } catch (e) {}
    return {at: at, foto: foto, kirim: kirim};
  },
  waktu_: function(x){ return PubPo.rinci_(x && x.doc_id).at; },

  /** susun tahap untuk satu baris hasil */
  rangkai_: function(row, pg, at, foto){
    var st = num_(row.stage);   /* 0 order .. 5 diterima (Pub.stage_) */
    var fp = function(k){ return (foto && foto[k]) ? foto[k] : []; };
    if (!pg) {
      return PubPo.ALUR.map(function(a, i){ return {key: a[0], label: a[1], done: i < st || (st === 5 && i === 5), now: i === st && st < 5, at: (at && at[a[0]]) || '', foto: fp(a[0])}; });
    }
    /* posisi gabungan: 0 order, 1-3 pengadaan, 4 disiapkan .. 7 diterima */
    var cur = st >= 2 ? st + 2 : (pg.semua_tiba ? 4 : pg.tahap);
    var info = {};
    if (cur === 1 || cur === 2) info[cur === 1 ? 'po' : 'jalan'] = pg.kata + (pg.eta ? ' · estimasi tiba di gudang ' + pg.eta : '');
    return PubPo.ALUR_PO.map(function(a, i){
      var t = (at && at[a[0]]) || (pg.at && pg.at[a[0]]) || '';
      if (a[0] === 'order' && !t && at && at.valid) t = at.valid;
      return {key: a[0], label: a[1], done: i < cur || (cur === 7 && i === 7), now: i === cur && cur < 7, at: i <= cur ? t : '', info: info[a[0]] || '', foto: fp(a[0])};
    });
  },

  /** peran sebuah nomor di SAP: bisa jadi nomor PR sekaligus nomor PO (deret angkanya sama) */
  peranNo_: function(q){
    var n = PoMon.no_(q), r = {no: n, pr: false, po: false, so: false};
    if (!n || !/^\d{6,}$/.test(n)) return r;
    Db.all('PO_LINE').forEach(function(l){
      if (String(l.po_no) === n) r.po = true;
      if (PoMon.no_(l.pr_no) === n) r.pr = true;
      if (PoMon.no_(l.so_no) === n) r.so = true;
    });
    r.ganda = (r.pr ? 1 : 0) + (r.po ? 1 : 0) + (r.so ? 1 : 0) > 1;
    return r;
  },
  /** No PO beli / No PR yang diketik -> daftar SO terkait (ditandai ketemu lewat nomor PO atau nomor PR) */
  soDariPo_: function(q){
    var n = PoMon.no_(q); if (!n || n.length < 6) return [];
    var so = {};
    Db.all('PO_LINE').forEach(function(l){
      if (l.canceled === 'Y') return;
      var byPo = String(l.po_no) === n, byPr = PoMon.no_(l.pr_no) === n;
      if (!byPo && !byPr) return;
      var s = PoMon.no_(l.so_no); if (!s) return;
      if (!so[s] || (byPo && so[s].via === 'PR')) so[s] = {line: l, via: byPo ? 'PO' : 'PR'};
    });
    return Object.keys(so).slice(0, PubPo.MAKS_SO).map(function(s){ return {so_no: s, line: so[s].line, via: so[s].via}; });
  },

  tambah_: function(key, q, flt, res, s0, keep){
    if (!res || res.error || !res.rows) return res;
    var ql = String(q || '').toLowerCase().trim();
    /* 1. pencarian No PO beli / No PR: ambil hasil SO terkait */
    var dariPo = PubPo.soDariPo_(q), lewatPo = false;
    if (dariPo.length && !res.rows.some(function(r){ return r.so_no && dariPo.some(function(d){ return d.so_no === PoMon.no_(r.so_no); }); })) {
      dariPo.forEach(function(d){
        var r2 = null; try { r2 = s0.call(Pub, key, d.so_no, flt); } catch (e) {}
        var got = r2 && r2.rows ? r2.rows.filter(function(r){ return PoMon.no_(r.so_no) === d.so_no; }) : [];
        if (!got.length) got = [{kind: 'SO', so_no: d.so_no, doc_no: '', po: '', customer: str_(d.line.customer), sales: '', stage: 0, label: 'Order diterima', at: '', date: '', carrier: '', hold: false}];
        got.forEach(function(r){ r.dari_po = true; r.via_no = {no: PoMon.no_(q), peran: d.via}; res.rows.push(r); });
      });
      lewatPo = true;
      res.total = res.rows.length;
    }
    /* nomor yang dipakai dua kali di SAP (nomor PR = nomor PO milik order lain) */
    try {
      var pn = PubPo.peranNo_(q);
      if (pn.ganda) {
        res.ambigu = true;
        res.pesan = 'Nomor ' + pn.no + ' dipakai lebih dari satu kali: sebagai ' +
          [pn.pr ? 'nomor PR' : '', pn.po ? 'nomor PO' : '', pn.so ? 'nomor SO' : ''].filter(Boolean).join(' dan ') +
          '. Semua yang cocok ditampilkan di bawah, posisinya bisa berbeda.';
      }
    } catch (e) {}
    keep = keep || {};
    res.rows.forEach(function(r){ var k = [r.kind, r.so_no, r.doc_no].join('|'); if (keep[k] && !r._doc_id) r._doc_id = keep[k]; });
    /* 2. pengadaan per SO */
    var pg = {}; try { pg = PubPo.peta_(res.rows.map(function(r){ return r.so_no; })); } catch (e) { pg = {}; }
    var persis = function(r){ return lewatPo || [r.doc_no, r.so_no, r.po].some(function(v){ return v && String(v).toLowerCase() === ql; }); };
    var nDetail = 0;
    res.rows.forEach(function(r){
      var g = pg[PoMon.no_(r.so_no)] || null;
      if (g) r.pg = {kata: g.kata, eta: g.eta, semua_tiba: g.semua_tiba, sebagian: g.sebagian, tunda: g.tunda, n: g.n};
      var at = null, ft = null;
      if (persis(r) && nDetail < 4 && r._doc_id) { var dt = PubPo.rinci_(r._doc_id); at = dt.at; ft = dt.foto; if (dt.kirim) r.kirim = dt.kirim; nDetail++; }
      if (!r.kirim && r.carrier) r.kirim = {mode: /kurir wh|internal/i.test(String(r.carrier)) ? 'INTERNAL' : 'EXTERNAL', carrier: str_(r.carrier), resi: ''};
      r.steps = PubPo.rangkai_(r, g, at, ft);
      var now = r.steps.filter(function(s){ return s.now; })[0];
      r.now_label = now ? now.label : 'Diterima';
      r.n_steps = r.steps.length;
      delete r._doc_id;
    });
    res.v = 2;
    return res;
  }
};

/** ===== Pendaftaran mandiri: bungkus Pub.search (dipakai publicTrack di halaman umum) ===== */
(function(){
  try {
    if (typeof Pub === 'undefined' || !Pub.search || Pub.search.__po) return;
    var s0 = Pub.search;
    /* doc_id dibutuhkan untuk garis waktu bertanggal, tapi tidak boleh ikut ke halaman umum:
       ambil dari Resi.search lewat pembungkus sementara selama satu panggilan */
    Pub.search = function(key, q, flt){
      var keep = {}, rs0 = (typeof Resi !== 'undefined') ? Resi.search : null;
      if (rs0) Resi.search = function(a){ var r = rs0.apply(Resi, arguments); try { (r.rows || []).forEach(function(x){ if (x.doc_id) keep[[x.kind, x.so_no, x.doc_no].join('|')] = x.doc_id; }); } catch (e) {} return r; };
      var res;
      try {
        res = s0.call(Pub, key, q, flt);
        try { return PubPo.tambah_(key, q, flt, res, s0, keep); } catch (e) { return res; }
      } finally { if (rs0) Resi.search = rs0; if (res && res.rows) res.rows.forEach(function(r){ delete r._doc_id; }); }
    };
    Pub.search.__po = 1;
  } catch (e) {}
})();
