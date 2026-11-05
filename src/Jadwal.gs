/** Jadwal.gs - SATU trigger untuk semua jadwal tambahan (wmsJam, tiap 1 jam), pengganti 6 trigger terpisah.
 *
 *  Kenapa: akun Gmail biasa punya batas total waktu trigger 90 menit / hari dan 20 trigger per script.
 *  Trigger terpisah yang jalan bersamaan juga saling berebut kunci (lock) dengan pengguna yang sedang input.
 *  Di sini semua pekerjaan berjalan BERURUTAN dalam satu eksekusi, tidak pernah dobel (penanda di cache),
 *  dan berhenti memulai pekerjaan baru setelah 4 menit (batas Apps Script 6 menit).
 *
 *  Pekerjaan:
 *    tiap jam, hanya jam kerja (config JADWAL_JAM_KERJA, bawaan 6-21):
 *      poSrcSync      tarik PR List (dilewati sendiri bila file tidak berubah)
 *      girSapSync     GIR di PR List (GIR Reference) yang belum ada di WMS -> diposting ke ledger bila aman
 *      ledgerSrcSync  tarik ledger lama per gudang (bila link diisi)
 *      poSisaCek      PO datang sebagian: eskalasi ke Manager, info SO bisa kirim sebagian, PO perlu ditutup di SAP
 *    sekali sehari (jalan di jam pertama >= jam target, jadi tidak terlewat walau trigger telat):
 *      prepickBersih  02:00   poDigest 07:00   poImportCheck 08:00   siapKirimCek 08:00
 *  Matikan satu pekerjaan: config JADWAL_OFF = nama pekerjaan, pisah koma (mis. ledgerSrcSync).
 *
 *  Pasang: jalankan jadwalPasang() SEKALI dari editor (atau tombol di Cek kesiapan). Trigger lama milik pekerjaan
 *  di atas dihapus otomatis; trigger lain (punyamu sendiri) TIDAK disentuh, hanya dilaporkan.
 *  Letakkan file ini di BAWAH PoSheet.gs, LedgerSrc.gs, SiapKirim.gs, PoNotif.gs, PrePick.gs, Cek.gs (sebelum Cepat.gs).
 */
