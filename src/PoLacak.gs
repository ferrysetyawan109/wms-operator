/** PoLacak.gs - "Lacak PO": satu kotak pencarian untuk semua pengguna aplikasi (sales, purchasing, gudang).
 *  Ketik No PO (atau No PR / No SO / nama customer) -> posisi barang sekarang dan seluruh riwayatnya dalam
 *  satu garis waktu: PR, PO, update purchasing, pengiriman (resi / GI-IT gudang asal), pick up antar cabang,
 *  penerimaan di gudang (GIR / IT / Return), lalu pengiriman ke customer (DO dari SO yang sama).
 *  Hanya membaca. Tidak butuh izin Monitoring PO; cukup login (izin baca / tracking resi / monitoring PO).
 *  Letakkan DI BAWAH PoMon.gs dan PoPickup.gs.
 */
var PoLacak = {
  boleh_: function(){ return can_('salestrack') || can_('read') || can_('pomon') || can_('pobayar'); },
  tglJam_: function(v){ var s = str_(v); if (!s) return ''; if (s.length >= 16) return s.slice(0, 16).replace('T', ' '); return normDate_(s) || s; },

  /** daftar PO yang cocok dengan kata kunci.
   *  PENTING: di SAP nomor PR dan nomor PO memakai deret angka yang sama, jadi satu nomor bisa dipakai
   *  dua kali (mis. 262001679 = nomor PR di satu baris, nomor PO di baris lain). Hasil yang ketemu lewat
   *  nomor PR ditandai (via), dan bila satu nomor punya lebih dari satu peran, pencarian WAJIB menampilkan
   *  pilihan - tidak boleh langsung membuka salah satu, karena status keduanya bisa jauh berbeda. */
  cari_: function(q){
    var no = PoMon.no_(q), low = str_(q).toLowerCase(), hit = {}, prOnly = {}, peran = {};
    var angka = /^\d{6,}$/.test(no);
    Db.all('PO_LINE').forEach(function(l){
      var po = str_(l.po_no), pr = PoMon.no_(l.pr_no), so = PoMon.no_(l.so_no);
      var byPo = !!po && po === no, byPr = !!pr && pr === no, bySo = !!so && so === no;
      var cocok = byPo || byPr || bySo ||
        (low.length >= 4 && !/^\d+$/.test(low) && str_(l.customer).toLowerCase().indexOf(low) >= 0) ||
        (low.length >= 4 && str_(l.item).toLowerCase() === low);
      if (!cocok) return;
      if (byPo) peran.po = 1; if (byPr) peran.pr = 1; if (bySo) peran.so = 1;
      if (po) {
        var x = hit[po] = hit[po] || {po_no: po, pr_no: pr, so_no: so, customer: str_(l.customer), wh: str_(l.wh), po_date: normDate_(l.po_date), n_item: 0, _byPo: false, _byPr: ''};
        x.n_item++; if (byPo) x._byPo = true; if (byPr && !byPo) x._byPr = pr;
      } else if (pr) {
        var y = prOnly[pr] = prOnly[pr] || {pr_no: pr, so_no: so, customer: str_(l.customer), wh: str_(l.wh), pr_date: normDate_(l.pr_date), n_item: 0, status: str_(l.pr_status)};
        y.n_item++;
      }
    });
    var po = Object.keys(hit).map(function(k){
      var x = hit[k]; x.via = (!x._byPo && x._byPr) ? x._byPr : ''; delete x._byPo; delete x._byPr; return x;
    }).sort(function(a, b){ return String(b.po_date) < String(a.po_date) ? -1 : 1; });
    var pr = Object.keys(prOnly).map(function(k){ return prOnly[k]; });
    var nPeran = Object.keys(peran).length;
    return {po: po, pr: pr, no: angka ? no : '', peran: Object.keys(peran),
      ambigu: angka && (nPeran > 1 || po.filter(function(x){ return x.via; }).length > 0) ,
      pesan: nPeran > 1 ? 'Nomor ' + no + ' dipakai lebih dari satu kali di SAP (' +
        Object.keys(peran).map(function(k){ return k === 'po' ? 'nomor PO' : k === 'pr' ? 'nomor PR' : 'nomor SO'; }).join(' dan ') +
        '). Pilih yang kamu maksud - statusnya bisa berbeda jauh.' : ''};
  },

  /** a: {q} -> {mode:'pilih', po:[...], pr:[...]} atau {mode:'po', ...rincian} atau {mode:'kosong'} */
  lacak: function(a){
    assert_(PoLacak.boleh_(), 'Tidak punya akses Lacak PO');
    a = a || {}; var q = str_(a.q); assert_(q.length >= 3, 'Ketik No PO, No PR, No SO, atau nama customer (minimal 3 huruf)');
    PoMon.ensure_();
    var c = PoLacak.cari_(q);
    if (!c.po.length && !c.pr.length) return {mode: 'kosong', q: q};
    /* satu nomor bisa dipakai sebagai PR dan sebagai PO: jangan pernah langsung membuka salah satu */
    if (c.ambigu && !str_(a.po_no)) return {mode: 'pilih', q: q, po: c.po.slice(0, 50), pr: c.pr.slice(0, 20), ambigu: true, pesan: c.pesan};
    if (c.po.length !== 1 || (str_(a.po_no) && c.po.every(function(x){ return x.po_no !== str_(a.po_no); }))) {
      if (!str_(a.po_no)) return {mode: 'pilih', q: q, po: c.po.slice(0, 50), pr: c.pr.slice(0, 20), ambigu: false, pesan: c.pesan};
    }
    var no = str_(a.po_no) || c.po[0].po_no;
    var r = PoLacak.po_(no);
    if (c.pesan) { r.pesan = c.pesan; r.ambigu = true; }
    var vi = c.po.filter(function(x){ return x.po_no === no; })[0];
    if (vi && vi.via) r.via_pr = vi.via;
    return r;
  },

  /** alur lengkap PR -> diterima customer (9 tahap). p dari PoMon.build_, trk dari PoMon.trk_ (DO ke customer dari SO yang sama) */
  ALUR: [['pr', 'PR'], ['po', 'PO terbit'], ['vendor', 'Diproses vendor'], ['jalan', 'Menuju gudang'], ['tiba', 'Diterima gudang'],
         ['siap', 'Disiapkan'], ['siapkirim', 'Siap kirim'], ['kirim', 'Dikirim'], ['terima', 'Diterima customer']],
  alur_: function(p, l0, trk){
    var at = {pr: normDate_(l0.pr_date), po: normDate_(p.po_date)}, cur;
    (p._ups || []).forEach(function(u){ var t = PoLacak.tglJam_(str_(u.at) || u.upd_date); if (!at.vendor || t < at.vendor) at.vendor = t; if ((u.status === 'DIKIRIM' || u.status === 'SELLER' || PoMon.ST_TRANSIT.indexOf(u.status) >= 0) && (!at.jalan || t < at.jalan)) at.jalan = t; });
    var rc = []; try { rc = PoMon.rcvMap_().rows[p.po_no] || []; } catch (e) {}
    rc.forEach(function(r){ var t = PoLacak.tglJam_(r.at); if (!at.tiba || t > at.tiba) at.tiba = t; });
    /* bagian PO */
    cur = p.stage >= 7 ? 5 : p.stage === 6 ? 4 : p.stage >= 4 ? 3 : p.stage === 3 ? 2 : 1;
    if (p.canceled) cur = 1;
    /* bagian customer: DO paling maju dari SO yang sama */
    var KEY = {DO: 'siap', PICK: 'siap', CHECK: 'siap', PACK: 'siapkirim', KIRIM: 'kirim', TERIMA: 'terima'}, IDX = {siap: 5, siapkirim: 6, kirim: 7, terima: 8}, best = -1;
    (trk || []).forEach(function(t){
      if (t.kind === 'IT') return;
      (t.steps || []).forEach(function(s){
        var k = KEY[s.key]; if (!k || !s.done || s.skipped) return;
        var t2 = PoLacak.tglJam_(s.at); if (t2 && (!at[k] || t2 < at[k])) at[k] = t2;
        if (IDX[k] > best) best = IDX[k];
      });
    });
    if (best >= 5) cur = Math.max(cur, best === 8 ? 9 : best + 1);
    var tanpaSo = !str_(p.so_no);
    var steps = PoLacak.ALUR.map(function(a, i){
      var done = i < cur, now = i === cur && cur < 9 && !p.canceled;
      if (i === 4 && p.rcv > 0 && !p.full && !p.sap_closed) { done = false; now = true; }   /* diterima sebagian */
      return {key: a[0], label: a[1], done: done, now: now, skip: tanpaSo && i >= 5, at: done || now ? (at[a[0]] || '') : ''};
    });
    return {steps: steps, now: Math.min(cur, 8)};
  },

  po_: function(no){
    var p = PoMon.build_().filter(function(x){ return x.po_no === no; })[0];
    assert_(p, 'PO ' + no + ' tidak ditemukan');
    var lines = Db.where('PO_LINE', function(l){ return l.po_no === no; }), l0 = lines[0] || {};
    var ev = [], add = function(at, t, info, k, done){ ev.push({at: PoLacak.tglJam_(at), t: t, info: info || '', k: k, done: done !== false}); };

    add(l0.pr_date, 'PR dibuat', ['PR ' + PoMon.no_(l0.pr_no), l0.sap_by ? 'oleh ' + l0.sap_by : '', l0.pr_remark || ''].filter(Boolean).join(' · '), 'pr');
    add(p.po_date, 'PO dibuat', 'PO ' + no + (p.wh ? ' · untuk gudang ' + p.wh : ''), 'po');

    var shipBy = {}; (p._ship || []).forEach(function(x){ if (x.upd_id) shipBy[x.upd_id] = x; });
    (p._ups || []).slice().reverse().forEach(function(u){
      var sh = shipBy[u.upd_id], info = [];
      if (sh) {
        var sl = PoMon.srcLabel_(sh); if (sl) info.push('dari ' + sl);
        if (sh.carrier) info.push(str_(sh.carrier));
        if (sh.gir_jkt) info.push('GI/IT ' + sh.gir_jkt);
        if (num_(sh.koli)) info.push(num_(sh.koli) + ' koli');
        if (sh.eta) info.push('ETA ' + normDate_(sh.eta));
        if (sh.kendala) info.push(str_(sh.kendala));
      }
      if (u.resi) info.push('resi ' + u.resi);
      if (u.week) info.push('W' + u.week + (u.est_from ? ' (' + normDate_(u.est_from) + ' s/d ' + normDate_(u.est_to) + ')' : ''));
      if (u.note) info.push(str_(u.note));
      if (u.by) info.push(u.by);
      add(str_(u.at) || u.upd_date, PoMon.ST[u.status] || u.status, info.join(' · '), u.status === 'TERTUNDA' || u.status === 'BATAL' ? 'warn' : 'upd');
    });

    var pus = (typeof PoPickup !== 'undefined') ? PoPickup.forPo_(no) : [];
    pus.forEach(function(r){
      var lbl = 'Pick up ' + r.pu_id + ' (' + r.wh_laksana + ' ambil untuk ' + r.wh_minta + ')';
      add(r.at, lbl + ' diminta', [r.lokasi, r.barang].filter(Boolean).join(' · '), 'pu');
      if (r.jadwal_at) add(r.jadwal_at, lbl + ' · driver dijadwalkan', r.driver, 'pu');
      if (r.ambil_at) add(r.ambil_at, lbl + ' · sudah diambil', r.driver, 'pu');
      if (r.kirim_at) add(r.kirim_at, lbl + ' · dikirim ke ' + r.wh_minta, [r.it_no ? 'IT ' + r.it_no : '', r.resi].filter(Boolean).join(' · '), 'pu');
      if (r.sampai_at) add(r.sampai_at, lbl + ' · sampai di ' + r.wh_minta, '', 'pu');
      if (r.status === 'BATAL') add(r.upd_at || r.at, lbl + ' · dibatalkan', r.alasan, 'warn');
    });

    var rc = (PoMon.rcvMap_().rows[no] || []), byDoc = {};
    rc.forEach(function(r){ var x = byDoc[r.doc_no] = byDoc[r.doc_no] || {doc_no: r.doc_no, doc_id: r.doc_id, at: r.at, wh: r.wh, qty: 0, items: []}; x.qty = round_(x.qty + num_(r.qty)); x.items.push(r.item + ' ' + num_(r.qty)); });
    Object.keys(byDoc).forEach(function(k){
      var x = byDoc[k], d = null; try { d = Db.get('DOC', x.doc_id); } catch (e) {}
      var jn = (d && PoMon.jenis_(d)) || 'GIR';
      add(x.at, jn + ' ' + x.doc_no + ' diterima' + (x.wh ? ' di ' + x.wh : ''), x.items.slice(0, 6).join(', ') + (x.items.length > 6 ? ' +' + (x.items.length - 6) : ''), 'rcv');
    });

    var trk = []; try { trk = PoMon.trk_(p.so_no, p.wh) || []; } catch (e) { trk = []; }
    trk.forEach(function(t){
      (t.steps || []).forEach(function(s){ if (s.done && s.at) add(s.at, (t.kind === 'IT' ? 'IT ' : 'DO ') + (t.doc_no || '') + ' · ' + s.label, [s.by, s.note].filter(Boolean).join(' · '), 'cust'); });
    });

    ev.sort(function(x, y){ return (x.at || '9999') < (y.at || '9999') ? -1 : (x.at || '9999') > (y.at || '9999') ? 1 : 0; });

    /* posisi sekarang dan langkah berikutnya, dalam bahasa orang lapangan */
    var aktifPu = pus.filter(function(r){ return PoPickup.AKTIF.indexOf(r.status) >= 0; })[0];
    var pos = p.full ? 'Barang PO sudah diterima lengkap' : p.canceled ? 'PO dibatalkan' : p.sap_closed ? 'PO ditutup di SAP' :
      aktifPu ? 'Pick up antar cabang: ' + aktifPu.label.toLowerCase() :
      p.rcv > 0 ? 'Diterima sebagian (' + p.rcv + ' dari ' + p.qty + ')' :
      p.upd ? p.upd.label : 'Belum ada kabar dari purchasing';
    var next = p.full ? (trk.length ? 'Lanjut pengiriman ke customer' : (p.so_no ? 'Menunggu DO ke customer' : '')) :
      p.canceled || p.sap_closed ? '' :
      p.belum_putus ? 'Purchasing perlu memutuskan sisa barang (menyusul / batal)' :
      p.lewat ? 'Sudah lewat estimasi, perlu konfirmasi ulang ke purchasing' :
      !p.upd ? 'Purchasing perlu update status PO' : 'Menunggu barang tiba di gudang ' + p.wh;
    var est = p.upd && p.upd.est_to ? p.upd.est_to : p.eta;

    var alur = PoLacak.alur_(p, l0, trk);
    return {mode: 'po', po_no: no, alur: alur.steps, alur_now: alur.now, alur_so: !!str_(p.so_no), pr_no: PoMon.no_(l0.pr_no), so_no: str_(p.so_no), customer: str_(p.customer), wh: str_(p.wh),
      po_date: p.po_date, umur: p.umur, stage: p.stage, stage_label: PoMon.STAGE[Math.min(p.stage, 7) - 1], stages: PoMon.STAGE,
      open: p.open, full: p.full, canceled: p.canceled, sap_closed: p.sap_closed, urgent: p.urgent, lewat: p.lewat,
      qty: p.qty, rcv: p.rcv, kurang: p.kurang, pct: p.pct, sumber_label: p.sumber_label, eta: est || '',
      posisi: pos, berikut: next, items: p.items.map(function(i){ return {item: i.item, name: i.name, uom: i.uom, qty: i.qty, rcv: i.rcv, kurang: i.kurang}; }),
      pickup: pus, events: ev, can_pomon: can_('pomon')};
  }
};

(function(){
  try { if (API && !API['po.lacak']) API['po.lacak'] = {fn: function(a){ return PoLacak.lacak(a); }}; } catch (e) {}
})();
