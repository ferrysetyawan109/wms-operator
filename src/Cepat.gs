/** Cepat.gs - lapisan kecepatan & pengaman untuk semua API. Letakkan PALING BAWAH (setelah semua file lain).
 *  NAMA FILE HARUS Cepat.gs - JANGAN menimpa Perf.gs (Perf.gs = pencatat kinerja bawaan, dipakai Api.gs).
 *
 *  1. Cache baca (CacheService) untuk layar yang dibaca berulang: dashboard, laporan, daftar, Monitoring PO,
 *     Stock Today, cfg.get, dll. Kunci cache = API + gudang + pengguna + argumen + VERSI DATA.
 *     Versi data gudang naik setiap ada penulisan ke tabel gudang itu, versi hub naik setiap ada penulisan ke
 *     tabel hub (PO, USER, CONFIG, ...). Jadi begitu ada yang menyimpan, cache lama otomatis tidak terpakai:
 *     tidak ada data basi akibat penulisan lewat aplikasi. Penulisan langsung di sheet (edit manual) baru
 *     terlihat setelah umur cache habis (30 detik s/d 10 menit, per API di bawah).
 *  2. Hasil gabungan Monitoring PO (PoMon.build_) dihitung sekali per permintaan dan disimpan di cache
 *     lintas permintaan. Bagian paling berat (membuka DOC semua gudang untuk qty diterima) tidak diulang.
 *  3. Pengaman jawaban: hasil API dibersihkan dari objek Date / nilai yang tidak bisa dikirim ke browser.
 *     Tanpa ini google.script.run mengembalikan null dan layar menampilkan "Cannot read properties of null".
 *  4. Cache tabel (butuh 2 baris di Db.gs load): layar BACA tidak membaca ulang sheet besar (DOC, DOC_LINE, LEDGER,
 *     USER, ...) setiap klik. Versi per tabel naik SETELAH Db.flush berhasil, jadi isi cache selalu sama dengan sheet
 *     untuk semua perubahan lewat aplikasi. Fungsi TULIS, jadwal (trigger) dan login SELALU membaca sheet langsung,
 *     jadi posting / stok tidak pernah memakai data cache.
 *  5. Config per gudang: KUNCI@KODE (mis. FOTO_ITEM_MAX@WB11) menimpa KUNCI hanya di gudang itu.
 *  6. Hitungan waktu per API tetap tercatat oleh Perf bawaan (Mode Manager+ > Kinerja).
 *
 *  Saklar: config PERF_CACHE = N mematikan semua cache (pengaman Date tetap jalan).
 *          config PERF_TABEL_DETIK = umur cache tabel untuk edit manual di sheet (default 180 detik, 0 = mati).
 */
/* Pengaman: kalau Perf.gs bawaan hilang/tertimpa, aplikasi tetap jalan (pencatat kinerja dimatikan sementara). */
if (typeof Perf === 'undefined') {
  var Perf = {
    __shim: 1,
    record_: function(){},
    report: function(){ return {rows: [], note: 'Perf.gs bawaan tidak ditemukan. Pulihkan dari Project history (Apps Script > Project history > versi sebelumnya > Perf.gs).'}; },
    reset: function(){ return {ok: true}; },
    set: function(){ return {ok: true}; }
  };
}

