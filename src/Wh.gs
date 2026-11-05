/** Wh.gs - multi-gudang. Spreadsheet utama (hub) menyimpan tabel bersama (USER, CONFIG, WAREHOUSE, CARRIER, TARIF, PATCH).
 *  Gudang utama WBJ21 tetap memakai spreadsheet utama (data lama aman). Gudang lain punya spreadsheet sendiri (dibuat otomatis).
 *  Gudang aktif disimpan di sesi (cache), jadi tiap orang bisa berada di gudang berbeda. Akses gudang diatur per pengguna (USER.whs). */
function WH_NAME_(code){ var w = Wh.get_(code); return w ? w.name + ' (' + w.code + ')' : code; }
var Wh = {
  rows_: function(){
    var sh = null; try { sh = Db.ss().getSheetByName('WAREHOUSE'); } catch (e) {}
    var r = sh ? Db.all('WAREHOUSE') : [];
    if (!r.some(function(x){ return x.code === WH_MAIN; })) r = [{code: WH_MAIN, name: 'Banjarbaru', address: '', ss_id: '', active: true}].concat(r);
    return r;
  },
  get_: function(code){ code = str_(code).toUpperCase(); return Wh.rows_().filter(function(x){ return x.code === code; })[0] || null; },
  pub_: function(w){ return {code: w.code, name: w.name, address: w.address || '', main: w.code === WH_MAIN, active: w.active !== false}; },
  info: function(code){ var w = Wh.get_(code); return w ? Wh.pub_(w) : null; },
  normList_: function(v){
    var a = Array.isArray(v) ? v : String(v || '').split(','); a = a.map(function(x){ return str_(x).toUpperCase(); }).filter(Boolean);
    if (a.indexOf('*') >= 0) return '*';
    a.forEach(function(c){ assert_(Wh.get_(c), 'Gudang tidak dikenal: ' + c); });
    return a.filter(function(c, i){ return a.indexOf(c) === i; }).join(',');
  },
  /** gudang aktif yang boleh dipakai pengguna (kosong / * = semua) */
  allowed: function(u){
    var act = Wh.rows_().filter(function(w){ return w.active !== false; }), s = str_(u && u.whs);
    if (!s || s === '*') return act;
    var list = s.split(',').map(function(x){ return x.trim().toUpperCase(); });
    return act.filter(function(w){ return list.indexOf(w.code) >= 0; });
  },
  /** arahkan Db + WH ke gudang code (spreadsheet sendiri bila ada) */
  use: function(code){
    var w = Wh.get_(code); assert_(w, 'Gudang tidak ditemukan: ' + code);
    WH = w.code; CTX.wh = w.code;
    Db.setWss(w.ss_id ? SpreadsheetApp.openById(w.ss_id) : null);
    return w;
  },
  /** dipanggil di awal tiap request: pakai gudang dari sesi bila diizinkan, kalau tidak gudang pertama yang diizinkan */
  enter_: function(u){
    var ok = Wh.allowed(u); assert_(ok.length, 'Akun ini belum punya akses ke gudang mana pun. Hubungi Manager.');
    var pick = ok.filter(function(w){ return w.code === CTX.sessWh; })[0] || ok[0];
    Wh.use(pick.code); return pick;
  },
  /** jalankan fn di gudang lain dengan aman: perubahan gudang sekarang di-commit dulu, perubahan gudang lain di-commit sesudahnya */
  with: function(code, fn){
    var cur = WH, rec = Db.recGet(); Db.flush(); Wh.use(code);   // rekaman Undo hanya untuk gudang asal; perubahan di gudang lain tidak ikut direkam
    try { var r = fn(); Db.flush(); return r; }
    catch (e) { Db.discard(); throw e; }
    finally { Wh.use(cur); Db.recSet(rec); }
  },
  mine: function(){ var ok = Wh.allowed(CTX.user), off = []; try { off = String(Cfg.get('MENU_OFF@' + WH) || '').split(',').filter(String); } catch (e) {} try { if (!GirRep.on_()) off.push('girrep'); } catch (e) { off.push('girrep'); } return {current: WH, list: ok.map(Wh.pub_), menu_off: off}; },
  /** gudang terakhir dipilih per email. Dipakai bila sesi tanpa token (masuk lewat akun Google), karena tanpa token tidak ada sesi cache untuk menyimpan pilihan. */
  lastGet_: function(email){
    var k = 'W:' + String(email).toLowerCase(), c = CacheService.getScriptCache(), v = c.get(k);
    if (!v) { try { v = PropertiesService.getScriptProperties().getProperty('LASTWH:' + String(email).toLowerCase()) || ''; } catch (e) { v = ''; } if (v) c.put(k, v, 21600); }
    return v || '';
  },
  lastSet_: function(email, code){
    if (!email) return; var em = String(email).toLowerCase();
    try { CacheService.getScriptCache().put('W:' + em, code, 21600); PropertiesService.getScriptProperties().setProperty('LASTWH:' + em, code); } catch (e) {}
  },
  switchTo: function(a){
    var code = str_(a.code).toUpperCase(), ok = Wh.allowed(CTX.user).filter(function(w){ return w.code === code; })[0];
    assert_(ok, 'Kamu tidak punya akses ke gudang ' + code);
    var c = CacheService.getScriptCache(), k = 'S:' + CTX.token, raw = c.get(k);
    if (raw) { var j = JSON.parse(raw); j.wh = code; c.put(k, JSON.stringify(j), Math.min(21600, Math.max(600, Cfg.num('SESSION_HOURS') * 3600 || 21600))); }
    Wh.lastSet_(CTX.user && CTX.user.email, code);
    Wh.use(code); return {current: code, wh: Wh.pub_(ok)};
  },
  /** daftar lengkap untuk layar kelola (Manager) */
  admin: function(){
    need_('koreksi');
    return Wh.rows_().map(function(w){ var o = Wh.pub_(w); o.ss_id = w.ss_id || ''; o.url = w.ss_id ? 'https://docs.google.com/spreadsheets/d/' + w.ss_id : ''; return o; });
  },
  create: function(a){
    God.gate_(); need_('koreksi');
    var code = str_(a.code).toUpperCase(), name = str_(a.name), addr = str_(a.address), reason = str_(a.reason);
    assert_(/^[A-Z0-9]{2,12}$/.test(code), 'Kode gudang 2-12 huruf/angka tanpa spasi (mis. MTW01)');
    assert_(name, 'Nama gudang wajib'); assert_(!Wh.get_(code), 'Kode ' + code + ' sudah dipakai');
    var cur = WH;
    var book = SpreadsheetApp.create('WMS ' + code + ' - ' + name);
    ensureSheets_(book, true);
    God.ensure_(['WAREHOUSE']);
    Db.insert('WAREHOUSE', {code: code, name: name, address: addr, ss_id: book.getId(), active: true, created_by: who_(), created_at: nowStr_()});
    Db.flush(); Wh.use(cur);
    return {code: code, ss_id: book.getId(), url: book.getUrl ? book.getUrl() : 'https://docs.google.com/spreadsheets/d/' + book.getId()};
  },
  update: function(a){
    God.gate_(); need_('koreksi');
    var code = str_(a.code).toUpperCase(), w = Db.get('WAREHOUSE', code);
    if (!w && code === WH_MAIN) { God.ensure_(['WAREHOUSE']); w = Db.insert('WAREHOUSE', {code: WH_MAIN, name: 'Banjarbaru', address: '', ss_id: '', active: true, created_by: who_(), created_at: nowStr_()}); }
    assert_(w, 'Gudang tidak ditemukan');
    var pt = {};
    if (a.name !== undefined) { assert_(str_(a.name), 'Nama wajib'); pt.name = str_(a.name); }
    if (a.address !== undefined) pt.address = str_(a.address);
    if (a.active !== undefined) { assert_(code !== WH_MAIN || bool_(a.active), 'Gudang utama tidak bisa dinonaktifkan'); pt.active = bool_(a.active); }
    var nc = str_(a.new_code).toUpperCase();
    if (nc && nc !== code) {
      assert_(code !== WH_MAIN, 'Kode gudang utama ' + WH_MAIN + ' tidak bisa diganti (dipakai di data lama)');
      assert_(/^[A-Z0-9]{2,12}$/.test(nc), 'Kode baru 2-12 huruf/angka'); assert_(!Wh.get_(nc), 'Kode ' + nc + ' sudah dipakai');
      var cur = WH; Wh.use(code); var used = Db.count('DOC') + Db.count('LEDGER'); Wh.use(cur);
      assert_(used === 0, 'Kode hanya bisa diganti selama gudang belum punya dokumen / ledger');
      Db.remove('WAREHOUSE', code); Db.insert('WAREHOUSE', {code: nc, name: pt.name || w.name, address: pt.address !== undefined ? pt.address : w.address, ss_id: w.ss_id, active: pt.active === undefined ? w.active : pt.active, created_by: w.created_by, created_at: w.created_at});
    } else if (Object.keys(pt).length) Db.update('WAREHOUSE', code, pt);
    return {ok: true};
  }
};