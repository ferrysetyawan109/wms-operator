/** PoNotif.gs - pemberitahuan WhatsApp + draft Inbound untuk Monitoring PO.
 *  Memakai antrean WA yang sudah ada (Notify.queue_ -> waFlush -> Fonnte), jadi tidak ada gateway baru.
 *  Mendaftarkan dirinya sendiri (tabel, config, API) saat dimuat: Config.gs / Api.gs / Notify.gs TIDAK perlu diubah.
 *  Letakkan DI BAWAH PoMon.gs di daftar file Apps Script.
 *
 *  Isi:
 *   1. afterGir_  : GIR tersambung ke PO -> WA "barang datang" (sales SO + sales admin + manager sales)
 *                                       -> WA "sisa supply" bila kurang (purchasing + sales admin)
 *   2. poDigest()      : tiap pagi 07:30 - PO tanpa update, lewat ETA, urgent, sisa belum diputuskan (purchasing; eskalasi WH Manager)
 *   3. poImportCheck() : tiap pagi 08:00 - data PR List belum di-import > 1 hari (purchasing + WH Manager)
 *   4. inbound_   : status "Dikirim ke cabang" -> draft Inbound di gudang tujuan
 */
var PoNotif = {
  /* ---------- dasar ---------- */
  on_: function(){
    try { if (typeof Notify === 'undefined' || !Notify.on_()) return false; } catch (e) { return false; }
    return String(Cfg.get('WA_PO') || 'Y').toUpperCase() !== 'N';
  },
  /** config per gudang: pakai Notify.own_ (mendukung akhiran @GUDANG seperti WA_PURCHASING@WB11); '-' berarti dikosongkan */
  cfg_: function(k){ var v = ''; try { v = (typeof Notify !== 'undefined' && Notify.own_) ? str_(Notify.own_(k)) : str_(Cfg.get(k)); } catch (e) { try { v = str_(Cfg.get(k)); } catch (x) {} } return v === '-' ? '' : v; },
  nums_: function(k){
    var v = PoNotif.cfg_(k); if (!v) return [];
    return v.split(/[,;\n]+/).map(function(x){ return Notify.num_(x); }).filter(String);
  },
  /** daftar sales admin per gudang (config WA_SADMIN_MAP@GUDANG), satu per baris: Nama=0812xxx  atau  Nama=0812xxx | Sales A, Sales B */
  sadminMap_: function(raw){
    var v = raw !== undefined ? String(raw) : PoNotif.cfg_('WA_SADMIN_MAP'), out = [];
    String(v || '').split(/\n|;/).forEach(function(line){
      var t = str_(line); if (!t) return;
      var i = t.indexOf('='); if (i < 1) return;
      var nama = str_(t.slice(0, i)), rest = t.slice(i + 1), j = rest.indexOf('|');
      var no = Notify.num_(j >= 0 ? rest.slice(0, j) : rest), sales = j >= 0 ? rest.slice(j + 1).split(',').map(function(x){ return str_(x); }).filter(String) : [];
      if (nama && no) out.push({nama: nama, no: no, sales: sales});
    });
    return out;
  },
  cocok_: function(a, b){
    a = str_(a).toLowerCase(); b = str_(b).toLowerCase(); if (!a || !b) return false;
    if (a === b) return true;
    var fa = a.split(/[\s@.]+/)[0], fb = b.split(/[\s@.]+/)[0];
    return fa.length >= 3 && fa === fb;
  },
  /** SO (di gudang PO) -> {sales, pembuat, validator} untuk mencari sales admin yang memegang SO itu */
  soRec_: function(so, wh){
    so = PoMon.no_(so); if (!so) return null;
    var get = function(){ try { var r = Db.get('SO', so); return r ? {sales: str_(r.sales), pembuat: str_(r.created_by), validator: str_(r.validated_by)} : null; } catch (e) { return null; } };
    try { return (!wh || wh === WH || !Wh.get_(wh)) ? get() : PoMon.inWh_(wh, get); } catch (e) { return null; }
  },
  /** nomor sales admin untuk satu SO: yang membuat / memvalidasi SO, atau yang memegang sales SO itu.
   *  Tidak ketemu -> nomor umum WA_SALES_ADMIN; bila kosong juga -> semua sales admin di daftar. Tanpa SO -> nomor umum. */
  sadmin_: function(so, wh){
    var base = PoNotif.nums_('WA_SALES_ADMIN'), map = PoNotif.sadminMap_();
    if (!map.length) return base;
    var all = map.map(function(m){ return m.no; });
    if (!so) return base.length ? base : all;
    var r = PoNotif.soRec_(so, wh); if (!r) return base.length ? base : all;
    var nm = function(e){ try { return nameOf_(e) || e; } catch (x) { return e; } }, pb = nm(r.pembuat), vl = nm(r.validator);
    var hit = map.filter(function(m){
      return PoNotif.cocok_(m.nama, pb) || PoNotif.cocok_(m.nama, vl) || PoNotif.cocok_(m.nama, r.pembuat) || PoNotif.cocok_(m.nama, r.validator) ||
        m.sales.some(function(sl){ return PoNotif.cocok_(sl, r.sales); });
    }).map(function(m){ return m.no; });
    return hit.length ? hit : (base.length ? base : all);
  },
  /** layar menu WhatsApp: kartu sales admin */
  sadminInfo_: function(){
    need_('koreksi');
    var map = PoNotif.sadminMap_(), ada = map.map(function(m){ return m.nama; }), tanpa = [];
    try {
      Db.all('USER').forEach(function(u){
        if (u.active === false || String(u.role) !== 'SALES_ADMIN') return;
        var w = str_(u.whs); if (w && w !== '*' && w.split(',').map(function(x){ return x.trim().toUpperCase(); }).indexOf(WH) < 0) return;
        if (!ada.some(function(n){ return PoNotif.cocok_(n, u.name) || PoNotif.cocok_(n, u.email); })) tanpa.push(u.name || u.email);
      });
    } catch (e) {}
    var raw = ''; try { raw = str_(Cfg.get('WA_SADMIN_MAP@' + WH)) || str_(Cfg.get('WA_SADMIN_MAP')); } catch (e) {}
    var base = ''; try { base = str_(Cfg.get('WA_SALES_ADMIN@' + WH)) || str_(Cfg.get('WA_SALES_ADMIN')); } catch (e) {}
    return {wh: WH, map: raw, umum: base === '-' ? '' : base, n: map.length, tanpa: tanpa};
  },
  sadminSet_: function(a){
    need_('koreksi'); a = a || {};
    var raw = String(a.map || '').replace(/\r/g, ''), bad = [];
    raw.split(/\n/).forEach(function(line){ var t = str_(line); if (!t) return; var i = t.indexOf('='), rest = i > 0 ? t.slice(i + 1).split('|')[0] : ''; if (i < 1 || !Notify.num_(rest)) bad.push(t); });
    assert_(!bad.length, 'Format salah (Nama=0812xxx): ' + bad.slice(0, 3).join(' · '));
    var umum = str_(a.umum);
    umum.split(/[,;\n]+/).forEach(function(x){ if (str_(x)) assert_(Notify.num_(x), 'Nomor umum tidak valid: ' + x); });
    Cfg.set('WA_SADMIN_MAP@' + WH, raw.trim()); Cfg.set('WA_SALES_ADMIN@' + WH, umum || '-');
    return PoNotif.sadminInfo_();
  },
  purch_: function(){ try { return Notify.purch_(); } catch (e) { return []; } },
  mgrSales_: function(){ try { return Notify.mgr_(); } catch (e) { return []; } },
  mgrWh_: function(){ try { return Notify.mgrWh_(); } catch (e) { return []; } },
  salesNum_: function(n){ try { return Notify.salesNum_(n); } catch (e) { return ''; } },
  /** kirim sekali saja: key disimpan di PO_NOTIF */
  once_: function(key, info){
    PoMon.ensure_();
    if (Db.where('PO_NOTIF', function(r){ return r.key === key; }).length) return false;
    Db.insert('PO_NOTIF', {key: key, po_no: str_(info && info.po_no), doc: str_(info && info.doc), kind: str_(info && info.kind), wh: WH, at: nowStr_()});
    return true;
  },
  kirim_: function(to, msg, info){
    var uniq = [], add = function(n){ if (n && uniq.indexOf(n) < 0) uniq.push(n); };
    (to || []).forEach(add); if (!uniq.length) return 0;
    Notify.queue_({to: uniq, msg: msg, doc: str_(info && info.doc), kind: str_(info && info.kind) || 'PO', sales: str_(info && info.sales), sales_match: !!(info && info.sales_match), n: 0});
    return uniq.length;
  },
  link_: function(){ var u = PoNotif.cfg_('APP_URL'); return u ? '\nBuka: ' + u : ''; },
  /** angka ringkas untuk pesan WA (tanpa bergantung pada helper laporan) */
  n_: function(v){ var x = round_(num_(v)); return String(x).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); },
  tgl_: function(d){ d = normDate_(d); if (!d) return '-'; var p = d.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; },

  /* ---------- 1. GIR tersambung ke PO ---------- */
  /** dipanggil setelah GIR baru tersambung ke PO (Input GIR manual atau sambung otomatis) */
  afterGir_: function(poNo, docNo, jenis){
    PoNotif.lastJenis_ = str_(jenis) || 'GIR';
    if (!PoNotif.on_()) return;
    var p = null; try { p = PoMon.build_().filter(function(x){ return x.po_no === poNo; })[0]; } catch (e) {}
    if (!p) return;
    try { PoNotif.datang_(p, docNo); } catch (e) {}
    try { if (p.open && p.kurang > 0 && p.rcv > 0) PoNotif.sisa_(p, docNo); } catch (e) {}
  },
  /** WA "barang PO sudah masuk gudang" ke sales pemilik SO + sales admin + manager sales */
  datang_: function(p, docNo){
    if (!p.so_no) return;                       // tanpa SO tidak ada yang menunggu di sisi sales
    if (!PoNotif.once_('DATANG|' + docNo + '|' + p.po_no, {po_no: p.po_no, doc: docNo, kind: 'PO_DATANG'})) return;
    var sales = '', so = null;
    try { so = Db.get('SO', p.so_no); } catch (e) {}
    if (so) sales = str_(so.sales);
    var sn = sales ? PoNotif.salesNum_(sales) : '';
    var to = []; if (sn) to.push(sn); PoNotif.sadmin_(p.so_no, p.wh).forEach(function(n){ to.push(n); }); PoNotif.mgrSales_().forEach(function(n){ to.push(n); });
    var sib = PoNotif.soRingkas_(p.so_no), L = [];
    L.push('*Barang PO sudah masuk gudang ' + WH + '*');
    L.push('SO ' + p.so_no + (p.customer ? ' · ' + p.customer : ''));
    L.push('PO ' + p.po_no + ' · ' + (PoNotif.lastJenis_ || 'GIR') + ' ' + docNo);
    p.items.slice(0, 8).forEach(function(i){ L.push('• ' + i.item + ' · ' + PoNotif.n_(i.rcv) + ' / ' + PoNotif.n_(i.qty) + ' ' + str_(i.uom) + (i.kurang > 0 ? ' (kurang ' + PoNotif.n_(i.kurang) + ')' : '')); });
    if (p.items.length > 8) L.push('dan ' + (p.items.length - 8) + ' item lain');
    L.push(p.full ? 'PO ini lengkap.' : 'PO ini belum lengkap, kurang ' + PoNotif.n_(p.kurang) + '.');
    if (sib.total > 1) {
      L.push('Progres SO: ' + sib.full + ' dari ' + sib.total + ' PO lengkap.');
      if (sib.sisa.length) L.push('Belum datang: ' + sib.sisa.slice(0, 6).join(', ') + (sib.sisa.length > 6 ? ', dll' : ''));
    }
    L.push(sib.full >= sib.total ? 'Semua barang SO sudah di gudang, siap dibuat DO.' : 'Siapkan DO bila customer mau kirim sebagian.');
    PoNotif.kirim_(to, L.join('\n') + PoNotif.link_(), {doc: docNo, kind: 'PO_DATANG', sales: sales, sales_match: !!sn});
  },
  /** ringkasan semua PO untuk satu SO */
  soRingkas_: function(soNo){
    var out = {total: 0, full: 0, sisa: []};
    try {
      PoMon.build_().forEach(function(x){
        if (PoMon.no_(x.so_no) !== PoMon.no_(soNo) || x.canceled) return;
        out.total++; if (x.full) out.full++; else out.sisa.push(x.po_no + (x.sap_closed ? ' (Closed SAP)' : ''));
      });
    } catch (e) {}
    return out;
  },
  /** WA "PO kurang supply, perlu keputusan" ke purchasing + sales admin */
  sisa_: function(p, docNo){
    if (!PoNotif.once_('SISA|' + p.po_no + '|' + docNo, {po_no: p.po_no, doc: docNo, kind: 'PO_SISA'})) return;
    var to = PoNotif.purch_().concat(PoNotif.sadmin_(p.so_no, p.wh)), L = [];
    L.push('*PO kurang supply · perlu keputusan*');
    L.push('PO ' + p.po_no + ' · ' + (p.wh || WH) + ' · ' + (PoNotif.lastJenis_ || 'GIR') + ' ' + docNo);
    if (p.so_no) L.push('SO ' + p.so_no + (p.customer ? ' · ' + p.customer : ''));
    p.items.forEach(function(i){ if (i.kurang > 0) L.push('• ' + i.item + ' · diterima ' + PoNotif.n_(i.rcv) + ' dari ' + PoNotif.n_(i.qty) + ' · *kurang ' + PoNotif.n_(i.kurang) + '*'); });
    L.push('Mohon tentukan sisanya: menyusul (isi estimasi week) atau dibatalkan (isi alasan).');
    L.push('Selama belum diputuskan, PO tetap terbuka dan masuk pengingat pagi.');
    PoNotif.kirim_(to, L.join('\n') + PoNotif.link_(), {doc: docNo, kind: 'PO_SISA'});
  },

  /* ---------- 2. pengingat pagi untuk purchasing ---------- */
  WH_LIST: function(){ return (typeof PoMon !== 'undefined' && PoMon.AUTO_WH) ? PoMon.AUTO_WH : ['WBJ21', 'WB11']; },
  TANPA_UPDATE_HARI: function(){ var n = 0; try { n = Math.round(num_(Cfg.get('PO_DIGEST_HARI'))); } catch (e) {} return n > 0 ? n : 3; },
  /** kumpulkan PO bermasalah di semua gudang yang dipantau */
  masalah_: function(){
    var today = todayStr_(), batas = PoNotif.TANPA_UPDATE_HARI(), out = {tanpa: [], lewat: [], urgent: [], putus: []};
    var pos = []; try { pos = PoMon.build_(); } catch (e) { return out; }
    var whs = PoNotif.WH_LIST();
    pos.forEach(function(p){
      if (!p.open || whs.indexOf(p.wh) < 0) return;
      var umurUpd = p.upd ? daysBetween_(p.upd.upd_date, today) : p.umur;
      if (!p.upd || umurUpd > batas) out.tanpa.push(p);
      if (p.lewat) out.lewat.push(p);
      if (p.urgent) out.urgent.push(p);
      if (p.belum_putus) out.putus.push(p);
    });
    return out;
  },
  baris_: function(p, today){
    var umurUpd = p.upd ? daysBetween_(p.upd.upd_date, today) : p.umur;
    var ket = !p.upd ? 'belum ada update' : PoMon.ST[p.upd.status] + ' ' + umurUpd + " hari lalu";
    if (p.belum_putus) ket += ' · kurang ' + PoNotif.n_(p.kurang) + ', sisa belum diputuskan';
    else if (p.lewat) ket += ' · lewat estimasi ' + PoNotif.tgl_(p.upd && p.upd.est_to);
    return 'PO ' + p.po_no + ' · ' + (p.wh || '-') + ' · ' + p.umur + ' hari · ' + ket;
  },
  digest_: function(){
    if (!PoNotif.on_()) return {ok: false, why: 'WA mati'};
    PoMon.ensure_();
    var m = PoNotif.masalah_(), today = todayStr_(), to = PoNotif.purch_();
    var n = m.tanpa.length + m.lewat.length + m.urgent.length + m.putus.length;
    if (!n) return {ok: true, kosong: true};
    var pick = {}, urut = [];
    [m.putus, m.lewat, m.urgent, m.tanpa].forEach(function(arr){ arr.forEach(function(p){ if (!pick[p.po_no]) { pick[p.po_no] = 1; urut.push(p); } }); });
    var L = ['*Monitoring PO · pagi ini*', 'PO terbuka di ' + PoNotif.WH_LIST().join(' + ') + ':'];
    L.push('• Tanpa update > ' + PoNotif.TANPA_UPDATE_HARI() + ' hari: ' + m.tanpa.length + ' PO');
    L.push('• Lewat estimasi: ' + m.lewat.length + ' PO');
    L.push('• Urgent > ' + PoMon.sla_() + ' hari: ' + m.urgent.length + ' PO');
    L.push('• Sisa belum diputuskan: ' + m.putus.length + ' PO');
    L.push('', '*Prioritas hari ini*');
    urut.slice(0, 8).forEach(function(p, i){ L.push((i + 1) + '. ' + PoNotif.baris_(p, today)); });
    if (urut.length > 8) L.push('… dan ' + (urut.length - 8) + ' PO lainnya');
    L.push('', 'Update: Monitoring PO → klik PO → Update status.'.replace(/\s+$/, ''));
    var sent = PoNotif.kirim_(to, L.join('\n') + PoNotif.link_(), {kind: 'PO_DIGEST'});
    /* eskalasi: urgent DAN tanpa update - ke manager WH gudang terkait */
    var esk = {};
    m.urgent.forEach(function(p){ if (m.tanpa.some(function(z){ return z.po_no === p.po_no; })) (esk[p.wh] = esk[p.wh] || []).push(p); });
    Object.keys(esk).forEach(function(w){
      var arr = esk[w], E = ['*Eskalasi PO · ' + w + '*', arr.length + ' PO urgent (> ' + PoMon.sla_() + ' hari) dan belum ada update purchasing > ' + PoNotif.TANPA_UPDATE_HARI() + ' hari:'];
      arr.slice(0, 10).forEach(function(p){ E.push('• ' + PoNotif.baris_(p, today)); });
      if (arr.length > 10) E.push('dan ' + (arr.length - 10) + ' PO lain');
      try { PoNotif.inWh_(w, function(){ PoNotif.kirim_(PoNotif.mgrWh_(), E.join('\n') + PoNotif.link_(), {kind: 'PO_ESKALASI'}); }); } catch (e) {}
    });
    return {ok: true, n: n, to: sent, eskalasi: Object.keys(esk)};
  },
  inWh_: function(w, fn){ return (w && w !== WH) ? Wh.with(w, fn) : fn(); },

  /* ---------- 3. data PR List belum di-import ---------- */
  imporCek_: function(){
    if (!PoNotif.on_()) return {ok: false, why: 'WA mati'};
    PoMon.ensure_(); var inf = PoMon.imporInfo_(), batas = 1;
    try { var b = Math.round(num_(Cfg.get('PO_IMPORT_HARI'))); if (b > 0) batas = b; } catch (e) {}
    if (inf.at && inf.umur !== null && inf.umur <= batas) return {ok: true, segar: true, umur: inf.umur};
    var L = ['*Data PR List belum di-import*'];
    L.push(inf.at ? 'Import terakhir: ' + String(inf.at).slice(0, 16).replace('T', ' ') + (inf.by ? ' oleh ' + inf.by : '') + ' (' + inf.umur + ' hari lalu).' : 'Belum pernah ada import PR List.');
    L.push('PO dan PR baru dari SAP belum masuk Monitoring PO, jadi angka di layar belum tentu mutakhir.');
    L.push('Unduh PR List dari SAP → Monitoring PO → Import Excel → Cek file → Simpan hasil impor.');
    var to = PoNotif.purch_().concat(PoNotif.mgrWh_());
    PoNotif.kirim_(to, L.join('\n') + PoNotif.link_(), {kind: 'PO_IMPORT'});
    return {ok: true, umur: inf.umur, to: to.length};
  },

  /* ---------- 4. draft Inbound di gudang tujuan ---------- */
  JENIS_: {VENDOR: 'VENDOR', ECOM: 'ECOMMERCE', JKT: 'ANTAR_WH', WH: 'ANTAR_WH'},
  /** a: {sumber, carrier, resi, koli, eta, note, gir_jkt, toko, items:[{item, qty}]}. Mengembalikan No inbound atau ''. */
  inbound_: function(poNo, a){
    a = a || {}; if (typeof Inbound === 'undefined') return '';
    var p = null; try { p = PoMon.build_().filter(function(x){ return x.po_no === poNo; })[0]; } catch (e) {}
    var wh = (p && p.wh) || WH; if (PoNotif.WH_LIST().indexOf(wh) < 0) return '';
    var jenis = PoNotif.JENIS_[str_(a.sumber).toUpperCase()] || 'VENDOR';
    var sk = str_(a.sumber).toUpperCase();
    var src = sk === 'WH' ? 'Gudang ' + (str_(a.toko) || '?') : jenis === 'ANTAR_WH' ? 'WHS Jakarta' : (str_(a.toko) || 'Vendor PO ' + poNo);   // nama vendor tidak ada di file PR List; admin WH bisa melengkapi di Inbound
    var items = Array.isArray(a.items) && a.items.length ? a.items : (p ? p.items.map(function(i){ return {item: i.item, qty: i.kurang > 0 ? i.kurang : i.qty}; }) : []);
    if (!items.length) return '';
    var no = '';
    PoNotif.inWh_(wh, function(){
      Inbound.ensure_();
      var sudah = Db.all('INBOUND').filter(function(x){ return x.status !== 'BATAL' && String(x.note || '').indexOf('PO ' + poNo) >= 0; });
      if (sudah.length) { no = sudah[0].no; return; }                      // sudah ada draft untuk PO ini
      no = Inbound.nextNo_();
      var nm = {}; Db.all('ITEM').forEach(function(i){ nm[i.code] = i; });
      var row = Db.insert('INBOUND', {no: no, jenis: jenis, source: src, ref_doc: str_(a.gir_jkt), carrier: str_(a.carrier), resi_no: str_(a.resi), koli_exp: round_(num_(a.koli)),
        in_date: '', status: 'DRAFT', eta: normDate_(a.eta), sales: '', note: 'Dari update purchasing · PO ' + poNo + (p && p.so_no ? ' · SO ' + p.so_no : '') + (a.note ? ' · ' + str_(a.note) : ''),
        created_by: who_(), created_at: nowStr_()});
      items.forEach(function(it){
        var i = nm[it.item] || {};
        Db.insert('INBOUND_LINE', {inb_id: row.inb_id, ref_doc: str_(a.gir_jkt), item: it.item, name: str_(i.name), uom: str_(i.uom), qty_exp: round_(num_(it.qty)), counted: false});
      });
    });
    return no;
  },

  /* ---------- 5. email follow-up ke tim WH Jakarta ---------- */
  /** gudang asal yang di-follow up: 'JKT' (WHS Jakarta, bawaan) atau kode gudang lain (WB11, WBJ35, ...) */
  asal_: function(a){ var v = str_((a || {}).asal).toUpperCase(); return v || 'JKT'; },
  asalNama_: function(asal){ return asal === 'JKT' ? 'WHS Jakarta' : 'gudang ' + PoMon.whName_(asal); },
  /** alamat email tim gudang asal: EMAIL_WH_JKT untuk Jakarta, EMAIL_WH_<KODE> untuk gudang lain (mis. EMAIL_WH_WB11) */
  asalEmail_: function(asal){ return {to: PoNotif.cfg_('EMAIL_WH_' + asal), cc: PoNotif.cfg_('EMAIL_WH_' + asal + '_CC') || PoNotif.cfg_('EMAIL_WH_JKT_CC')}; },
  /** PO yang barangnya dari gudang asal itu dan belum lengkap. a: {po_no?, semua?, asal?} */
  jktPos_: function(a){
    a = a || {}; var no = PoMon.noPo_(a.po_no), out = [], semua = bool_(a.semua), whs = PoNotif.WH_LIST(), asal = PoNotif.asal_(a);
    PoMon.build_().forEach(function(p){
      if (no) { if (p.po_no === no) out.push(p); return; }
      if (!p.open || p.canceled || whs.indexOf(p.wh) < 0) return;
      if (p.kurang <= 0) return;
      if (!semua && !(asal === 'JKT' ? p.sumber === 'JKT' : (p.sumber === 'WH' && p.src_wh === asal))) return;
      out.push(p);
    });
    out.sort(function(x, y){ return y.umur - x.umur; });
    return out;
  },
  esc_: function(t){ return String(t === null || t === undefined ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },
  /** susun email (tidak mengirim). a: {po_no?, semua?, catatan?} -> {subject, html, text, to, cc, n, n_item, qty} */
  email_: function(a){
    need_('pomon'); PoMon.ensure_(); a = a || {};
    var asal = PoNotif.asal_(a), asalNm = PoNotif.asalNama_(asal), asalSapa = asal === 'JKT' ? 'Tim WHS Jakarta' : 'Tim ' + asalNm;
    var pos = PoNotif.jktPos_(a); assert_(pos.length, 'Tidak ada PO dari ' + asalNm + ' yang kurang supply. Isi dulu Sumber PO di Update status, atau centang "sertakan semua PO kurang".');
    var E = PoNotif.esc_, today = todayStr_(), wh = pos[0].wh || WH, whNama = wh;
    try { var w = Wh.get_ && Wh.get_(wh); if (w && w.name) whNama = w.name + ' (' + wh + ')'; } catch (e) {}
    var nItem = 0, qty = 0, baris = [], txt = [];
    pos.forEach(function(p){
      var ship = (p._ship && p._ship[0]) || {}, sisa = {};
      (p._sisa || []).forEach(function(z){ sisa[z.item] = z; });
      p.items.forEach(function(i){
        if (i.kurang <= 0) return; nItem++; qty = round_(qty + i.kurang);
        var z = sisa[i.item] || {}, ket = z.aksi === 'SUSUL' ? 'Menyusul' + (z.est_to ? ' s/d ' + PoNotif.tgl_(z.est_to) : '') : z.aksi === 'BATAL' ? 'Dibatalkan' : (p.upd ? PoMon.ST[p.upd.status] : 'Belum ada update');
        baris.push([p.po_no, PoNotif.tgl_(p.po_date), p.umur + ' hari', p.so_no || '-', p.customer || '-', i.item, i.name || '', PoNotif.n_(i.qty) + ' ' + str_(i.uom), PoNotif.n_(i.rcv), PoNotif.n_(i.kurang), str_(ship.gir_jkt) || '-', ship.eta ? PoNotif.tgl_(ship.eta) : '-', ket]);
        txt.push('- PO ' + p.po_no + ' (' + PoNotif.tgl_(p.po_date) + ', ' + p.umur + ' hari) · ' + i.item + ' ' + (i.name || '') + ' · PO ' + PoNotif.n_(i.qty) + ', diterima ' + PoNotif.n_(i.rcv) + ', KURANG ' + PoNotif.n_(i.kurang) + (str_(ship.gir_jkt) ? ' · GI/IT ' + ship.gir_jkt : '') + ' · ' + ket);
      });
    });
    assert_(baris.length, 'PO ini sudah lengkap, tidak ada kekurangan untuk difollow up.');
    var judul = 'Follow up kekurangan supply dari ' + asalNm + ' - ' + pos.length + ' PO, ' + nItem + ' item (' + wh + ', ' + PoNotif.tgl_(today) + ')';
    var pembuka = 'Mohon bantuan konfirmasi untuk kekurangan barang berikut. Barang sudah dibuatkan PO dan dipenuhi dari ' + asalNm + ', namun sampai hari ini jumlah yang diterima di gudang ' + whNama + ' masih kurang.';
    var catatan = str_(a.catatan);
    var minta = ['Mohon diinformasikan kembali:',
      '1. Tanggal kirim sisa barang, atau estimasi minggu pengiriman.',
      '2. Nomor GI / IT dan nomor resi pengirimannya.',
      '3. Bila stok di ' + (asal === 'JKT' ? 'Jakarta' : asalNm) + ' kosong, mohon konfirmasi agar sisanya kami tutup dan dicarikan sumber lain.'];
    var head = ['No PO', 'Tgl PO', 'Umur', 'No SO', 'Customer', 'Kode item', 'Deskripsi', 'Qty PO', 'Diterima', 'Kurang', 'GI/IT asal', 'ETA', 'Status terakhir'];
    var css = 'border:1px solid #ccc;padding:6px 8px;font-size:13px;';
    var html = '<div style="font-family:Arial,Helvetica,sans-serif;color:#111;font-size:14px;line-height:1.5">'
      + '<p>Yth. ' + E(asalSapa) + ',</p><p>' + E(pembuka) + '</p>'
      + (catatan ? '<p>' + E(catatan) + '</p>' : '')
      + '<table style="border-collapse:collapse;border:1px solid #ccc"><thead><tr>'
      + head.map(function(x){ return '<th style="' + css + 'background:#f0f0f0;text-align:left">' + E(x) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + baris.map(function(r){ return '<tr>' + r.map(function(c, i){ return '<td style="' + css + (i >= 7 && i <= 9 ? 'text-align:right;' : '') + (i === 9 ? 'color:#b42318;font-weight:bold;' : '') + '">' + E(c) + '</td>'; }).join('') + '</tr>'; }).join('')
      + '</tbody></table>'
      + '<p style="margin-top:14px"><b>Total kekurangan: ' + PoNotif.n_(qty) + ' unit dari ' + nItem + ' item (' + pos.length + ' PO).</b></p>'
      + '<p>' + minta.map(E).join('<br>') + '</p>'
      + '<p>Terima kasih atas bantuannya.</p>'
      + '<p style="color:#666;font-size:12px">Dikirim dari WMS ' + E(whNama) + ' · data per ' + E(PoNotif.tgl_(today)) + '</p></div>';
    var text = ['Yth. ' + asalSapa + ',', '', pembuka, ''].concat(catatan ? [catatan, ''] : [])
      .concat(txt, ['', 'Total kekurangan: ' + PoNotif.n_(qty) + ' unit dari ' + nItem + ' item (' + pos.length + ' PO).', ''], minta, ['', 'Terima kasih atas bantuannya.', '', 'WMS ' + whNama + ' · data per ' + PoNotif.tgl_(today)]).join('\n');
    var em = PoNotif.asalEmail_(asal);
    return {subject: judul, html: html, text: text, to: em.to, cc: em.cc, asal: asal, asal_nama: asalNm, n: pos.length, n_item: nItem, qty: qty, po: pos.map(function(p){ return p.po_no; })};
  },
  /** kirim email lewat akun Apps Script. a: {po_no?, semua?, catatan?, to?, cc?} */
  emailKirim_: function(a){
    need_('poupd'); a = a || {}; var m = PoNotif.email_(a);
    var to = str_(a.to) || m.to, cc = str_(a.cc) || m.cc;
    assert_(to, 'Alamat email ' + m.asal_nama + ' belum diisi (config EMAIL_WH_' + m.asal + ') atau isi di kolom Kepada');
    var opt = {htmlBody: m.html, name: 'WMS ' + WH}; if (cc) opt.cc = cc;
    MailApp.sendEmail(to, m.subject, m.text, opt);
    try { PoMon.ensure_(); Db.insert('PO_NOTIF', {key: 'EMAIL' + m.asal + '|' + nowStr_() + '|' + m.po.join(','), po_no: m.po[0], doc: '', kind: 'EMAIL_' + m.asal, wh: WH, at: nowStr_()}); } catch (e) {}
    return {ok: true, to: to, cc: cc, n: m.n, n_item: m.n_item, subject: m.subject};
  },

  /* ---------- trigger ---------- */
  /** pasang / cek trigger harian. Aman dijalankan berulang. */
  pasang_: function(){
    var want = [['poDigest', 7], ['poImportCheck', 8]], out = [];
    var all = ScriptApp.getProjectTriggers();
    want.forEach(function(w){
      var ada = all.filter(function(t){ return t.getHandlerFunction() === w[0]; });
      if (ada.length === 1) { out.push(w[0] + ': sudah ada'); return; }
      ada.forEach(function(t){ ScriptApp.deleteTrigger(t); });
      ScriptApp.newTrigger(w[0]).timeBased().atHour(w[1]).nearMinute(w[1] === 7 ? 30 : 0).everyDays(1).inTimezone(Session.getScriptTimeZone()).create();
      out.push(w[0] + ': dipasang jam ' + w[1] + (w[1] === 7 ? ':30' : ':00'));
    });
    return {ok: true, trigger: out};
  }
};

/* fungsi global untuk trigger waktu */
function poDigest(){ try { resetState_(); } catch (e) {} var r = PoNotif.digest_(); try { Db.flush(); } catch (e) {} return r; }
function poImportCheck(){ try { resetState_(); } catch (e) {} var r = PoNotif.imporCek_(); try { Db.flush(); } catch (e) {} return r; }
function poNotifPasang(){ return PoNotif.pasang_(); }

/** ===== Pendaftaran mandiri ===== */
(function(){
  try {
    [['WA_PO', 'Y', 'Monitoring PO: kirim WA barang datang / sisa supply / pengingat purchasing. Y atau N (butuh WA_ON = Y)'],
     ['WA_SALES_ADMIN', '', 'WhatsApp: nomor sales admin UMUM (cadangan bila SO tidak cocok dengan daftar sales admin), pisahkan koma'],
     ['WA_SADMIN_MAP', '', 'WhatsApp: daftar sales admin, satu per baris Nama=0812xxx (opsional: | Sales A, Sales B). Diatur di menu WhatsApp per gudang'],
     ['PO_DIGEST_HARI', '3', 'Monitoring PO: PO tanpa update lebih dari N hari masuk pengingat pagi ke purchasing'],
     ['PO_IMPORT_HARI', '1', 'Monitoring PO: pengingat bila data PR List belum di-import lebih dari N hari'],
     ['EMAIL_WH_JKT', '', 'Monitoring PO: alamat email tim WHS Jakarta untuk follow up kekurangan supply (pisahkan koma)'],
     ['EMAIL_WH_JKT_CC', '', 'Monitoring PO: alamat CC email follow up WHS Jakarta (mis. purchasing, manager sales)']].forEach(function(c){
      if (!EXTRA_CONFIG.some(function(x){ return x[0] === c[0]; })) EXTRA_CONFIG.push(c);
    });
  } catch (e) {}
  try {
    var A = {
      'po.digest':  {p: 'poupd', fn: function(){ return PoNotif.digest_(); }},
      'po.notifSet': {w: 1, p: 'config', fn: function(){ return PoNotif.pasang_(); }},
      'po.email':     {p: 'pomon', fn: function(a){ return PoNotif.email_(a); }},
      'po.emailKirim': {w: 1, p: 'poupd', fn: function(a){ return PoNotif.emailKirim_(a); }},
      'wa.sadmin':    {p: 'koreksi', fn: function(){ return PoNotif.sadminInfo_(); }},
      'wa.sadminSet': {w: 1, p: 'koreksi', fn: function(a){ return PoNotif.sadminSet_(a); }}
    };
    Object.keys(A).forEach(function(k){ if (!API[k]) API[k] = A[k]; });
  } catch (e) {}
})();