var Perf2 = {
  TTL: {
    'cfg.get': 120, 'carrier.list': 600, 'tarif.list': 600, 'users.list': 300, 'me.profile': 300, 'bom.list': 300, 'bin.kats': 600,
    'home.summary': 120, 'kpi.team': 300, 'report.daily': 300, 'report.trend': 600, 'prod.report': 300, 'manual.dash': 300, 'manual.rekap': 300,
    'stock.list': 120, 'stock.ready': 120, 'stock.status': 120,
    'so.list': 60, 'doc.list': 60, 'track.list': 60, 'track.tasks': 30, 'trk.pending': 60, 'sk.list': 60, 'mf.list': 60, 'mf.eligible': 60,
    'ledger.list': 120, 'ledger.moving': 300,
    'girq.list': 120, 'girq.vp': 120, 'inbound.list': 60, 'inbound.girMon': 120, 'inbound.aging': 300, 'inbound.ed': 300,
    'titipan.list': 60, 'titipan.pending': 60, 'driver.stats': 300, 'fuel.report': 300, 'veh.list': 300, 'sample.list': 120, 'count.list': 120,
    'po.list': 120, 'po.sisa': 120, 'po.detail': 60, 'po.lacak': 60, 'po.whs': 600, 'pu.list': 60, 'pay.list': 120, 'resi.search': 60
  },
  ALLWH: {'po.list': 1, 'po.sisa': 1, 'po.detail': 1, 'po.lacak': 1, 'po.whs': 1, 'pu.list': 1, 'pay.list': 1},   /* membaca data semua gudang */
  CHUNK: 80000, MAX: 800000, TMAX: 2400000,
  mode: '',   /* 'r' = permintaan baca (boleh cache tabel), 'w' / '' = baca sheet langsung */
  tttl_: function(){ try { var v = Cfg.get('PERF_TABEL_DETIK'); return v === '' || v === undefined ? 180 : Math.max(0, Math.min(21600, Number(v) || 0)); } catch (e) { return 180; } },
  on_: function(){ try { return String(Cfg.get('PERF_CACHE') || 'Y').toUpperCase() !== 'N'; } catch (e) { return true; } },
  C_: function(){ try { return CacheService.getScriptCache(); } catch (e) { return null; } },
  wh_: function(){ return String(typeof WH === 'undefined' ? '' : WH).toUpperCase(); },
  md5_: function(s){ var b = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8); return Utilities.base64Encode(b).replace(/[^A-Za-z0-9]/g, '').slice(0, 22); },

  /* ---------- versi data ---------- */
  touched: {}, inFlush: 0,
  scope_: function(t){ try { return HUB_TABLES.indexOf(String(t)) >= 0 ? 'HUB' : Perf2.wh_(); } catch (e) { return Perf2.wh_(); } },
  mark_: function(t){ try { var sc = Perf2.scope_(t); Perf2.touched[sc] = 1; Perf2.touched[sc + ':' + t] = 1; if (sc === 'HUB' && /^PO_/.test(String(t))) Perf2.memo = null; } catch (e) {} },
  /** versi untuk kunci-kunci; yang belum ada (atau terhapus dari cache) langsung dibuatkan nilai baru, jadi cache lama tidak pernah cocok */
  vers_: function(keys){
    var c = Perf2.C_(), out = {}; keys.forEach(function(k){ out[k] = '0'; }); if (!c) return out;
    try {
      var g = c.getAll(keys.map(function(k){ return 'v:' + k; })), miss = {}, now = String(Date.now()) + Math.floor(Math.random() * 1000);
      keys.forEach(function(k){ if (g['v:' + k]) out[k] = g['v:' + k]; else { out[k] = now; miss['v:' + k] = now; } });
      if (Object.keys(miss).length) c.putAll(miss, 21600);
    } catch (e) {}
    return out;
  },
  bump_: function(extra){
    if (extra) Perf2.touched[extra] = 1;
    var ks = Object.keys(Perf2.touched); if (!ks.length) return;
    var c = Perf2.C_(), now = String(Date.now()) + Math.floor(Math.random() * 1000), o = {};
    ks.forEach(function(k){ o['v:' + k] = now; });
    try { if (c) c.putAll(o, 21600); } catch (e) {}
    Perf2.touched = {}; Perf2.memo = null;
  },

  /* ---------- cache tabel (dipanggil dari Db.gs load) ---------- */
  tkey_: function(t, n, last){
    var sc = Perf2.scope_(t), v = Perf2.vers_([sc + ':' + t])[sc + ':' + t];
    return 't:' + sc + ':' + t + ':' + n + ':' + last + ':' + v;
  },
  tok_: function(){ return Perf2.mode === 'r' && Perf2.on_() && Perf2.tttl_() > 0; },
  hookSeen: 0,
  tget_: function(t, n, last){
    Perf2.hookSeen = 1;
    if (!Perf2.tok_()) return null;
    try { var k = Perf2.tkey_(t, n, last), v = Perf2.get_(k, true); Perf2.lastKey_ = k; return v && v.length === last - 1 ? v : null; } catch (e) { return null; }
  },
  tput_: function(t, n, last, vals){
    if (!Perf2.tok_()) return;
    try { Perf2.put_(Perf2.lastKey_ && Perf2.lastKey_.indexOf('t:' + Perf2.scope_(t) + ':' + t + ':' + n + ':' + last + ':') === 0 ? Perf2.lastKey_ : Perf2.tkey_(t, n, last), vals, Perf2.tttl_(), true); } catch (e) {}
  },

  /* ---------- simpan / ambil (dipecah bila > 90 KB) ---------- */
  get_: function(key, tab){
    var c = Perf2.C_(); if (!c) return null;
    try {
      var v = c.get(key); if (v === null || v === undefined) return null;
      var rv = tab ? function(k, x){ return x && typeof x === 'object' && x.$d !== undefined && Object.keys(x).length === 1 ? new Date(x.$d) : x; } : undefined;
      if (v.charAt(0) !== '#') return JSON.parse(v, rv);
      var n = Number(v.slice(1)), ks = []; for (var i = 0; i < n; i++) ks.push(key + ':' + i);
      var g = c.getAll(ks), s = ''; for (var j = 0; j < n; j++) { if (g[ks[j]] === undefined || g[ks[j]] === null) return null; s += g[ks[j]]; }
      return JSON.parse(s, rv);
    } catch (e) { return null; }
  },
  put_: function(key, val, ttl, tab){
    var c = Perf2.C_(); if (!c) return;
    try {
      var s = tab ? JSON.stringify(val, function(k, x){ var raw = this[k]; return Object.prototype.toString.call(raw) === '[object Date]' ? {$d: raw.getTime()} : x; }) : JSON.stringify(val);
      if (s === undefined || s.length > (tab ? Perf2.TMAX : Perf2.MAX)) return;
      if (s.length <= Perf2.CHUNK) { c.put(key, s, ttl); return; }
      var n = Math.ceil(s.length / Perf2.CHUNK), o = {}; o[key] = '#' + n;
      for (var i = 0; i < n; i++) o[key + ':' + i] = s.slice(i * Perf2.CHUNK, (i + 1) * Perf2.CHUNK);
      c.putAll(o, ttl);
    } catch (e) {}
  },

  /* ---------- pengaman jawaban ---------- */
  safe_: function(r){
    if (r === null || r === undefined || typeof r !== 'object') return r;
    return JSON.parse(JSON.stringify(r, function(k, v){
      var raw = this[k];
      if (Object.prototype.toString.call(raw) === '[object Date]') return isNaN(raw.getTime()) ? '' : fmtDateTime_(raw);
      if (typeof v === 'number' && !isFinite(v)) return null;
      return v;
    }));
  },

  memo: null
};

