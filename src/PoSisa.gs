/** PoSisa.gs - PO yang datang SEBAGIAN (backorder). Lima hal:
 *   1. Daftar sisa per PO + per item dengan status keputusan (menunggu / menyusul / dibatalkan). WA ke purchasing saat
 *      barang datang sebagian sudah ada (PoNotif); di sini ditambah ESKALASI ke Manager bila sisa belum diputuskan
 *      lebih dari PO_SISA_ESKALASI_HARI (bawaan 3) hari sejak kedatangan pertama.
 *   2. Hubungan ke SO: item SO mana yang sudah bisa di-DO sekarang (stok tersedia) dan mana yang menunggu sisa.
 *      Sales Admin memilih "Kirim sebagian sekarang" atau "Tahan sampai lengkap" (tercatat di PO_BO), dan dapat WA.
 *   3. ETA sisa: Lacak PO dan halaman publik menampilkan "16 dari 20 tiba, sisa 4 estimasi 11-20 Nov".
 *      Sisa yang lewat estimasi ikut ditandai Lewat estimasi di Monitoring PO.
 *   4. Sisa dibatalkan semua tapi PO masih open di SAP -> tanda "Perlu ditutup di SAP" + WA pengingat ke purchasing.
 *   5. Skor sumber: % PO lengkap di kedatangan pertama dan rata-rata hari sisa menyusul, per sumber
 *      (Vendor, E-commerce, WH Jakarta, gudang asal).
 *  Pekerjaan berkala: poSisaCek (ikut jadwal gabungan wmsJam tiap jam; kirim WA hanya sekali per kejadian).
 *  Letakkan DI BAWAH PoMon.gs, PoNotif.gs, PoLacak.gs, PubPo.gs (di atas Jadwal.gs dan Cepat.gs).
 */