var Jadwal = {
  JAM: [['poSrcSync', 'Tarik PR List'], ['girSapSync', 'GIR SAP belum di WMS -> ledger'], ['ledgerSrcSync', 'Tarik ledger lama'], ['poSisaCek', 'PO datang sebagian: eskalasi, SO, SAP']],
  HARIAN: [['prepickBersih', 2, 'Hapus foto pre-pick > 3 hari'], ['poDigest', 7, 'Digest PO pagi'], ['poImportCheck', 8, 'Pengingat impor PR basi'], ['siapKirimCek', 8, 'WA DO siap kirim tertahan']],
  BUDGET_MS: 240000,
  HANDLER: 'wmsJam',
  semua_: function(){ return Jadwal.JAM.map(function(x){ return x[0]; }).concat(Jadwal.HARIAN.map(function(x){ return x[0]; })); },

  /** daftar handler trigger (cache 10 menit, getProjectTriggers lambat) */
  handlers_: function(fresh){
    var c = null; try { c = CacheService.getScriptCache(); } catch (e) {}
    if (!fresh && c) { var v = c.get('jadwal:trg'); if (v) try { return JSON.parse(v); } catch (e) {} }
    var hs = []; try { hs = ScriptApp.getProjectTriggers().map(function(t){ return t.getHandlerFunction(); }); } catch (e) { return null; }
    try { if (c) c.put('jadwal:trg', JSON.stringify(hs), 600); } catch (e) {}
    return hs;
  },
  aktif_: function(){ var h = Jadwal.handlers_(); return !!(h && h.indexOf(Jadwal.HANDLER) >= 0); },
  off_: function(){ var s = ''; try { s = String(Cfg.get('JADWAL_OFF') || ''); } catch (e) {} return s.split(/[,; ]+/).filter(String); },
  jamKerja_: function(h){
    var s = '6-21'; try { s = String(Cfg.get('JADWAL_JAM_KERJA') || '6-21'); } catch (e) {}
    var m = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(s.trim()); if (!m) return true;
    return h >= Number(m[1]) && h <= Number(m[2]);
  },
  jamNow_: function(){ return Number(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'H')); },

  /** satu putaran (dipanggil trigger tiap jam). paksa: semua pekerjaan jam + harian yang jatuh tempo, abaikan jam kerja */
  jalan: function(paksa){
    var c = CacheService.getScriptCache(), P = PropertiesService.getScriptProperties();
    if (!paksa && c.get('jadwal:run')) return {ok: false, why: 'putaran sebelumnya masih berjalan'};
    c.put('jadwal:run', String(Date.now()), 330);
    var t0 = Date.now(), jam = Jadwal.jamNow_(), hari = todayStr_(), off = Jadwal.off_(), out = {at: nowStr_(), jam: jam, kerja: {}};
    var run = function(fn, label){
      if (off.indexOf(fn) >= 0) { out.kerja[fn] = 'dimatikan (JADWAL_OFF)'; return; }
      if (Date.now() - t0 > Jadwal.BUDGET_MS) { out.kerja[fn] = 'ditunda: batas waktu putaran'; return false; }
      var f = (typeof globalThis !== 'undefined' ? globalThis : this)[fn];
      if (typeof f !== 'function') { out.kerja[fn] = 'tidak ada (file belum dipasang)'; return; }
      var t1 = Date.now();
      try {
        try { if (typeof Perf2 !== 'undefined') Perf2.mode = 'w'; } catch (e) {}   /* pekerjaan jadwal selalu baca sheet langsung */
        var r = f();
        out.kerja[fn] = {ok: !(r && r.ok === false), ms: Date.now() - t1, info: Jadwal.ringkas_(r)};
      } catch (e) { out.kerja[fn] = {ok: false, ms: Date.now() - t1, error: String(e && e.message || e).slice(0, 160)}; try { Db.discard(); } catch (x) {} }
      return true;
    };
    try {
      if (paksa || Jadwal.jamKerja_(jam)) Jadwal.JAM.forEach(function(x){ run(x[0], x[1]); });
      Jadwal.HARIAN.forEach(function(x){
        var k = 'JADWAL_HARI_' + x[0];
        if (P.getProperty(k) === hari) return;
        if (jam < x[1] && !paksa) return;
        var r = run(x[0], x[2]); if (r === true) P.setProperty(k, hari);
      });
    } finally {
      out.ms = Date.now() - t0;
      try { P.setProperty('JADWAL_LAST', JSON.stringify(out).slice(0, 8000)); } catch (e) {}
      try { c.remove('jadwal:run'); } catch (e) {}
    }
    return out;
  },
  ringkas_: function(r){
    if (r === null || r === undefined) return '';
    if (typeof r !== 'object') return String(r).slice(0, 120);
    var o = {}; ['ok', 'why', 'sama', 'baru', 'ubah', 'hilang', 'error', 'n', 'sent', 'kirim'].forEach(function(k){ if (r[k] !== undefined && typeof r[k] !== 'object') o[k] = r[k]; });
    return JSON.stringify(o).slice(0, 160);
  },

  /** pasang trigger tunggal wmsJam, hapus trigger lama pekerjaan yang sudah digabung. Trigger lain dilaporkan saja. */
  pasang: function(){
    var all = ScriptApp.getProjectTriggers(), mine = Jadwal.semua_(), hapus = [], lain = {}, adaJam = 0;
    all.forEach(function(t){
      var h = t.getHandlerFunction();
      if (h === Jadwal.HANDLER) { adaJam++; if (adaJam > 1) { ScriptApp.deleteTrigger(t); hapus.push(h + ' (dobel)'); } return; }
      if (mine.indexOf(h) >= 0) { ScriptApp.deleteTrigger(t); hapus.push(h); return; }
      lain[h] = (lain[h] || 0) + 1;
    });
    if (!adaJam) ScriptApp.newTrigger(Jadwal.HANDLER).timeBased().everyHours(1).create();
    try { CacheService.getScriptCache().remove('jadwal:trg'); } catch (e) {}
    return {ok: true, wmsJam: adaJam ? 'sudah ada' : 'dipasang tiap 1 jam', dihapus: hapus,
      trigger_lain: Object.keys(lain).map(function(h){ return h + (lain[h] > 1 ? ' x' + lain[h] + ' (DOBEL)' : ''); }),
      catatan: 'Trigger lain tidak disentuh. Yang jalan tiap 10-15 menit paling boros kuota 90 menit/hari.'};
  },
  status: function(){
    var L = {}; try { L = JSON.parse(PropertiesService.getScriptProperties().getProperty('JADWAL_LAST') || '{}'); } catch (e) {}
    var h = Jadwal.handlers_(true) || [];
    return {aktif: h.indexOf(Jadwal.HANDLER) >= 0, terakhir: L, trigger: h, jam_kerja: String(Cfg.get('JADWAL_JAM_KERJA') || '6-21'), off: Jadwal.off_(),
      lama: Jadwal.semua_().filter(function(x){ return h.indexOf(x) >= 0; })};
  }
};