/** Login & sesi.
 *  - Sesi disimpan di cache (seperti sebelumnya) DAN cadangan di Script Properties. Kalau cache kehilangan sesi
 *    (cache penuh / dibersihkan Google), pengguna tidak terlempar ke layar login; sesi dipulihkan otomatis.
 *    Umur sesi = config SESSION_HOURS (boleh > 6 jam, mis. 12 untuk satu shift).
 *  - PIN salah: dikunci setelah LOGIN_MAX_GAGAL (bawaan 8) kali berturut-turut, selama LOGIN_KUNCI_MENIT (bawaan 5) menit.
 *    Sebelumnya 5 kali -> 15 menit, dan akun bersama (dipakai beberapa orang) mudah terkunci karena salah ketik satu orang.
 *    Manager bisa membuka kunci: jalankan bukaLogin('email') dari editor, atau API auth.buka. */
var Sesi = {
  P_: function(){ return PropertiesService.getScriptProperties(); },
  jam_: function(){ var n = 6; try { n = Number(Cfg.get('SESSION_HOURS')) || 6; } catch (e) {} return Math.max(1, Math.min(72, n)); },
  maxGagal_: function(){ var n = 8; try { n = Number(Cfg.get('LOGIN_MAX_GAGAL')) || 8; } catch (e) {} return Math.max(3, Math.min(30, n)); },
  kunciMenit_: function(){ var n = 5; try { n = Number(Cfg.get('LOGIN_KUNCI_MENIT')) || 5; } catch (e) {} return Math.max(1, Math.min(60, n)); },
  simpan_: function(token, email, wh){
    if (!token || !email) return;
    var P = Sesi.P_(), now = Date.now();
    var old = null; try { old = JSON.parse(P.getProperty('SS:' + token) || 'null'); } catch (e) {}
    P.setProperty('SS:' + token, JSON.stringify({e: String(email).toLowerCase(), w: wh || (old && old.w) || '', x: old && old.x ? old.x : now + Sesi.jam_() * 3600000}));
    if (Math.random() < 0.1) Sesi.bersih_();
  },
  pulih_: function(token){
    var c = CacheService.getScriptCache(); if (c.get('S:' + token)) return;
    var v = Sesi.P_().getProperty('SS:' + token); if (!v) return;
    var o = JSON.parse(v), sisa = o.x - Date.now();
    if (sisa <= 0) { Sesi.P_().deleteProperty('SS:' + token); return; }
    c.put('S:' + token, JSON.stringify({email: o.e, wh: o.w || ''}), Math.max(60, Math.min(21600, Math.floor(sisa / 1000))));
  },
  bersih_: function(){
    var P = Sesi.P_(), all = P.getProperties(), now = Date.now();
    Object.keys(all).forEach(function(k){ if (k.indexOf('SS:') !== 0) return; try { if (JSON.parse(all[k]).x < now) P.deleteProperty(k); } catch (e) { P.deleteProperty(k); } });
  },
  buka_: function(email){
    var em = String(email || '').toLowerCase().trim(), c = CacheService.getScriptCache();
    ['F:', 'F2:'].forEach(function(p){ c.remove(p + em); }); c.remove('F2:' + em + ':t');
    return 'Kunci login dibuka: ' + em;
  }
};
function bukaLogin(email){ return Sesi.buka_(email); }