var PoSisa = {
  eskHari_: function(){ var n = Math.round(num_(Cfg.get('PO_SISA_ESKALASI_HARI'))); return n > 0 ? n : 3; },
  /** rcv per PO: tanggal kedatangan pertama / terakhir + qty per item per tanggal */
  rcv_: function(){ try { return PoMon.rcvMap_().rows || {}; } catch (e) { return {}; } },

  /** keputusan terakhir per item dari PO_SISA (p._sisa) */
  putus_: function(p){ var m = {}; (p._sisa || []).forEach(function(z){ var o = m[z.item]; if (!o || String(z.at) > String(o.at)) m[z.item] = z; }); return m; },

  /** ringkasan sisa satu PO (dipakai build_, Lacak, publik). null bila PO tidak datang sebagian. */
  info_: function(p, rows, today){
    if (!p || p.canceled || p.full || !(p.rcv > 0) || !(p.kurang > 0)) return null;
    today = today || todayStr_();
    var pt = PoSisa.putus_(p), rc = rows || [], first = '', last = '';
    rc.forEach(function(r){ var t = String(r.at || '').slice(0, 10); if (t && (!first || t < first)) first = t; if (t > last) last = t; });
    var items = p.items.filter(function(i){ return i.kurang > 0; }).map(function(i){
      var z = pt[i.item] || null, aksi = z ? str_(z.aksi) : '';
      return {item: i.item, name: i.name, uom: i.uom, qty: i.qty, rcv: i.rcv, sisa: i.kurang, aksi: aksi, week: z && z.week ? num_(z.week) : 0,
        est_from: z ? normDate_(z.est_from) : '', est_to: z ? normDate_(z.est_to) : '', alasan: z ? str_(z.alasan) : '', by: z ? str_(z.by) : '', at: z ? str_(z.at) : ''};
    });
    var menunggu = items.filter(function(x){ return !x.aksi; }), susul = items.filter(function(x){ return x.aksi === 'SUSUL'; }), batal = items.filter(function(x){ return x.aksi === 'BATAL'; });
    var est = ''; susul.forEach(function(x){ if (x.est_to && x.est_to > est) est = x.est_to; });
    var estFrom = ''; susul.forEach(function(x){ if (x.est_from && (!estFrom || x.est_from < estFrom)) estFrom = x.est_from; });
    var sejak = first ? Math.max(daysBetween_(first, today), 0) : 0;
    var st = menunggu.length ? 'MENUNGGU' : susul.length ? 'SUSUL' : 'BATAL';
    return {status: st, label: st === 'MENUNGGU' ? 'Sisa belum diputuskan' : st === 'SUSUL' ? 'Sisa menyusul' : 'Sisa dibatalkan',
      items: items, n_menunggu: menunggu.length, n_susul: susul.length, n_batal: batal.length,
      est_from: estFrom, est_to: est, lewat: !!est && today > est, first: first, last: last, sejak: sejak,
      eskalasi: st === 'MENUNGGU' && sejak >= PoSisa.eskHari_(), tutup_sap: st === 'BATAL' && p.open && !p.sap_closed};
  },

  /** kalimat posisi untuk orang lapangan / customer */
  kalimat_: function(p, s, publik){
    var base = PoNotif && PoNotif.n_ ? PoNotif.n_ : function(v){ return String(v); };
    var t = base(p.rcv) + ' dari ' + base(p.qty) + ' sudah tiba, sisa ' + base(p.kurang);
    if (s.status === 'SUSUL') t += s.est_to ? ' estimasi tiba ' + PoSisa.rentang_(s.est_from, s.est_to) : ' menyusul';
    else if (s.status === 'BATAL') t += publik ? ' tidak jadi dikirim supplier' : ' dibatalkan';
    else t += publik ? ', jadwal sisa sedang dikonfirmasi' : ', menunggu keputusan purchasing';
    if (s.lewat && !publik) t += ' (lewat estimasi)';
    return t;
  },
  rentang_: function(a, b){
    var B = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'], f = function(d){ d = normDate_(d); if (!d) return ''; var x = d.split('-'); return Number(x[2]) + ' ' + B[Number(x[1]) - 1]; };
    return a && b && a !== b ? f(a) + '–' + f(b) : f(b || a);
  },

  /* ---------- 2. dampak ke SO ---------- */
  /** so_no per gudang -> hitung baris SO (sisa, tersedia). Dibaca sekali per gudang. */
  soPeta_: function(list){
    var perWh = {}, out = {};
    list.forEach(function(p){ if (p.so_no) (perWh[p.wh || WH] = perWh[p.wh || WH] || {})[PoMon.no_(p.so_no)] = 1; });
    Object.keys(perWh).forEach(function(w){
      try {
        var hit = (w === WH || !Wh.get_(w)) ? So.calc() : Wh.with(w, function(){ return So.calc(); });
        Object.keys(perWh[w]).forEach(function(so){
          var c = hit[so]; if (!c) return;
          var ls = (c.lines || []).filter(function(l){ return !l.closed && num_(l.sisa) > 0; }).map(function(l){
            var sisa = num_(l.sisa), ada = Math.max(num_(l.tersedia), 0);
            return {item: l.item, sisa: sisa, tersedia: ada, st: ada >= sisa ? 'siap' : ada > 0 ? 'sebagian' : 'tunggu'};
          });
          out[w + '|' + so] = {so_no: so, customer: str_(c.so && c.so.customer), sales: str_(c.so && c.so.sales), lines: ls,
            siap: ls.filter(function(x){ return x.st !== 'tunggu'; }).length, tunggu: ls.filter(function(x){ return x.st === 'tunggu'; }).length};
        });
      } catch (e) {}
    });
    return out;
  },
  keputusanSo_: function(){ var m = {}; try { PoMon.ensure_(); Db.all('PO_BO').forEach(function(r){ var k = r.po_no; if (!m[k] || String(r.at) > String(m[k].at)) m[k] = r; }); } catch (e) {} return m; },

  /* ---------- 5. skor sumber ---------- */
  skor_: function(all, rcAll){
    var g = {};
    all.forEach(function(p){
      if (p.canceled) return; var rc = rcAll[p.po_no] || []; if (!rc.length) return;
      var k = p.sumber_label || 'Belum diisi', x = g[k] = g[k] || {sumber: k, n: 0, lengkap1: 0, susul_n: 0, susul_hari: 0, masih: 0};
      var first = ''; rc.forEach(function(r){ var t = String(r.at || '').slice(0, 10); if (t && (!first || t < first)) first = t; });
      var q1 = {}; rc.forEach(function(r){ if (String(r.at || '').slice(0, 10) === first) q1[r.item] = round_((q1[r.item] || 0) + num_(r.qty)); });
      var lengkap = p.items.every(function(i){ return (q1[i.item] || 0) + 1e-9 >= i.qty; });
      x.n++; if (lengkap) x.lengkap1++;
      else if (p.full) { var last = ''; rc.forEach(function(r){ var t = String(r.at || '').slice(0, 10); if (t > last) last = t; }); x.susul_n++; x.susul_hari += Math.max(daysBetween_(first, last), 0); }
      else if (p.open) x.masih++;
    });
    return Object.keys(g).map(function(k){ var x = g[k]; return {sumber: x.sumber, n: x.n, pct_lengkap: x.n ? Math.round(x.lengkap1 / x.n * 100) : 0, rata_susul: x.susul_n ? round_(x.susul_hari / x.susul_n, 1) : null, n_susul: x.susul_n, masih: x.masih}; })
      .sort(function(a, b){ return b.n - a.n; });
  },

  /** layar tab "Datang sebagian" */
  list: function(a){
    need_('pomon'); a = a || {}; var wh = str_(a.wh).toUpperCase(), f = str_(a.f), today = todayStr_();
    var all = PoMon.build_(), rcAll = PoSisa.rcv_(), bo = PoSisa.keputusanSo_(), rows = [];
    all.forEach(function(p){
      if (wh && p.wh !== wh) return;
      var s = p._sisa_info || PoSisa.info_(p, rcAll[p.po_no], today); if (!s) return;
      rows.push({p: p, s: s});
    });
    var K = {semua: rows.length, menunggu: 0, eskalasi: 0, susul: 0, lewat: 0, sap: 0, so: 0};
    rows.forEach(function(x){ if (x.s.status === 'MENUNGGU') K.menunggu++; if (x.s.eskalasi) K.eskalasi++; if (x.s.status === 'SUSUL') K.susul++; if (x.s.lewat) K.lewat++; if (x.s.tutup_sap) K.sap++; if (x.p.so_no) K.so++; });
    var pick = rows.filter(function(x){
      return !f || (f === 'menunggu' && x.s.status === 'MENUNGGU') || (f === 'eskalasi' && x.s.eskalasi) || (f === 'susul' && x.s.status === 'SUSUL') || (f === 'lewat' && x.s.lewat) || (f === 'sap' && x.s.tutup_sap) || (f === 'so' && x.p.so_no);
    });
    pick.sort(function(x, y){ return (y.s.eskalasi ? 1 : 0) - (x.s.eskalasi ? 1 : 0) || (y.s.lewat ? 1 : 0) - (x.s.lewat ? 1 : 0) || y.s.sejak - x.s.sejak; });
    pick = pick.slice(0, 150);
    var sp = PoSisa.soPeta_(pick.map(function(x){ return x.p; }));
    return {ringkas: K, esk_hari: PoSisa.eskHari_(), today: today, can_upd: can_('poupd'), can_so: PoSisa.bolehSo_(),
      rows: pick.map(function(x){ var p = x.p, d = bo[p.po_no];
        return {po_no: p.po_no, wh: p.wh, so_no: p.so_no, customer: p.customer, sumber_label: p.sumber_label, qty: p.qty, rcv: p.rcv, kurang: p.kurang, open: p.open,
          sisa: x.s, kalimat: PoSisa.kalimat_(p, x.s), so: p.so_no ? (sp[(p.wh || WH) + '|' + PoMon.no_(p.so_no)] || null) : null,
          so_putus: d ? {aksi: d.aksi, note: d.note, by: d.by, at: d.at} : null}; }),
      skor: PoSisa.skor_(wh ? all.filter(function(p){ return p.wh === wh; }) : all, rcAll)};
  },
  bolehSo_: function(){ return can_('so') || can_('validate') || can_('doin') || can_('poupd'); },

  /** Sales Admin: a {po_no, aksi: KIRIM|TAHAN, note} */
  soSet: function(a){
    need_('pomon'); assert_(PoSisa.bolehSo_(), 'Hanya Sales Admin / admin order');
    a = a || {}; var po = PoMon.noPo_(a.po_no), aksi = str_(a.aksi).toUpperCase();
    assert_(['KIRIM', 'TAHAN'].indexOf(aksi) >= 0, 'Pilih kirim sebagian atau tahan');
    var p = PoMon.build_().filter(function(x){ return x.po_no === po; })[0]; assert_(p && p.so_no, 'PO ' + po + ' tidak terhubung ke SO');
    PoMon.ensure_();
    Db.insert('PO_BO', {po_no: po, so_no: PoMon.no_(p.so_no), aksi: aksi, note: str_(a.note).slice(0, 200), by: who_(), at: nowStr_()});
    try {
      if (PoNotif.on_()) {
        var rec = PoNotif.soRec_ ? PoNotif.soRec_(p.so_no, p.wh) : null, sn = rec && rec.sales ? PoNotif.salesNum_(rec.sales) : '';
        var to = PoNotif.purch_().concat(PoNotif.mgrWh_()).concat(PoNotif.sadmin_(p.so_no, p.wh));
        if (sn) to.push(sn);
        PoNotif.kirim_(to, '*SO ' + PoMon.no_(p.so_no) + ' · ' + (aksi === 'KIRIM' ? 'dikirim sebagian dulu' : 'ditahan sampai PO lengkap') + '*\nPO ' + po + ' · ' + (p.customer || '') + '\n' + PoSisa.kalimat_(p, PoSisa.info_(p, PoSisa.rcv_()[po])) + (str_(a.note) ? '\nCatatan: ' + str_(a.note) : '') + '\nOleh ' + nameOf_(who_()) + PoNotif.link_(), {doc: po, kind: 'PO_BO'});
      }
    } catch (e) {}
    return {ok: true, aksi: aksi};
  },

  /* ---------- pekerjaan berkala ---------- */
  cek_: function(){
    var out = {eskalasi: 0, sap: 0, lewat: 0, so: 0};
    if (typeof PoNotif === 'undefined' || !PoNotif.on_()) return out;
    var all = PoMon.build_(), rcAll = PoSisa.rcv_(), today = todayStr_(), whs = PoNotif.WH_LIST();
    var list = all.map(function(p){ return {p: p, s: PoSisa.info_(p, rcAll[p.po_no], today)}; }).filter(function(x){ return x.s && whs.indexOf(x.p.wh) >= 0; });
    var sp = PoSisa.soPeta_(list.filter(function(x){ return x.p.so_no; }).map(function(x){ return x.p; })), bo = PoSisa.keputusanSo_();
    list.forEach(function(x){
      var p = x.p, s = x.s, L;
      if (s.eskalasi && PoNotif.once_('SISA_ESK|' + p.po_no + '|' + s.first, {po_no: p.po_no, kind: 'PO_SISA_ESK'})) {
        L = ['*Eskalasi: sisa PO belum diputuskan ' + s.sejak + ' hari*', 'PO ' + p.po_no + ' · ' + p.wh + (p.so_no ? ' · SO ' + p.so_no : '') + (p.customer ? ' · ' + p.customer : ''), PoSisa.kalimat_(p, s)];
        s.items.filter(function(i){ return !i.aksi; }).slice(0, 8).forEach(function(i){ L.push('• ' + i.item + ' · sisa ' + PoNotif.n_(i.sisa)); });
        L.push('Purchasing belum memilih menyusul / dibatalkan.');
        out.eskalasi += PoNotif.kirim_(PoNotif.mgrWh_().concat(PoNotif.mgrSales_()).concat(PoNotif.purch_()), L.join('\n') + PoNotif.link_(), {doc: p.po_no, kind: 'PO_SISA_ESK'}) ? 1 : 0;
      }
      if (s.tutup_sap && PoNotif.once_('SISA_SAP|' + p.po_no, {po_no: p.po_no, kind: 'PO_SISA_SAP'})) {
        out.sap += PoNotif.kirim_(PoNotif.purch_(), '*PO perlu ditutup di SAP*\nPO ' + p.po_no + ' · ' + p.wh + '\nSisa ' + PoNotif.n_(p.kurang) + ' sudah diputuskan DIBATALKAN, tapi di SAP masih open. Mohon close PO / sisa qty di SAP supaya tidak menggantung.' + PoNotif.link_(), {doc: p.po_no, kind: 'PO_SISA_SAP'}) ? 1 : 0;
      }
      if (s.lewat && PoNotif.once_('SISA_LEWAT|' + p.po_no + '|' + s.est_to, {po_no: p.po_no, kind: 'PO_SISA_LEWAT'})) {
        out.lewat += PoNotif.kirim_(PoNotif.purch_(), '*Sisa PO lewat estimasi*\nPO ' + p.po_no + ' · ' + p.wh + '\n' + PoSisa.kalimat_(p, s) + '\nMohon konfirmasi ulang ke sumber dan update estimasi.' + PoNotif.link_(), {doc: p.po_no, kind: 'PO_SISA_LEWAT'}) ? 1 : 0;
      }
      var so = p.so_no ? sp[(p.wh || WH) + '|' + PoMon.no_(p.so_no)] : null;
      if (so && so.siap && so.tunggu && !bo[p.po_no] && PoNotif.once_('SISA_SO|' + p.po_no + '|' + s.first, {po_no: p.po_no, kind: 'PO_SISA_SO'})) {
        L = ['*SO bisa dikirim sebagian*', 'SO ' + so.so_no + ' · ' + (so.customer || p.customer || '') + ' · PO ' + p.po_no, PoSisa.kalimat_(p, s)];
        so.lines.slice(0, 10).forEach(function(l){ L.push('• ' + l.item + ' · sisa SO ' + PoNotif.n_(l.sisa) + ' · ' + (l.st === 'siap' ? 'siap kirim' : l.st === 'sebagian' ? 'stok ' + PoNotif.n_(l.tersedia) : 'menunggu PO')); });
        L.push('Pilih di Monitoring PO > Datang sebagian: kirim sebagian sekarang atau tahan sampai lengkap.');
        var to = PoNotif.sadmin_(so.so_no, p.wh), sn = so.sales ? PoNotif.salesNum_(so.sales) : ''; if (sn) to.push(sn);
        out.so += PoNotif.kirim_(to, L.join('\n') + PoNotif.link_(), {doc: p.po_no, kind: 'PO_SISA_SO'}) ? 1 : 0;
      }
    });
    return out;
  }
};