/** trigger tiap jam */
function wmsJam(){ return Jadwal.jalan(false); }
/** jalankan SEKALI dari editor: pasang trigger gabungan */
function jadwalPasang(){ return Jadwal.pasang(); }
/** uji dari editor: jalankan semua pekerjaan sekarang (pekerjaan harian yang sudah jalan hari ini tidak diulang) */
function jadwalJalanSekarang(){ return Jadwal.jalan(true); }

/** ===== Pendaftaran: tombol "pasang jadwal" lama diarahkan ke jadwal gabungan supaya tidak dobel ===== */
(function(){
  try {
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG) {
      [['JADWAL_JAM_KERJA', '6-21', 'Jadwal gabungan (wmsJam): jam kerja untuk tarikan tiap jam, mis. 6-21'],
       ['JADWAL_OFF', '', 'Jadwal gabungan: pekerjaan yang dimatikan, pisah koma (poSrcSync, girSapSync, ledgerSrcSync, poSisaCek, poDigest, poImportCheck, siapKirimCek, prepickBersih)']].forEach(function(c){
        if (!EXTRA_CONFIG.some(function(x){ return x[0] === c[0]; })) EXTRA_CONFIG.push(c);
      });
    }
  } catch (e) {}
  var G = (typeof globalThis !== 'undefined') ? globalThis : this;
  var arah = function(nama, asli){
    if (typeof asli !== 'function' || asli.__jadwal) return;
    var f = function(){ if (Jadwal.aktif_()) return nama + ': sudah lewat jadwal gabungan wmsJam (tiap 1 jam)'; return asli.apply(this, arguments); };
    f.__jadwal = 1; G[nama] = f;
  };
  try { arah('poSrcPasang', G.poSrcPasang); arah('ledgerSrcPasang', G.ledgerSrcPasang); arah('siapKirimPasang', G.siapKirimPasang); arah('poNotifPasang', G.poNotifPasang); } catch (e) {}
  try { if (typeof PoNotif !== 'undefined' && PoNotif.pasang_ && !PoNotif.pasang_.__jadwal) { var pn0 = PoNotif.pasang_; PoNotif.pasang_ = function(){ if (Jadwal.aktif_()) return {ok: true, trigger: ['poDigest & poImportCheck: lewat jadwal gabungan wmsJam']}; return pn0.apply(PoNotif, arguments); }; PoNotif.pasang_.__jadwal = 1; } } catch (e) {}
  /* indikator "jadwal terpasang" di layar Import PO dan Sumber ledger */
  try { if (typeof PoSheet !== 'undefined' && PoSheet.jadwal_ && !PoSheet.jadwal_.__jadwal) { PoSheet.jadwal_ = function(){ var h = Jadwal.handlers_(); return h ? (h.indexOf('wmsJam') >= 0 || h.indexOf('poSrcSync') >= 0) : null; }; PoSheet.jadwal_.__jadwal = 1; } } catch (e) {}
  try {
    var ls = API && API['ledger.src'];
    if (ls && !ls.fn.__jadwal) { var lf0 = ls.fn; ls.fn = function(a){ var r = lf0(a); try { if (r && Jadwal.aktif_()) r.jadwal = true; } catch (e) {} return r; }; Object.keys(lf0).forEach(function(k){ if (k.indexOf('__') === 0) ls.fn[k] = lf0[k]; }); ls.fn.__jadwal = 1; }
  } catch (e) {}
  try {
    if (API) {
      if (!API['jadwal.status']) API['jadwal.status'] = {p: 'koreksi', fn: function(){ return Jadwal.status(); }};
      if (!API['jadwal.pasang']) API['jadwal.pasang'] = {w: 1, p: 'koreksi', fn: function(){ return Jadwal.pasang(); }};
    }
  } catch (e) {}
  /* Cek kesiapan: pekerjaan yang sudah digabung dianggap OK bila wmsJam terpasang */
  try {
    if (typeof Cek !== 'undefined' && Cek.trigger_ && !Cek.trigger_.__jadwal) {
      var ct0 = Cek.trigger_;
      Cek.trigger_ = function(){
        var h = Jadwal.handlers_(true);
        if (!h || h.indexOf('wmsJam') < 0) {
          Cek.add_('Jadwal', '', 'Jadwal gabungan wmsJam', 'SARAN', 'jalankan jadwalPasang() sekali: 6 trigger jadi 1, hemat kuota 90 menit/hari');
          return ct0.apply(Cek, arguments);
        }
        Cek.add_('Jadwal', '', 'Jadwal gabungan wmsJam', h.filter(function(x){ return x === 'wmsJam'; }).length === 1 ? 'OK' : 'PERLU', 'tiap jam: poSrcSync, girSapSync, ledgerSrcSync, poSisaCek; harian: prepickBersih, poDigest, poImportCheck, siapKirimCek');
        var lama = Jadwal.semua_().filter(function(x){ return h.indexOf(x) >= 0; });
        if (lama.length) Cek.add_('Jadwal', '', 'Trigger lama masih ada', 'PERLU', lama.join(', ') + ' -> jalankan jadwalPasang() lagi (pekerjaan jalan 2x)');
        var L = {}; try { L = JSON.parse(PropertiesService.getScriptProperties().getProperty('JADWAL_LAST') || '{}'); } catch (e) {}
        var gagal = Object.keys(L.kerja || {}).filter(function(k){ var x = L.kerja[k]; return x && typeof x === 'object' && x.ok === false; });
        Cek.add_('Jadwal', '', 'Putaran terakhir', gagal.length ? 'PERLU' : 'INFO', L.at ? L.at + ' · ' + (L.ms || 0) + ' ms' + (gagal.length ? ' · gagal: ' + gagal.join(', ') : '') : 'belum pernah jalan');
        var cnt = {}; h.forEach(function(x){ cnt[x] = (cnt[x] || 0) + 1; });
        Cek.add_('Jadwal', '', 'Semua trigger aktif', 'INFO', Object.keys(cnt).map(function(x){ return x + (cnt[x] > 1 ? ' x' + cnt[x] : ''); }).join(', '));
      };
      Cek.trigger_.__jadwal = 1;
    }
  } catch (e) {}
})();