/** ===== Pemasangan: dijalankan sekali saat script dimuat ===== */
(function(){
  try {
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG && !EXTRA_CONFIG.some(function(x){ return x[0] === 'PERF_CACHE'; }))
      EXTRA_CONFIG.push(['PERF_CACHE', 'Y', 'Cache baca layar (Y/N). N = semua layar dibaca langsung dari sheet']);
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG && !EXTRA_CONFIG.some(function(x){ return x[0] === 'PERF_TABEL_DETIK'; }))
      EXTRA_CONFIG.push(['PERF_TABEL_DETIK', '180', 'Umur cache tabel (detik) untuk edit manual langsung di sheet. 0 = mati']);
    [['LOGIN_MAX_GAGAL', '8', 'Login: PIN salah berapa kali berturut-turut sebelum akun dikunci sementara'],
     ['LOGIN_KUNCI_MENIT', '5', 'Login: lama kunci (menit) setelah PIN salah berkali-kali']].forEach(function(c){ if (!EXTRA_CONFIG.some(function(x){ return x[0] === c[0]; })) EXTRA_CONFIG.push(c); });
  } catch (e) {}

  /* catat tabel yang ditulis (untuk versi data) */
  try {
    if (typeof Db !== 'undefined' && !Db.__perf2) {
      ['insert', 'update', 'remove', 'upsert', 'insertMany', 'updateMany', 'removeMany', 'setAll', 'replaceAll', 'append', 'appendRows', 'bulkInsert', 'bulkUpdate'].forEach(function(m){
        if (typeof Db[m] !== 'function') return;
        var f0 = Db[m];
        Db[m] = function(t){ Perf2.mark_(t); return f0.apply(Db, arguments); };
      });
      Db.__perf2 = 1;
    }
  } catch (e) {}
  /* versi naik SETELAH flush berhasil (bukan sebelum), supaya pembaca tidak menyimpan data lama dengan versi baru */
  try {
    if (typeof Db !== 'undefined' && Db.flush && !Db.flush.__perf2) {
      var fl0 = Db.flush, di0 = Db.discard;
      Db.flush = function(){
        var t = Perf2.touched, r; Perf2.inFlush = 1;
        try { r = fl0.apply(Db, arguments); } finally { Perf2.inFlush = 0; Perf2.touched = t; Perf2.bump_(); }
        return r;
      };
      Db.discard = function(){ if (!Perf2.inFlush) Perf2.touched = {}; return di0.apply(Db, arguments); };
      Db.flush.__perf2 = 1;
    }
  } catch (e) {}
  /* CONFIG: Cfg.set menulis langsung ke sheet -> versi naik saat itu juga. Isi CONFIG dibaca dari cache. */
  try {
    if (typeof Cfg !== 'undefined' && Cfg.set && !Cfg.set.__perf2) {
      var cs0 = Cfg.set;
      Cfg.set = function(){ var r = cs0.apply(Cfg, arguments); try { var o = {}; o['HUB'] = 1; o['HUB:CONFIG'] = 1; var keep = Perf2.touched; Perf2.touched = o; Perf2.bump_(); Perf2.touched = keep; } catch (e) {} return r; };
      Cfg.set.__perf2 = 1;
    }
    if (typeof Db !== 'undefined' && Db.cfgAll && !Db.cfgAll.__perf2) {
      var ca0 = Db.cfgAll;
      Db.cfgAll = function(){
        if (Perf2.mode !== 'r' || Perf2.inCfg) return ca0.apply(Db, arguments);
        Perf2.inCfg = 1;
        try {
          var on = true, k = 'c:' + Perf2.vers_(['HUB:CONFIG'])['HUB:CONFIG'];
          var hit = Perf2.get_(k); if (hit && typeof hit === 'object') { on = String(hit.PERF_CACHE || 'Y').toUpperCase() !== 'N'; if (on) return hit; }
          var m = ca0.apply(Db, arguments); if (String(m.PERF_CACHE || 'Y').toUpperCase() !== 'N') Perf2.put_(k, m, 600); return m;
        } finally { Perf2.inCfg = 0; }
      };
      Db.cfgAll.__perf2 = 1;
    }
  } catch (e) {}
  /* config per gudang: KUNCI@KODEGUDANG menimpa KUNCI di gudang itu (mis. FOTO_ITEM_MAX@WB11 = 0, CHECK_FOTO_WAJIB@WB11 = 0) */
  try {
    if (typeof Cfg !== 'undefined' && Cfg.get && !Cfg.get.__wh) {
      var cg0 = Cfg.get;
      Cfg.get = function(k){
        if (String(k).indexOf('@') < 0) { try { var w = String(typeof WH === 'undefined' ? '' : WH).toUpperCase(); if (w) { var v = Cfg.all()[k + '@' + w]; if (v !== undefined && v !== '') return v; } } catch (e) {} }
        return cg0.apply(Cfg, arguments);
      };
      Cfg.get.__wh = 1;
    }
    var cfa = API && API['cfg.get'];
    if (cfa && !cfa.fn.__wh) {
      var cfa0 = cfa.fn;
      cfa.fn = function(a){
        var r = cfa0(a);
        try { if (Array.isArray(r)) { var all = Cfg.all(), w = String(WH).toUpperCase(); r.forEach(function(x){ var v = all[x.key + '@' + w]; if (v !== undefined && v !== '') { x.value = v; x.gudang = w; } }); } } catch (e) {}
        return r;
      };
      Object.keys(cfa0).forEach(function(k){ if (k.indexOf('__') === 0) cfa.fn[k] = cfa0[k]; });
      cfa.fn.__wh = 1;
    }
  } catch (e) {}
  /* sesi: Auth.resolve (tiap permintaan) boleh memakai cache tabel USER / WAREHOUSE. Login tetap baca langsung. */
  try {
    if (typeof Auth !== 'undefined' && Auth.resolve && !Auth.resolve.__perf2) {
      var ar0 = Auth.resolve; Auth.resolve = function(){ Perf2.mode = 'r'; return ar0.apply(Auth, arguments); }; Auth.resolve.__perf2 = 1;
    }
    if (typeof Auth !== 'undefined' && Auth.login && !Auth.login.__perf2) {
      var al0 = Auth.login;
      Auth.login = function(email, pin){
        Perf2.mode = '';
        var em = String(email || '').toLowerCase().trim(), c = Perf2.C_(), k = 'F2:' + em, max = Sesi.maxGagal_(), menit = Sesi.kunciMenit_();
        var n = 0; try { n = Number(c.get(k)) || 0; } catch (e) {}
        if (n >= max) {
          var until = 0; try { until = Number(c.get(k + ':t')) || 0; } catch (e) {}
          throw new Error('PIN salah ' + n + 'x berturut-turut. Akun ini dikunci sementara, coba lagi ' + Math.max(1, Math.ceil((until - Date.now()) / 60000)) + ' menit lagi, atau minta Manager membuka kunci / reset PIN.');
        }
        try { c.remove('F:' + em); } catch (e) {}   /* penghitung lama (5x = 15 menit) tidak dipakai lagi */
        try {
          var r = al0.call(Auth, em, String(pin === undefined || pin === null ? '' : pin).trim());
          try { c.remove(k); c.remove(k + ':t'); } catch (e) {}
          try { if (r && r.token) Sesi.simpan_(r.token, (r.user && r.user.email) || em, r.wh && r.wh.code); } catch (e) {}
          return r;
        } catch (e) {
          try { c.remove('F:' + em); } catch (x) {}
          if (/PIN salah/i.test(String(e && e.message))) {
            n++; try { c.put(k, String(n), menit * 60); if (n >= max) c.put(k + ':t', String(Date.now() + menit * 60000), menit * 60); } catch (x) {}
            throw new Error('Email atau PIN salah (' + n + ' dari ' + max + ' percobaan' + (n >= max ? ', akun dikunci ' + menit + ' menit' : '') + ').');
          }
          throw e;
        }
      };
      Auth.login.__perf2 = 1;
    }
    /* sesi cadangan: bila sesi hilang dari cache (cache penuh / dibersihkan Google), dipulihkan dari Properties */
    if (typeof Auth !== 'undefined' && Auth.resolve && !Auth.resolve.__sesi) {
      var rs0 = Auth.resolve; Auth.resolve = function(token){ try { if (token) Sesi.pulih_(token); } catch (e) {} return rs0.apply(Auth, arguments); }; Auth.resolve.__sesi = 1;
    }
    if (typeof Auth !== 'undefined' && Auth.logout && !Auth.logout.__sesi) {
      var lo0 = Auth.logout; Auth.logout = function(token){ try { if (token) PropertiesService.getScriptProperties().deleteProperty('SS:' + token); } catch (e) {} return lo0.apply(Auth, arguments); }; Auth.logout.__sesi = 1;
    }
    if (typeof Wh !== 'undefined' && Wh.switchTo && !Wh.switchTo.__sesi) {
      var sw0 = Wh.switchTo; Wh.switchTo = function(a){ var r = sw0.apply(Wh, arguments); try { if (CTX.token) Sesi.simpan_(CTX.token, CTX.user && CTX.user.email, r && r.current); } catch (e) {} return r; }; Wh.switchTo.__sesi = 1;
    }
  } catch (e) {}

  /* Monitoring PO: build_ sekali per permintaan + cache lintas permintaan */
  try {
    if (typeof PoMon !== 'undefined' && PoMon.build_ && !PoMon.build_.__perf2) {
      var b0 = PoMon.build_;
      PoMon.build_ = function(){
        if (Perf2.memo && Perf2.memo.wh === Perf2.wh_() && Perf2.memo.pub === !!(typeof Demo !== 'undefined' && Demo.__pub)) return Perf2.memo.rows;
        var rows = null, key = '';
        if (Perf2.on_()) {
          var whs = []; try { whs = Wh.rows_().map(function(w){ return String(w.code).toUpperCase(); }); } catch (e) {}
          var v = Perf2.vers_(['HUB'].concat(whs));
          key = 'pob:' + Perf2.md5_(Perf2.wh_() + '|' + (typeof Demo !== 'undefined' && Demo.__pub ? 'P' : '') + '|' + todayStr_() + '|' + JSON.stringify(v));
          rows = Perf2.get_(key);
        }
        if (!rows) { rows = b0.apply(PoMon, arguments); if (key) Perf2.put_(key, rows, 300); }
        Perf2.memo = {wh: Perf2.wh_(), pub: !!(typeof Demo !== 'undefined' && Demo.__pub), rows: rows};
        return rows;
      };
      PoMon.build_.__perf2 = 1;
      Object.keys(b0).forEach(function(k){ if (k.indexOf('__') === 0) PoMon.build_[k] = b0[k]; });
    }
  } catch (e) {}

  try { if (typeof API !== 'undefined' && !API['auth.buka']) API['auth.buka'] = {w: 1, p: 'koreksi', fn: function(a){ return {ok: true, info: Sesi.buka_((a || {}).email)}; }}; } catch (e) {}
  /* bungkus semua API */
  try {
    Object.keys(API).forEach(function(name){
      var x = API[name]; if (!x || typeof x.fn !== 'function' || x.fn.__perf2) return;
      var f0 = x.fn, ttl = Perf2.TTL[name], tulis = !!x.w;
      var f = function(a){
        if (tulis) { Perf2.mode = 'w'; return Perf2.safe_(f0(a)); }   /* tulis: selalu baca sheet langsung; versi naik di Db.flush */
        Perf2.mode = 'r';
        if (!ttl || !Perf2.on_()) return Perf2.safe_(f0(a));
        var u = '-'; try { u = (CTX && CTX.user && (CTX.user.email || CTX.user.user_id)) || '-'; } catch (e) {}
        var ks = ['HUB', Perf2.wh_()];
        try { if (Perf2.ALLWH[name]) ks = ['HUB'].concat(Wh.rows_().map(function(w){ return String(w.code).toUpperCase(); })); } catch (e) {}
        try { if (a && a.__wh) ks.push(String(a.__wh).toUpperCase()); } catch (e) {}
        var v = Perf2.vers_(ks);
        var key = 'r:' + name + ':' + Perf2.wh_() + ':' + Perf2.md5_(u + '|' + JSON.stringify(a || {}) + '|' + JSON.stringify(v));
        var hit = Perf2.get_(key); if (hit !== null) return hit;
        var res = Perf2.safe_(f0(a));
        Perf2.put_(key, res, ttl);
        return res;
      };
      Object.keys(f0).forEach(function(k){ if (k.indexOf('__') === 0) f[k] = f0[k]; });
      f.__perf2 = 1;
      x.fn = f;
    });
  } catch (e) {}
})();

