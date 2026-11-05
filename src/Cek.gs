/** Cek.gs - cek kesiapan WMS per gudang, sekali jalan. Hanya membaca, tidak mengubah data.
 *
 *  Dipakai untuk: (1) memastikan semua file tambahan terpasang dan urutannya benar setelah New version,
 *  (2) go-live gudang baru (Balikpapan, Berau): pengguna per peran, data stok, SO, BIN, nomor WA, email.
 *
 *  Cara pakai:
 *   - dari editor: jalankan cekWms() -> hasil di Execution log (dan dikembalikan sebagai tabel);
 *   - dari aplikasi (Manager): menu Mode Manager > Cek kesiapan (blok tempel cek-snippet di Index).
 *  Letakkan PALING BAWAH (setelah Demo.gs).
 */
var Cek = {
  out_: null,
  add_: function(area, wh, item, st, info){ Cek.out_.push({area: area, wh: wh || '', item: item, st: st, info: info || ''}); },
  /** status: OK | PERLU (harus dibereskan sebelum dipakai) | SARAN (sebaiknya) | INFO */
  ok_: function(cond, area, wh, item, bad, info, badSt){ Cek.add_(area, wh, item, cond ? 'OK' : (badSt || 'PERLU'), cond ? (info || '') : bad); },

  /* ---------- 1. file tambahan & urutan pemasangan ---------- */
  pasang_: function(){
    var A = (typeof API !== 'undefined') ? API : {};
    var tag = function(name, t){ return !!(A[name] && A[name].fn && A[name].fn[t]); };
    var has = function(name){ return !!A[name]; };
    var L = [
      ['Antrean.gs', has('trk.pending'), 'API trk.pending tidak ada'],
      ['ValPartial.gs / PrePick.gs', has('prepick.list'), 'API prepick.* tidak ada'],
      ['ItPack.gs', tag('track.tasks', '__it'), 'IT keluar belum ikut Checking & Packing'],
      ['FotoItem.gs', has('item.fotoUpload'), 'API item.foto* tidak ada'],
      ['PoMon.gs', has('po.list'), 'Monitoring PO tidak terpasang'],
      ['PoNotif.gs', has('po.email'), 'Notifikasi PO tidak terpasang'],
      ['PoPickup.gs', has('pu.list'), 'Pick up antar cabang tidak terpasang'],
      ['PoLacak.gs', has('po.lacak'), 'Lacak PO tidak terpasang'],
      ['PoMasuk.gs', has('pur.masuk'), 'Barang masuk (purchasing) tidak terpasang'],
      ['PoBayar.gs (di bawah PoLacak.gs)', has('pay.list') && tag('po.lacak', '__bayar'), has('pay.list') ? 'PoBayar.gs ada tapi letaknya di atas PoLacak.gs: status bayar tidak ikut Lacak PO' : 'Pembayaran PO tidak terpasang'],
      ['SiapKirim.gs (di bawah PoLacak.gs)', has('sk.list') && tag('po.lacak', '__sk') && tag('track.detail', '__sk'), has('sk.list') ? 'SiapKirim.gs ada tapi letaknya di atas PoLacak.gs' : 'DO siap kirim tertahan tidak terpasang'],
      ['PubPo.gs (di bawah file Pub)', typeof Pub !== 'undefined' && !!(Pub.search && Pub.search.__po), typeof Pub === 'undefined' ? 'file Pub tidak ditemukan' : 'PubPo.gs belum ada atau letaknya di atas file Pub: halaman umum masih 6 tahap'],
      ['Demo.gs (paling bawah)', typeof Demo !== 'undefined' && !!(PoMon.build_ && PoMon.build_.__demo), 'Demo.gs belum terpasang (gudang DEMO tidak dipagari)', 'SARAN']
    ];
    L.push(['PoSisa.gs (PO datang sebagian)', has('po.sisa') && !!(PoMon.build_ && PoMon.build_.__sisa), has('po.sisa') ? 'PoSisa.gs ada tapi letaknya di atas PoMon.gs' : 'belum terpasang: tab Datang sebagian tidak ada', 'SARAN']);
    L.push(['GirSap.gs (GIR SAP -> ledger)', has('gir.sap'), 'belum terpasang: GIR di PR List yang belum diinput tidak terdeteksi', 'SARAN']);
    L.push(['Jadwal.gs (jadwal gabungan)', typeof Jadwal !== 'undefined', 'belum terpasang: trigger masih terpisah-pisah', 'SARAN']);
    var tanpaPerf = Object.keys(A).filter(function(n){ return A[n] && A[n].fn && !A[n].fn.__perf2; });
    if (typeof Perf !== 'undefined' && Perf.__shim) L.push(['Perf.gs bawaan', false, 'Perf.gs asli hilang / tertimpa: pulihkan dari Project history. Aplikasi tetap jalan, catatan kinerja mati.']);
    L.push(['Cepat.gs (PALING bawah)', typeof Perf2 !== 'undefined' && !tanpaPerf.length, typeof Perf2 === 'undefined' ? 'belum terpasang: layar tanpa cache, risiko error "Cannot read properties of null"' : 'ada file di bawah Cepat.gs (API tanpa cache: ' + tanpaPerf.slice(0, 6).join(', ') + (tanpaPerf.length > 6 ? ' dst' : '') + '). Pindahkan Cepat.gs ke paling bawah']);
    L.forEach(function(x){ Cek.ok_(x[1], 'File & urutan', '', x[0], x[2], '', x[3]); });
    if (typeof Perf2 !== 'undefined') { try { Db.all('WAREHOUSE'); } catch (e) {} Cek.ok_(Perf2.hookSeen, 'File & urutan', '', 'Db.gs versi cache tabel', 'Db.gs belum diganti versi baru: cache tabel belum aktif (layar tetap membaca sheet tiap klik)', '', 'SARAN'); }
    /* menu yang dimuat saat dibuka (UiMod.gs + file Mod_*.html) */
    if (typeof UiMod === 'undefined') Cek.add_('File & urutan', '', 'UiMod.gs', 'PERLU', 'belum terpasang: menu Titipan, Kendaraan, Stok manual, Inbound/GIR, Mode Manager tidak bisa dibuka');
    else {
      var hilang = UiMod.NAMA.filter(function(n){ try { HtmlService.createHtmlOutputFromFile('Mod_' + n); return false; } catch (e) { return true; } });
      Cek.ok_(!hilang.length, 'File & urutan', '', 'File Mod_*.html (' + UiMod.NAMA.length + ' file)', 'belum ditambahkan: ' + hilang.map(function(n){ return 'Mod_' + n; }).join(', '));
    }
  },

  /* ---------- 2. jadwal otomatis ---------- */
  trigger_: function(){
    var fs = [];
    try { fs = ScriptApp.getProjectTriggers().map(function(t){ return t.getHandlerFunction(); }); } catch (e) { Cek.add_('Jadwal', '', 'Daftar trigger', 'INFO', 'tidak bisa dibaca dari sesi ini (jalankan cekWms dari editor)'); return; }
    [['poDigest', 'Digest PO pagi ke purchasing', 'PERLU', 'jalankan poNotifPasang()'],
     ['poImportCheck', 'Pengingat impor PR/PO basi', 'PERLU', 'jalankan poNotifPasang()'],
     ['siapKirimCek', 'WA DO siap kirim tertahan', 'SARAN', 'jalankan siapKirimPasang()'],
     ['prepickBersih', 'Hapus foto pre-pick > 3 hari', 'SARAN', 'pasang trigger harian untuk prepickBersih'],
     ['poSrcSync', 'Tarik PR List dari Google Sheet tiap jam', (typeof PoSheet !== 'undefined' && PoSheet.src_()) ? 'PERLU' : 'SARAN', 'Monitoring PO > Import > Pasang jadwal tiap 1 jam'],
     ['ledgerSrcSync', 'Tarik ledger dari Google Sheet tiap jam', 'SARAN', 'Update Ledger > Sumber ledger > Pasang jadwal tiap 1 jam']].forEach(function(x){
      var n = fs.filter(function(f){ return f === x[0]; }).length;
      Cek.add_('Jadwal', '', x[1] + ' (' + x[0] + ')', n === 1 ? 'OK' : (n > 1 ? 'PERLU' : x[2]), n === 1 ? '' : n > 1 ? 'terpasang ' + n + ' kali, hapus yang dobel' : x[3]);
    });
    Cek.add_('Jadwal', '', 'Semua trigger aktif', 'INFO', fs.length ? fs.join(', ') : 'tidak ada');
  },

  /* ---------- 3. hub ---------- */
  hub_: function(){
    var users = Db.all('USER').filter(function(u){ return bool_(u.active) || u.active === true; });
    var role = function(r){ return users.filter(function(u){ return u.role === r && !/@demo\.wms$/i.test(u.email); }).length; };
    Cek.ok_(role('PURCHASING') > 0, 'Akun', '', 'Purchasing', 'belum ada akun PURCHASING', role('PURCHASING') + ' akun');
    Cek.ok_(role('FINANCE') > 0, 'Akun', '', 'Finance (input bayar PO)', 'belum ada akun FINANCE', role('FINANCE') + ' akun', 'SARAN');
    Cek.ok_(role('SALES_ADMIN') > 0, 'Akun', '', 'Sales Admin', 'belum ada akun SALES_ADMIN', role('SALES_ADMIN') + ' akun');
    /* email dobel / salah ketik */
    var seen = {}, dobel = [], salah = [];
    users.forEach(function(u){
      var e = String(u.email || '').toLowerCase().trim();
      if (!/^[^@\s,]+@[^@\s,]+\.[a-z]{2,}$/.test(e)) salah.push(u.email);
      var k = e.replace(/,/g, '.'); if (seen[k]) dobel.push(u.email); seen[k] = 1;
    });
    Cek.ok_(!salah.length, 'Akun', '', 'Format email pengguna', 'email tidak valid: ' + salah.join(', ') + ' (nonaktifkan / perbaiki)');
    Cek.ok_(!dobel.length, 'Akun', '', 'Pengguna dobel', 'dobel: ' + dobel.join(', '));
    try { var pk = str_(Cfg.get('PUBLIC_TRACK_KEY')); Cek.ok_(!!pk, 'Tracking umum', '', 'Link tracking umum', 'belum dibuat (Pengaturan > Tracking umum > Buat link)'); } catch (e) {}
    try {
      var ii = PoMon.imporInfo_();
      Cek.add_('Monitoring PO', '', 'Impor PR / PO terakhir', ii.umur === null ? 'PERLU' : ii.umur > 2 ? 'PERLU' : 'OK', ii.umur === null ? 'belum pernah impor' : ii.at + ' (' + ii.umur + ' hari lalu)');
    } catch (e) {}
  },

  /* ---------- 4. per gudang ---------- */
  gudang_: function(w){
    var code = str_(w.code).toUpperCase(), A = 'Gudang ' + code;
    var users = Db.all('USER').filter(function(u){ return (bool_(u.active) || u.active === true) && !/@demo\.wms$/i.test(u.email); });
    var di = function(u){ var s = str_(u.whs).toUpperCase(); return !s || s.split(/[,;\s]+/).indexOf(code) >= 0; };
    var n = function(rs){ return users.filter(function(u){ return rs.indexOf(u.role) >= 0 && di(u) && str_(u.whs); }).length; };
    Cek.ok_(n(['ADMIN_WH', 'KOORDINATOR']) > 0, A, code, 'Admin / Koordinator gudang', 'belum ada akun ADMIN_WH / KOORDINATOR dengan gudang ' + code, n(['ADMIN_WH', 'KOORDINATOR']) + ' akun');
    Cek.ok_(n(['OPERATOR', 'HELPER_GUDANG']) > 0, A, code, 'Operator / helper (pick, checking, packing)', 'belum ada akun OPERATOR / HELPER_GUDANG dengan gudang ' + code + ' (Checking & Packing tidak ada yang mengerjakan)', n(['OPERATOR', 'HELPER_GUDANG']) + ' akun');
    var kur = n(['KURIR']);
    Cek.add_(A, code, 'Driver (KURIR)', kur ? 'OK' : 'INFO', kur ? kur + ' akun' : 'tidak ada driver: status Dikirim / Diterima diisi admin');
    Cek.ok_(n(['MANAGER']) > 0, A, code, 'Manager gudang', 'belum ada akun MANAGER yang memegang gudang ' + code, n(['MANAGER']) + ' akun', 'SARAN');
    var r = Wh.with(code, function(){
      var o = {};
      try { var snaps = Db.all('STOCK_SNAP').map(function(s){ return String(s.data_at || s.uploaded_at); }).sort(); o.snap = snaps.slice(-1)[0] || ''; } catch (e) { o.snap = ''; }
      try { o.stok = Db.all('STOCK_TODAY').length; } catch (e) { o.stok = 0; }
      try { o.item = Db.all('ITEM').length; } catch (e) { o.item = 0; }
      try { o.bin = Db.all('BIN').length; } catch (e) { o.bin = 0; }
      try { var so = Db.all('SO'); o.so = so.length; o.so_last = so.map(function(s){ return String(s.created_at || s.so_date || ''); }).sort().slice(-1)[0] || ''; o.so_val = so.filter(function(s){ return s.validated === true || bool_(s.validated); }).length; } catch (e) { o.so = 0; }
      try {
        var since = addDays_(todayStr_(), -7), dos = Db.where('DOC', function(d){ return d.type === 'DO' && normDate_(d.doc_date) >= since; });
        o.do7 = dos.length; o.void7 = dos.filter(function(d){ return d.status === 'VOID'; }).length;
        o.baru7 = dos.filter(function(d){ return d.status === 'BARU'; }).length;
        var tr = {}; Db.all('TRACK').forEach(function(t){ if (t.step === 'PACK' || t.step === 'PICK_MULAI') tr[t.doc_id] = 1; });
        o.trk7 = dos.filter(function(d){ return tr[d.doc_id]; }).length;
        o.tgl_aneh = Db.where('DOC', function(d){ var t = normDate_(d.doc_date); return t && (t < '2020-01-01' || t > addDays_(todayStr_(), 30)); }).map(function(d){ return d.doc_no; }).slice(0, 8);
      } catch (e) {}
      try { o.sk = (typeof SiapKirim !== 'undefined') ? SiapKirim.semua_().filter(function(x){ return x.level === 'perlu' || x.level === 'lewat'; }).length : null; } catch (e) { o.sk = null; }
      try { o.wa = (typeof Notify !== 'undefined' && Notify.mgrWh_) ? (Notify.mgrWh_() || []).length : null; } catch (e) { o.wa = null; }
      return o;
    });
    var umur = r.snap ? daysBetween_(String(r.snap).slice(0, 10), todayStr_()) : null;
    Cek.add_(A, code, 'Stock Today (upload SAP)', !r.stok ? 'PERLU' : umur > 1 ? 'PERLU' : 'OK', !r.stok ? 'belum ada data stok' : r.stok + ' item · data ' + r.snap + (umur > 1 ? ' (' + umur + ' hari lalu, upload ulang)' : ''));
    Cek.ok_(r.item > 0, A, code, 'Master item', 'master item kosong', r.item + ' item');
    Cek.ok_(r.bin > 0, A, code, 'Master BIN', 'BIN kosong: rekomendasi bin Inbound dan label rak belum jalan', r.bin + ' bin', 'SARAN');
    Cek.add_(A, code, 'Sales Order', r.so ? 'OK' : 'PERLU', r.so ? r.so + ' SO · ' + r.so_val + ' divalidasi · terakhir ' + r.so_last : 'belum ada SO');
    if (r.do7 !== undefined) {
      Cek.add_(A, code, 'DO 7 hari terakhir', 'INFO', r.do7 + ' DO · ' + r.baru7 + ' masih siap kirim · ' + r.void7 + ' VOID');
      Cek.ok_(!r.do7 || r.void7 / r.do7 < 0.2, A, code, 'DO VOID 7 hari', r.void7 + ' dari ' + r.do7 + ' DO di-VOID (' + Math.round(r.void7 / r.do7 * 100) + '%), cek apakah impor dobel', '', 'SARAN');
      Cek.ok_(!r.do7 || r.trk7 > 0, A, code, 'Checking & Packing dipakai', 'dari ' + r.do7 + ' DO seminggu terakhir tidak ada satu pun yang dicatat pick / packing', r.trk7 + ' dari ' + r.do7 + ' DO tercatat', 'SARAN');
      Cek.ok_(!(r.tgl_aneh || []).length, A, code, 'Tanggal DO', 'tanggal DO tidak wajar (salah ketik tahun): ' + (r.tgl_aneh || []).join(', '), '', 'SARAN');
    }
    if (r.sk !== null) Cek.ok_(!r.sk, A, code, 'DO siap kirim tanpa alasan', r.sk + ' DO sudah dipacking > batas hari tanpa alasan / lewat rencana kirim', '', 'SARAN');
    if (r.wa !== null) Cek.ok_(r.wa > 0, A, code, 'Nomor WA manager gudang', 'belum ada nomor WA manager untuk ' + code + ' (notifikasi gudang tidak terkirim)');
    try { var em = str_(Cfg.get('EMAIL_WH_' + code)); Cek.ok_(!!em, A, code, 'Email gudang (EMAIL_WH_' + code + ')', 'belum diisi: email permintaan barang dari Monitoring PO ke gudang ini tidak bisa dikirim', em, 'SARAN'); } catch (e) {}
    if (code === 'WB11') {
      try { var pp = (typeof PrePick !== 'undefined') ? PrePick.whList_() : []; Cek.ok_(pp.indexOf('WB11') >= 0 || pp.indexOf('*') >= 0, A, code, 'Rak outbound (pre-pick)', 'PREPICK_WH tidak memuat WB11'); } catch (e) {}
    }
  },

  jalan: function(a){
    Cek.out_ = [];
    a = a || {};
    try { Cek.pasang_(); } catch (e) { Cek.add_('File & urutan', '', 'cek', 'INFO', e.message); }
    try { Cek.trigger_(); } catch (e) {}
    try { Cek.hub_(); } catch (e) { Cek.add_('Hub', '', 'cek', 'INFO', e.message); }
    var whs = [];
    try { whs = Wh.rows_().filter(function(w){ return (w.active === true || bool_(w.active) || w.active === undefined) && str_(w.code).toUpperCase() !== 'DEMO'; }); } catch (e) {}
    if (a.wh) whs = whs.filter(function(w){ return str_(w.code).toUpperCase() === str_(a.wh).toUpperCase(); });
    whs.forEach(function(w){ try { Cek.gudang_(w); } catch (e) { Cek.add_('Gudang ' + w.code, w.code, 'cek', 'PERLU', 'gagal dibuka: ' + e.message); } });
    var n = {OK: 0, PERLU: 0, SARAN: 0, INFO: 0}; Cek.out_.forEach(function(x){ n[x.st] = (n[x.st] || 0) + 1; });
    return {at: nowStr_(), n: n, rows: Cek.out_};
  }
};

(function(){
  try { if (API && !API['sys.cek']) API['sys.cek'] = {p: 'koreksi', fn: function(a){ return Cek.jalan(a); }}; } catch (e) {}
})();

/** jalankan dari editor: hasil di Execution log */
function cekWms(wh){
  try { resetState_(); } catch (e) {}
  var r = Cek.jalan({wh: wh});
  var urut = {PERLU: 0, SARAN: 1, INFO: 2, OK: 3};
  r.rows.slice().sort(function(x, y){ return urut[x.st] - urut[y.st]; }).forEach(function(x){ Logger.log('[' + x.st + '] ' + x.area + ' · ' + x.item + (x.info ? ' · ' + x.info : '')); });
  Logger.log('Ringkas: ' + JSON.stringify(r.n));
  return r;
}