/** ===== Pendaftaran ===== */
(function(){
  try {
    var n = 'PO_BO', spec = 'bo_id:id, po_no:text*, so_no:text, aksi:text, note:text, by:text, at:datetime';
    if (PoMon.TABS.indexOf(n) < 0) PoMon.TABS.push(n);
    if (HUB_TABLES.indexOf(n) < 0) HUB_TABLES.push(n);
    if (!ID_FORMAT[n]) ID_FORMAT[n] = ['POB', 6];
    if (!TABLE_DEFS.some(function(x){ return x[0] === n; })) TABLE_DEFS.push([n, 'bo_id', spec]);
    if (!SCHEMA[n]) {
      var cols = spec.split(',').map(function(sp){ var t = sp.trim(), req = false; if (t.charAt(t.length - 1) === '*') { req = true; t = t.slice(0, -1); } var i = t.indexOf(':'); return {name: t.slice(0, i), req: req, type: t.slice(i + 1)}; });
      SCHEMA[n] = {name: n, pk: 'bo_id', cols: cols, colNames: cols.map(function(c){ return c.name; }), colMap: cols.reduce(function(o, c){ o[c.name] = c; return o; }, {})};
    }
  } catch (e) {}
  try {
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG && !EXTRA_CONFIG.some(function(x){ return x[0] === 'PO_SISA_ESKALASI_HARI'; }))
      EXTRA_CONFIG.push(['PO_SISA_ESKALASI_HARI', '3', 'Monitoring PO: sisa PO yang belum diputuskan lebih dari N hari sejak barang datang sebagian -> WA eskalasi ke Manager']);
  } catch (e) {}
  /* info sisa ditempel ke tiap PO (ikut tersimpan di cache build_); sisa lewat estimasi = Lewat estimasi */
  try {
    if (PoMon.build_ && !PoMon.build_.__sisa) {
      var b0 = PoMon.build_;
      PoMon.build_ = function(){
        var out = b0.apply(PoMon, arguments), rc = PoSisa.rcv_(), today = todayStr_();
        out.forEach(function(p){ var s = PoSisa.info_(p, rc[p.po_no], today); if (s) { p._sisa_info = s; if (s.lewat && p.open) p.lewat = true; } });
        return out;
      };
      Object.keys(b0).forEach(function(k){ if (k.indexOf('__') === 0) PoMon.build_[k] = b0[k]; });
      PoMon.build_.__sisa = 1;
    }
  } catch (e) {}
  /* Lacak PO: posisi & langkah berikutnya untuk PO datang sebagian */
  try {
    var lc = API && API['po.lacak'];
    if (lc && !lc.fn.__sisa) {
      var lf0 = lc.fn;
      lc.fn = function(a){
        var r = lf0(a);
        try {
          if (r && r.mode === 'po') {
            var p = PoMon.build_().filter(function(x){ return x.po_no === r.po_no; })[0], s = p && p._sisa_info;
            if (s) {
              r.sisa = s; r.posisi = PoSisa.kalimat_(p, s);
              r.berikut = s.status === 'MENUNGGU' ? 'Purchasing perlu memutuskan sisa: menyusul atau dibatalkan' + (s.eskalasi ? ' (sudah ' + s.sejak + ' hari, dieskalasi ke Manager)' : '') :
                s.tutup_sap ? 'Sisa dibatalkan: PO perlu ditutup di SAP' : s.lewat ? 'Sisa lewat estimasi, perlu konfirmasi ulang' : 'Menunggu sisa tiba di gudang ' + p.wh;
              if (r.eta !== undefined && s.est_to) r.eta = s.est_to;
            }
          }
        } catch (e) {}
        return r;
      };
      Object.keys(lf0).forEach(function(k){ if (k.indexOf('__') === 0) lc.fn[k] = lf0[k]; });
      lc.fn.__sisa = 1;
    }
  } catch (e) {}
  /* halaman publik: kalimat dan estimasi untuk PO yang datang sebagian */
  try {
    if (typeof PubPo !== 'undefined' && PubPo.kata_ && !PubPo.kata_.__sisa) {
      var k0 = PubPo.kata_, e0 = PubPo.eta_;
      PubPo.kata_ = function(p){ var s = p && p._sisa_info; if (s) { var t = PoSisa.kalimat_(p, s, true); return 'Sebagian barang sudah tiba: ' + t.charAt(0).toLowerCase() + t.slice(1); } return k0.apply(PubPo, arguments); };
      PubPo.eta_ = function(p){ var s = p && p._sisa_info; if (s && s.status === 'SUSUL' && s.est_to) return PoSisa.rentang_(s.est_from, s.est_to); return e0.apply(PubPo, arguments); };
      PubPo.kata_.__sisa = 1;
    }
  } catch (e) {}
  try {
    if (API) {
      if (!API['po.sisa']) API['po.sisa'] = {p: 'pomon', fn: function(a){ return PoSisa.list(a); }};
      if (!API['po.boSo']) API['po.boSo'] = {w: 1, p: 'pomon', fn: function(a){ return PoSisa.soSet(a); }};
    }
  } catch (e) {}
})();

/** pekerjaan berkala (ikut wmsJam) */
function poSisaCek(){ try { resetState_(); } catch (e) {} var r = PoSisa.cek_(); try { Db.flush(); } catch (e) {} return r; }