/** dipanggil oleh jadwal / impor di luar API supaya layar langsung melihat data baru */
function perfBump(wh){ try { Perf2.bump_(wh ? String(wh).toUpperCase() : 'HUB'); Perf2.bump_('HUB'); } catch (e) {} }
/** jalankan dari editor setelah mengedit sheet secara manual dan ingin layar langsung melihatnya: semua cache dianggap basi */
function perfReset(){ try { var o = {}; o.HUB = 1; Wh.rows_().forEach(function(w){ o[String(w.code).toUpperCase()] = 1; }); Object.keys(SCHEMA).forEach(function(t){ o[Perf2.scope_(t) + ':' + t] = 1; Wh.rows_().forEach(function(w){ o[String(w.code).toUpperCase() + ':' + t] = 1; }); }); Perf2.touched = o; Perf2.bump_(); return 'Cache direset'; } catch (e) { return String(e); } }

/** Pengaman terakhir di pintu masuk rpc: apa pun urutan file, jawaban ke browser selalu JSON murni.
 *  Kalau jawaban tidak bisa dikirim (terlalu besar / tidak bisa diubah ke JSON), browser menerima pesan jelas, bukan null. */
(function(){
  try {
    var G = (typeof globalThis !== 'undefined') ? globalThis : this;
    if (typeof G.rpc !== 'function' || G.rpc.__cepat) return;
    var r0 = G.rpc;
    G.rpc = function(token, name, args){
      var out = r0.apply(this, arguments), s;
      try {
        s = JSON.stringify(out, function(k, v){ var raw = this[k]; if (Object.prototype.toString.call(raw) === '[object Date]') return isNaN(raw.getTime()) ? '' : fmtDateTime_(raw); if (typeof v === 'number' && !isFinite(v)) return null; return v; });
      } catch (e) { return {ok: false, code: 'ERR', error: 'Jawaban ' + name + ' tidak bisa dikirim: ' + String(e && e.message || e)}; }
      if (s === undefined) return {ok: true, data: null};
      if (s.length > 4500000) return {ok: false, code: 'ERR', error: 'Data ' + name + ' terlalu besar (' + Math.round(s.length / 100000) / 10 + ' MB). Persempit filter / pencarian.'};
      return JSON.parse(s);
    };
    G.rpc.__cepat = 1;
  } catch (e) {}
})();
