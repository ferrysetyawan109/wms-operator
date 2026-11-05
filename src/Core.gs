/** Core.gs - inti aplikasi: pengguna, stok (ledger), SO + validasi, dokumen (DO/IT/Return/Damage/GR), tracking, manifest, KPI.
 *  Prinsip: HANYA nomor dokumen yang menggerakkan ledger. Tracking/packing/pengiriman tidak pernah mengubah ledger. */
var CTX = {user: null, token: '', sessWh: ''};
function who_(){ return CTX.user ? CTX.user.email : 'system'; }
function clean_(o){ var r = {}; for (var k in o) if (k.charAt(0) !== '_') r[k] = o[k]; return r; }
function cleanAll_(a){ return a.map(clean_); }
function can_(perm){ return !!CTX.user && (Perm.of(CTX.user.role, CTX.user.email).indexOf(perm) >= 0 || (CTX.elev === perm)); }
function need_(perm){ assert_(CTX.user, 'Belum login'); assert_(can_(perm), 'Peran ' + CTX.user.role + ' tidak boleh melakukan ini'); }
function nameOf_(email){ var u = Db.one('USER', function(x){ return x.email.toLowerCase() === String(email).toLowerCase(); }); return u ? u.name : (email || ''); }
function ageDays_(from, to){ if (!from) return 0; return Math.max(0, daysBetween_(String(from).slice(0, 10), String(to || todayStr_()).slice(0, 10))); }
function hrs_(a, b){ return a && b ? Math.max(0, hoursBetween_(a, b)) : null; }
function avg_(a){ return a.length ? a.reduce(function(s, x){ return s + x; }, 0) / a.length : null; }

/* ===================== PENGGUNA & LOGIN ===================== */
var Auth = (function(){
  function salt_(){ var p = PropertiesService.getScriptProperties(), s = p.getProperty('PIN_SALT'); if (!s) { s = newToken_().slice(0, 24); p.setProperty('PIN_SALT', s); } return s; }
  function hash_(email, pin){ return hashStr_(String(email).toLowerCase() + ':' + pin + ':' + salt_()); }
  function byEmail_(email){ email = String(email || '').toLowerCase().trim(); if (!email) return null; return Db.one('USER', function(u){ return u.email.toLowerCase() === email; }); }
  function pub_(u){ return {user_id: u.user_id, email: u.email, name: u.name, role: u.role, can: Perm.of(u.role, u.email), ui: {hide: (Perm.js('UI_MENU')[u.role] || []), def: Perm.js('UI_DEFAULT')}, prof: (function(){ try { return Profile.of_(u.email); } catch (e) { return {jabatan: '', photo: '', avatar: ''}; } })()}; }
  return {
    byEmail: byEmail_, pub: pub_, hash: hash_,
    resolve: function(token){
      var cache = CacheService.getScriptCache(), email = '';
      CTX.sessWh = '';
      if (token) { var raw = cache.get('S:' + token); if (raw) { var sj = JSON.parse(raw); email = sj.email; CTX.sessWh = sj.wh || ''; } }
      if (!email) { try { email = Session.getActiveUser().getEmail() || ''; } catch (x) {} }
      if (!CTX.sessWh && email) CTX.sessWh = Wh.lastGet_(email);   // masuk lewat identitas Google (tanpa token PIN): ingat gudang terakhir yang dipilih
      var u = byEmail_(email); return u && u.active ? u : null;
    },
    login: function(email, pin){
      email = String(email || '').toLowerCase().trim();
      var cache = CacheService.getScriptCache(), fk = 'F:' + email, fails = num_(cache.get(fk));
      if (fails >= 5) throw new Error('Terlalu banyak percobaan gagal. Coba lagi 15 menit lagi.');
      var u = byEmail_(email);
      if (!u || !u.active || !u.pin_hash || u.pin_hash !== hash_(email, String(pin))) { cache.put(fk, String(fails + 1), 900); Db.discard(); throw new Error('Email atau PIN salah.'); }
      cache.remove(fk);
      var token = newToken_(), ttl = Math.min(21600, Math.max(600, Cfg.num('SESSION_HOURS') * 3600 || 21600));
      var allowed = Wh.allowed(u); assert_(allowed.length, 'Akun ini belum punya akses ke gudang mana pun. Hubungi Manager.');
      cache.put('S:' + token, JSON.stringify({email: u.email, wh: allowed[0].code}), ttl);
      Db.update('USER', u.user_id, {last_login_at: nowStr_()});
      Wh.use(allowed[0].code); return {token: token, user: pub_(u), ttl: ttl, wh: Wh.info(allowed[0].code), whs: allowed.map(Wh.pub_)};
    },
    logout: function(token){ if (token) CacheService.getScriptCache().remove('S:' + token); },
    setPin: function(email, pin){
      var u = byEmail_(email); assert_(u, 'User tidak ditemukan'); assert_(/^\d{4,8}$/.test(String(pin)), 'PIN harus 4-8 digit angka');
      Db.update('USER', u.user_id, {pin_hash: hash_(u.email, String(pin))});
    }
  };
})();

var Users = {
  list: function(){ need_('users'); var pm = Profile.all_(); return Db.all('USER').map(function(u){ var o = clean_(u); delete o.pin_hash; o.has_pin = !!u.pin_hash; var pr = pm[String(u.email).toLowerCase()] || {}; o.jabatan = pr.jabatan || ''; o.photo = pr.photo || ''; o.avatar = pr.avatar || ''; return o; }); },
  /** satu form: email, nama, peran, PIN (opsional). Email baru = user baru. */
  save: function(a){
    need_('users'); var email = str_(a.email).toLowerCase(); assert_(/^\S+@\S+$/.test(email), 'Email tidak valid');
    var u = Auth.byEmail(email), role = a.role || (u && u.role);
    assert_(ROLE_CAN[role], 'Peran harus salah satu: ' + Object.keys(ROLE_CAN).join(', '));
    var whs = a.whs === undefined ? undefined : Wh.normList_(a.whs);
    if (u) { var pt = {name: str_(a.name) || u.name, role: role, active: a.active === undefined ? u.active : bool_(a.active)}; if (whs !== undefined) pt.whs = whs; Db.update('USER', u.user_id, pt); }
    else { assert_(str_(a.name), 'Nama wajib'); u = Db.insert('USER', {email: email, name: str_(a.name), role: role, active: true, whs: whs || ''}); }
    if (a.pin) Auth.setPin(email, a.pin);
    if (a.jabatan !== undefined) Profile.setJabatan({email: email, jabatan: a.jabatan});
    return {user_id: u.user_id};
  },
  /** PIN acak 6 angka (sumber: UUID) */
  pin6_: function(){ var h = Utilities.getUuid().replace(/-/g, ''); return String(parseInt(h.slice(0, 8), 16) % 1000000 + 1000000).slice(1); },
  confirm_: function(pin){
    var me = Auth.byEmail(CTX.user.email); assert_(me && me.pin_hash, 'Akun ini belum punya PIN, jadi tidak bisa mengonfirmasi');
    assert_(me.pin_hash === Auth.hash(me.email, String(pin || '')), 'PIN kamu salah');
  },
  logReset_: function(n, who){
    God.ensure_(); Db.insert('AUDIT', {action: 'RESET PIN', ref_no: who, reason: 'Reset PIN oleh Manager', summary: 'PIN direset untuk ' + n + ' pengguna (PIN baru tidak disimpan)', n_change: n, by: who_(), at: nowStr_(), undone: true});
  },
  /** reset PIN satu pengguna: PIN sementara baru, tampil sekali. Boleh dipakai terus (tidak dipaksa ganti). */
  resetPin: function(a){
    need_('users'); a = a || {}; Users.confirm_(a.confirm_pin);
    var u = Auth.byEmail(a.email); assert_(u, 'User tidak ditemukan'); var pin = Users.pin6_(); Auth.setPin(u.email, pin); Users.logReset_(1, u.email);
    return {rows: [{email: u.email, name: u.name, role: u.role, pin: pin}]};
  },
  /** reset PIN semua pengguna aktif (akun sendiri hanya bila include_self) */
  resetAll: function(a){
    need_('users'); a = a || {}; Users.confirm_(a.confirm_pin);
    var self = a.include_self === true || a.include_self === 'true' || a.include_self === 1 || a.include_self === '1', me = String(CTX.user.email).toLowerCase(), rows = [];
    Db.all('USER').forEach(function(u){
      if (!u.active) return; if (!self && String(u.email).toLowerCase() === me) return;
      var pin = Users.pin6_(); Auth.setPin(u.email, pin); rows.push({email: u.email, name: u.name, role: u.role, pin: pin});
    });
    assert_(rows.length, 'Tidak ada pengguna yang direset'); Users.logReset_(rows.length, 'SEMUA');
    return {rows: rows};
  }
};

var Carrier = {
  list: function(){ return cleanAll_(Db.all('CARRIER').filter(function(c){ return c.active; })); },
  save: function(a){
    need_('manifest'); var n = str_(a.name); assert_(n, 'Nama ekspedisi wajib');
    var c = Db.get('CARRIER', n);
    if (c) Db.update('CARRIER', n, {kind: a.kind || c.kind, active: a.active === undefined ? true : bool_(a.active)});
    else Db.insert('CARRIER', {name: n, kind: a.kind === 'INTERNAL' ? 'INTERNAL' : 'EXTERNAL', active: true});
    return true;
  }
};

/* ===================== ITEM BOM (TEMPELAN) =====================
 * Item BOM (mis. MSA-SEA00000200) hanya "tempelan" di SO: baris itu menjelaskan set-nya, sedangkan yang dihitung (qty, stok, DO)
 * adalah baris KOMPONEN yang juga ada di SO (mis. MSA-463403 dan MSA-10083715). Baris tempelan tidak masuk total, reservasi stok, maupun DO. */
var Bom = {
  map: function(){
    var m = {}, rows; try { rows = Db.all('BOM'); } catch (e) { God.ensure_(['BOM']); rows = Db.all('BOM'); }   // sheet lama tanpa BOM: dibuat otomatis
    rows.forEach(function(b){ if (b.active === false || b.active === 'false') return; var per = Number(b.qty_per) || 0; if (!(per > 0)) return; (m[b.parent] = m[b.parent] || []).push({item: b.component, per: per, bom_id: b.bom_id, note: b.note || ''}); });
    return m;
  },
  /** tolak item BOM di dokumen stok (DO/GR/IT/...): pakai komponennya */
  refuse_: function(items){
    var m = Bom.map(), bad = []; items.forEach(function(it){ if (m[it]) bad.push(it); });
    assert_(!bad.length, 'Item BOM ' + bad.join(', ') + ' hanya tempelan di SO dan tidak punya stok/DO. Input komponennya: ' + bad.map(function(k){ return m[k].map(function(c){ return c.item; }).join(' + '); }).join(' ; '));
  },
  list: function(){
    need_('read'); var m = Bom.map(), eff = StockToday.eff().stock;
    return Object.keys(m).sort().map(function(p){ return {parent: p, name: So.nameOf(p), uom: So.uomOf_(p), isi: m[p].map(function(c){ return {bom_id: c.bom_id, item: c.item, name: So.nameOf(c.item), per: c.per, stock: eff[c.item] || 0, kenal: !!Db.get('ITEM', c.item), note: c.note}; })}; });
  },
  /** ganti seluruh isi satu item BOM. a: {parent, lines:[{item,qty}] | 'KODE QTY' per baris}; hapus:true = hapus */
  save: function(a){
    need_('bom'); var parent = code_(a.parent); assert_(parent, 'Kode item BOM wajib');
    var del = a.hapus === true || a.hapus === 'true' || a.hapus === 1, old = Db.where('BOM', function(b){ return b.parent === parent; });
    if (del) { old.forEach(function(b){ Db.remove('BOM', b); }); return {parent: parent, dihapus: old.length}; }
    var lines = parseLines_(a.lines), m = Bom.map();
    lines.forEach(function(l){
      assert_(l.item !== parent, 'Item BOM ' + parent + ' tidak boleh berisi dirinya sendiri');
      assert_(!m[l.item], l.item + ' sendiri item BOM; komponen harus barang biasa');
    });
    old.forEach(function(b){ Db.remove('BOM', b); });
    ensureItems_([{item: parent, qty: 1}].concat(lines));
    lines.forEach(function(l){ Db.insert('BOM', {parent: parent, component: l.item, qty_per: l.qty, note: str_(a.note), active: true}); });
    return {parent: parent, isi: lines.length};
  }
};

/* ===================== STOK (dari ledger) ===================== */
var Stock = {
  bal: function(){
    var b = {}; Db.all('LEDGER').forEach(function(l){ b[l.item] = (b[l.item] || 0) + l.qty_in - l.qty_out; });
    return b;
  },
  /** tulis satu baris ledger. Satu-satunya pintu masuk ke LEDGER. */
  post: function(doc, item, dir, qty, note){
    return Db.insert('LEDGER', {led_date: doc.doc_date, doc_id: doc.doc_id, doc_no: doc.doc_no, type: doc.type, item: item, qty_in: dir > 0 ? qty : 0, qty_out: dir < 0 ? qty : 0,
      ref: doc.so_no || doc.party || '', note: note || '', by: who_(), at: nowStr_()});
  }
};

function parseLines_(v){
  var out = [], idx = {};
  var add = function(item, qty){
    item = code_(item); qty = numId_(qty); assert_(item, 'Kode barang kosong'); assert_(qty > 0, 'Qty ' + item + ' harus lebih dari 0');
    if (idx[item] === undefined) { idx[item] = out.length; out.push({item: item, qty: qty}); } else out[idx[item]].qty += qty;
  };
  if (Array.isArray(v)) v.forEach(function(l){ add(l.item, l.qty); });
  else String(v || '').split(/\r?\n/).forEach(function(ln){
    ln = ln.trim(); if (!ln) return;
    var m = /^(.+?)[\s,;\t]+([\d.,]+)\s*$/.exec(ln); assert_(m, 'Baris tidak terbaca: "' + ln + '". Format: KODE  QTY');
    add(m[1], m[2]);
  });
  assert_(out.length, 'Barang belum diisi');
  return out;
}
function ensureItems_(lines){
  var fresh = [];
  lines.forEach(function(l){ if (!Db.get('ITEM', l.item)) { Db.insert('ITEM', {code: l.item, name: '', uom: ''}); fresh.push(l.item); } });
  return fresh;
}

/* ===================== SO + VALIDASI ===================== */
var So = {
  /** hitung kondisi semua SO: sudah DO, sisa, stok, diambil SO lain, tersedia. Inti prinsip #1 dan partial (banyak DO per SO). */
  calc: function(opt){
    opt = opt || {};
    var ef = StockToday.eff(), bal = ef.stock, sapm = ef.sap, sos = Db.all('SO'), lines = groupBy_(Db.all('SO_LINE'), function(l){ return l.so_no; });
    var docs = {}; Db.all('DOC').forEach(function(d){ if (d.type === 'DO' && d.status !== 'VOID') docs[d.doc_id] = d; });
    var dl = {};   // so_no|item -> [{doc_no, qty}]
    Db.all('DOC_LINE').forEach(function(l){ var d = docs[l.doc_id]; if (!d || !d.so_no) return; var k = d.so_no + '|' + l.item; (dl[k] = dl[k] || []).push({doc_no: d.doc_no, qty: l.qty}); });
    var out = {}, order = [], bom = Bom.map();
    sos.forEach(function(s){
      var rawLs = lines[s.so_no] || [], lastOf = {}, rem = {};   // item yang muncul di beberapa baris SO: qty DO dibagi berurutan (dulu dihitung penuh di tiap baris)
      rawLs.forEach(function(l, i){ lastOf[l.item] = i; });
      var ls = rawLs.map(function(l, i){
        var dos = dl[s.so_no + '|' + l.item] || [], tot = rem[l.item] === undefined ? sumBy_(dos, function(x){ return x.qty; }) : rem[l.item];
        var done = i === lastOf[l.item] ? tot : Math.min(tot, l.qty); rem[l.item] = tot - done;
        var ls_ = String(l.line_status || '').toUpperCase(), tempel = !!bom[l.item], closed = tempel || ls_ === 'CLOSE' || ls_ === 'CANCEL';
        return {line_id: l.line_id, note: l.line_note || '', item: l.item, qty: l.qty, done: done, dos: dos, sisa: closed ? 0 : Math.max(l.qty - done, 0), lebih: closed ? 0 : Math.max(done - l.qty, 0), lstat: ls_, closed: closed, tempel: tempel};
      });
      var rl = ls.filter(function(l){ return !l.tempel; });   // item BOM = tempelan, tidak dihitung
      ls.forEach(function(l){ if (l.tempel) l.kit = bom[l.item].map(function(p){ var inSo = sumBy_(rl.filter(function(x){ return x.item === p.item; }), function(x){ return x.qty; }); return {item: p.item, per: p.per, need: round_(p.per * l.qty), in_so: inSo, ok: inSo >= round_(p.per * l.qty) - 1e-9}; }); });
      var tq = sumBy_(rl, function(l){ return l.qty; }), td = sumBy_(rl, function(l){ return l.closed ? l.qty : Math.min(l.done, l.qty); }), sisa = sumBy_(rl, function(l){ return l.sisa; });
      var ndo = {}; ls.forEach(function(l){ l.dos.forEach(function(x){ ndo[x.doc_no] = 1; }); });
      var allClosed = rl.length > 0 && rl.every(function(l){ return l.closed; });
      var st = s.status === 'CANCELLED' ? 'BATAL' : (allClosed ? 'SELESAI' : td === 0 ? (s.validated ? 'TERVALIDASI' : 'BARU') : (sisa === 0 ? 'SELESAI' : 'SEBAGIAN'));
      out[s.so_no] = {so: s, lines: ls, status: st, total_qty: tq, done_qty: td, sisa_qty: sisa, do_count: Object.keys(ndo).length};
      var held = s.hold === true || s.hold === 'true'; out[s.so_no].held = held;
      if (s.validated && s.status === 'OPEN' && !held) order.push(s);
    });
    order.sort(function(a, b){ return (a.validated_at + a.so_no) < (b.validated_at + b.so_no) ? -1 : 1; });
    // reservasi: SO tervalidasi lebih dulu mengambil stok lebih dulu
    var reserved = {};   // item -> [{so_no, sisa}] urut validasi
    order.forEach(function(s){ out[s.so_no].lines.forEach(function(l){ if (l.sisa > 0 && l.lstat !== 'HOLD') (reserved[l.item] = reserved[l.item] || []).push({so_no: s.so_no, sisa: l.sisa}); }); });
    Object.keys(out).forEach(function(no){
      var c = out[no]; if (c.status === 'BATAL') { c.kondisi = 'BATAL'; return; }
      var myPos = order.indexOf(c.so);
      c.lines.forEach(function(l){
        if (l.tempel) { l.stock = 0; l.sap = null; l.taken = []; l.taken_qty = 0; l.tersedia = 0; l.kurang = 0; l.state = 'TEMPEL'; return; }
        var res = reserved[l.item] || [], taken = [], takenQty = 0;
        for (var i = 0; i < res.length; i++) { if (res[i].so_no === no) break; taken.push(res[i]); takenQty += res[i].sisa; }
        // SO yang belum divalidasi melihat seluruh reservasi (semua yang sudah divalidasi lebih dulu daripada dia)
        if (myPos < 0) { taken = res.slice(); takenQty = sumBy_(res, function(r){ return r.sisa; }); }
        l.stock = bal[l.item] || 0; l.sap = sapm[l.item] || null; l.taken = taken; l.taken_qty = takenQty; l.tersedia = l.stock - takenQty;
        l.kurang = l.sisa > 0 ? Math.max(l.sisa - Math.max(l.tersedia, 0), 0) : 0;
        l.state = l.sisa === 0 ? (l.done > 0 ? 'SELESAI' : 'KOSONG') : (l.kurang > 0 ? 'KURANG' : 'CUKUP');
      });
      c.kurang_lines = c.lines.filter(function(l){ return l.kurang > 0; }).length;
      // kondisi SO (mengikuti AppSheet terakhir): READY / PARTIAL / HOLD / CLOSE
      var anyHold = c.held || c.lines.some(function(l){ return !l.closed && l.lstat === 'HOLD'; }), anyPart = c.status === 'SEBAGIAN' || c.lines.some(function(l){ return !l.closed && (l.lstat === 'PARTIAL' || (l.sisa > 0 && l.tersedia > 0 && l.tersedia < l.sisa)); });
      c.kondisi = c.status === 'SELESAI' ? 'CLOSE' : anyHold ? 'HOLD' : anyPart ? 'PARTIAL' : 'READY';
    });
    return out;
  },
  nameOf: function(it){ var i = Db.get('ITEM', it); return i ? i.name : ''; },
  uomOf_: function(it){ var i = Db.get('ITEM', it); return i ? String(i.uom || '').split(',')[0].trim() : ''; },
  binOf_: function(it){ var i = Db.get('ITEM', it); return i ? String(i.bin || '') : ''; },
  card: function(c){
    var s = c.so;
    return {so_no: s.so_no, so_date: s.so_date, customer: s.customer, sales: s.sales, status: c.status, validated: s.validated, validated_by: nameOf_(s.validated_by), validated_at: s.validated_at,
      po: c.so.po || '', created_at: s.created_at || '', kondisi: c.kondisi, hold: !!c.held, hold_note: s.hold_note || '', total_qty: c.total_qty, done_qty: c.done_qty, sisa_qty: c.sisa_qty, do_count: c.do_count, kurang_lines: c.kurang_lines || 0, note: s.note,
      lines: c.lines.map(function(l){ return {tempel: !!l.tempel, kit: l.kit ? l.kit.map(function(k){ return {item: k.item, name: So.nameOf(k.item), per: k.per, need: k.need, in_so: k.in_so, ok: k.ok}; }) : null, line_id: l.line_id, note: l.note, lstat: l.lstat, closed: l.closed, item: l.item, name: So.nameOf(l.item), uom: So.uomOf_(l.item), bin: So.binOf_(l.item), qty: l.qty, done: l.done, dos: l.dos, sisa: l.sisa, lebih: l.lebih, stock: l.stock, taken: l.taken, taken_qty: l.taken_qty, tersedia: l.tersedia, kurang: l.kurang, state: l.state, sap: l.sap ? {committed: l.sap.committed, available: l.sap.available, avail_now: l.sap.avail_now, unposted: l.sap.unposted || 0, ordered: l.sap.ordered, data_at: l.sap.data_at} : null}; })};
  },
  list: function(a){
    a = a || {};
    var calc = So.calc(), q = str_(a.q).toLowerCase(), tab = a.tab || 'AKTIF', out = [];
    Object.keys(calc).forEach(function(no){
      var c = calc[no], s = c.so;
      if (q && (s.so_no + ' ' + s.customer + ' ' + s.sales + ' ' + c.lines.map(function(l){ return l.item; }).join(' ')).toLowerCase().indexOf(q) < 0) return;
      var ok;
      switch (tab) {
        case 'BELUM': ok = c.status === 'BARU'; break;
        case 'VALID': ok = c.status === 'TERVALIDASI'; break;
        case 'SEBAGIAN': ok = c.status === 'SEBAGIAN'; break;
        case 'KURANG': ok = c.status !== 'BATAL' && c.status !== 'SELESAI' && !c.held && (c.kurang_lines || 0) > 0; break;
        case 'SELESAI': case 'CLOSE': ok = c.kondisi === 'CLOSE'; break;
        case 'READY': ok = c.kondisi === 'READY'; break;
        case 'PARTIAL': ok = c.kondisi === 'PARTIAL'; break;
        case 'HOLD': ok = c.kondisi === 'HOLD'; break;
        case 'SEMUA': ok = true; break;
        default: ok = c.kondisi === 'READY' || c.kondisi === 'PARTIAL' || c.kondisi === 'HOLD';
      }
      if (ok) out.push(So.card(c));
    });
    var dir = a.order === 'asc' ? -1 : 1;
    out.sort(function(x, y){ return ((y.so_date || '0000-00-00') + '|' + (y.created_at || '') + '|' + y.so_no) < ((x.so_date || '0000-00-00') + '|' + (x.created_at || '') + '|' + x.so_no) ? -dir : dir; });   // bertanggal dulu (terbaru di atas); SO tanpa tanggal (impor lama) paling bawah
    var counts = {AKTIF: 0, BELUM: 0, READY: 0, PARTIAL: 0, HOLD: 0, CLOSE: 0, KURANG: 0};
    Object.keys(calc).forEach(function(no){ var c = calc[no]; if (c.kondisi === 'BATAL') return; counts[c.kondisi]++; if (c.kondisi !== 'CLOSE') counts.AKTIF++; if (c.status === 'BARU') counts.BELUM++;
      if (c.status !== 'SELESAI' && !c.held && (c.kurang_lines || 0) > 0) counts.KURANG++; });
    var sum = {so: out.length, do_count: 0, qty: 0, done: 0, sisa: 0, kurang: 0}, nd = {};
    out.forEach(function(c){ sum.qty += c.total_qty; sum.done += c.done_qty; sum.sisa += c.sisa_qty; if (c.kurang_lines > 0 && c.kondisi !== 'CLOSE' && !c.hold) sum.kurang++; c.lines.forEach(function(l){ l.dos.forEach(function(x){ nd[x.doc_no] = 1; }); }); });
    sum.do_count = Object.keys(nd).length;
    return {rows: out.slice(0, a.limit || 150), total: out.length, counts: counts, sum: sum};
  },
  detail: function(no){ var c = So.calc()[no]; assert_(c, 'SO tidak ditemukan: ' + no); return So.card(c); },
  /** simpan satu SO. Jika SO sudah ada & belum ada DO, barisnya diganti (validasi di-reset). */
  save: function(a, force){
    need_('so'); var no = str_(a.so_no); assert_(/^[A-Za-z0-9\-\/]+$/.test(no), 'No SO wajib (huruf/angka)'); assert_(str_(a.customer), 'Customer wajib');
    var lines = parseLines_(a.lines), ex = Db.get('SO', no);
    if (ex) {
      assert_(ex.status === 'OPEN', 'SO ' + no + ' sudah dibatalkan');
      var c = So.calc()[no]; assert_(force || (c.done_qty === 0 && c.do_count === 0), 'SO ' + no + (c.do_count > 0 ? ' sudah punya DO' : ' sudah punya baris CLOSE / terkirim') + '; barisnya tidak bisa diganti langsung. Ajukan permintaan ubah SO ke Manager (Monitoring SO > Minta ubah).');
      Db.where('SO_LINE', function(l){ return l.so_no === no; }).forEach(function(l){ Db.remove('SO_LINE', l); });
      var keepV = force && ex.validated; Db.update('SO', no, {customer: str_(a.customer), sales: str_(a.sales), so_date: normDate_(a.so_date) || ex.so_date, note: str_(a.note), po: str_(a.po) || ex.po || '', validated: keepV ? true : false, validated_by: keepV ? ex.validated_by : '', validated_at: keepV ? ex.validated_at : ''});
    } else Db.insert('SO', {so_no: no, so_date: normDate_(a.so_date) || todayStr_(), customer: str_(a.customer), sales: str_(a.sales), status: 'OPEN', validated: false, note: str_(a.note), po: str_(a.po), created_by: who_(), created_at: nowStr_()});
    var fresh = ensureItems_(lines);
    lines.forEach(function(l){ Db.insert('SO_LINE', {so_no: no, item: l.item, qty: l.qty}); });
    try { Notif.so({so_no: no, baru: !ex, customer: str_(a.customer), sales: str_(a.sales), po: str_(a.po) || (ex && ex.po) || '', n_item: lines.length, qty: round_(lines.reduce(function(s, l){ return s + l.qty; }, 0)), validated: !!(Db.get('SO', no) || {}).validated}); } catch (e) {}
    return {so_no: no, replaced: !!ex, item_baru: fresh};
  },
  /** tempel banyak baris dari sheet: SO, tanggal, customer, (sales), item, qty. Header dikenali otomatis bila ada. */
  paste: function(a){
    need_('so'); var rows = String(a.text || '').split(/\r?\n/).map(function(r){ return r.split('\t'); }).filter(function(r){ return r.join('').trim(); });
    assert_(rows.length, 'Tidak ada data');
    var ix = {so: 0, date: 1, cust: 2, item: 3, qty: 4, sales: -1};
    var h = rows[0].map(function(x){ return String(x).toLowerCase().replace(/[^a-z0-9]/g, ''); });
    if (h.some(function(x){ return /^(noso|sonumber|so|sonum)$/.test(x); }) || h.some(function(x){ return /itemcode|kodebarang|item$/.test(x); })) {
      var find = function(re){ for (var i = 0; i < h.length; i++) if (re.test(h[i])) return i; return -1; };
      ix = {so: find(/^(noso|sonumber|so|sonum)$/), date: find(/tanggal|date|sodate/), cust: find(/customername|customer|pelanggan/), item: find(/itemcode|kodebarang|^item$/), qty: find(/openqty|qtyso|^qty$|jumlah/), sales: find(/^sales/)};
      assert_(ix.so >= 0 && ix.cust >= 0 && ix.item >= 0 && ix.qty >= 0, 'Header tidak lengkap. Perlu kolom: No SO, Customer, Item Code, Qty');
      rows.shift();
    }
    var by = {}, order = [];
    rows.forEach(function(r, i){
      var no = str_(r[ix.so]); if (!no) return;
      var g = by[no]; if (!g) { g = by[no] = {so_no: no, so_date: ix.date >= 0 ? r[ix.date] : '', customer: str_(r[ix.cust]), sales: ix.sales >= 0 ? str_(r[ix.sales]) : '', lines: []}; order.push(no); }
      var it = str_(r[ix.item]), q = numId_(r[ix.qty]); if (!it) return;
      assert_(q > 0, 'Baris ' + (i + 1) + ': qty ' + it + ' harus > 0'); g.lines.push({item: it, qty: q});
    });
    var res = {baru: 0, ganti: 0, lewat: [], item_baru: []};
    order.forEach(function(no){
      var g = by[no]; if (!g.lines.length) return;
      var ex = Db.get('SO', no);
      if (ex) { var c = So.calc()[no]; if (c.do_count > 0 || ex.status !== 'OPEN') { res.lewat.push(no + ' (sudah ada DO / batal)'); return; } if (!a.replace) { res.lewat.push(no + ' (sudah ada)'); return; } }
      var r = So.save(g); if (r.replaced) res.ganti++; else res.baru++; res.item_baru = res.item_baru.concat(r.item_baru);
    });
    return res;
  },
  validate: function(a){
    need_('validate'); var s = Db.get('SO', a.so_no); assert_(s && s.status === 'OPEN', 'SO tidak ditemukan / sudah batal');
    if (a.allReady) {   // semua item READY sekaligus (dipakai tes / impor); UI memakai so.validateLines
      Db.where('SO_LINE', function(l){ return l.so_no === s.so_no; }).forEach(function(l){ var x = String(l.line_status || '').toUpperCase(); if (x !== 'CLOSE' && x !== 'CANCEL') Db.update('SO_LINE', l, {line_status: 'READY', line_note: ''}); });
      Db.update('SO', s, {validated: true, validated_by: who_(), validated_at: nowStr_()});
      return So.detail(s.so_no);
    }
    assert_(a.off, 'Validasi dilakukan per item (READY / PARTIAL / HOLD) lewat tombol Validasi.');
    Db.update('SO', s, {validated: false, validated_by: '', validated_at: ''});
    Db.where('SO_LINE', function(l){ return l.so_no === s.so_no; }).forEach(function(l){
      var x = String(l.line_status || '').toUpperCase(); if (x === 'READY' || x === 'PARTIAL' || x === 'HOLD') Db.update('SO_LINE', l, {line_status: '', line_note: ''});
    });
    return So.detail(s.so_no);
  },
  /** Validasi per item (READY / PARTIAL / HOLD) lalu SO ditandai tervalidasi. PARTIAL dan HOLD wajib catatan. Baris yang sudah CLOSE/CANCEL tidak diubah. */
  validateLines: function(a){
    need_('validate'); var s = Db.get('SO', a.so_no); assert_(s && s.status === 'OPEN', 'SO tidak ditemukan / sudah batal');
    var ls = Db.where('SO_LINE', function(l){ return l.so_no === s.so_no; }), pick = {};
    (a.lines || []).forEach(function(x){ pick[x.line_id] = x; });
    var upd = [], bomM = Bom.map();
    ls.forEach(function(l){
      var cur = String(l.line_status || '').toUpperCase(); if (cur === 'CLOSE' || cur === 'CANCEL') return;
      if (bomM[l.item]) return;   // item BOM = tempelan di SO, tidak divalidasi (yang divalidasi komponennya)
      var x = pick[l.line_id]; assert_(x, 'Item ' + l.item + ' belum dipilih hasilnya');
      var r = String(x.result || '').toUpperCase(); assert_(['READY', 'PARTIAL', 'HOLD'].indexOf(r) >= 0, 'Hasil ' + l.item + ' harus READY, PARTIAL atau HOLD');
      var nt = str_(x.note); assert_(r === 'READY' || nt, 'Catatan wajib untuk ' + l.item + ' (' + r + ')');
      upd.push([l, r, r === 'READY' ? '' : nt]);
    });
    assert_(upd.length > 0, 'Tidak ada item yang bisa divalidasi');
    upd.forEach(function(u){ Db.update('SO_LINE', u[0], {line_status: u[1], line_note: u[2]}); });
    Db.update('SO', s, {validated: true, validated_by: who_(), validated_at: nowStr_()});
    return So.detail(s.so_no);
  },
  /** HOLD: SO ditahan (mis. barang rusak / menunggu keputusan). SO yang di-HOLD tidak menahan stok. */
  hold: function(a){
    need_('validate'); var s = Db.get('SO', a.so_no); assert_(s && s.status === 'OPEN', 'SO tidak ditemukan / sudah batal');
    if (a.off) Db.update('SO', s, {hold: false, hold_note: ''});
    else { assert_(str_(a.reason), 'Alasan hold wajib'); Db.update('SO', s, {hold: true, hold_note: str_(a.reason)}); }
    return So.detail(s.so_no);
  },
  cancel: function(a){
    need_('so'); var s = Db.get('SO', a.so_no); assert_(s, 'SO tidak ditemukan'); assert_(str_(a.reason), 'Alasan wajib');
    var c = So.calc()[s.so_no]; assert_(can_('koreksi') || !c || c.do_count === 0, 'SO ' + s.so_no + ' sudah punya DO. Ajukan permintaan batal ke Manager (Monitoring SO > Minta batal).');
    return So.cancelNow_(s, a.reason);
  },
  cancelNow_: function(s, reason){
    Db.update('SO', s, {status: 'CANCELLED', note: (s.note ? s.note + ' | ' : '') + 'BATAL: ' + str_(reason)});
    return true;
  }
};

/* ===================== DOKUMEN: DO / IT / RETURN / DAMAGE / GR ===================== */
var Docs = {
  /** SATU-SATUNYA tempat ledger bergerak. Nomor SAP + barang -> baris ledger. DO tidak pernah ditolak karena master/stok/SO; hanya diberi peringatan. */
  save: function(a){
    var type = a.type; assert_(DOC_TYPES[type] && type !== 'ADJ', 'Jenis dokumen tidak dikenal'); need_(type === 'GR' ? 'gr' : 'doc');
    var no = str_(a.doc_no); assert_(/^[A-Za-z0-9\-\/_.]+$/.test(no), 'No dokumen wajib (tanpa spasi)');
    var id = type + '-' + no, old = Db.get('DOC', id);
    assert_(!old, 'Dokumen ' + type + ' ' + no + ' sudah ada' + (old && old.status === 'VOID' ? ' (sudah di-void; pakai nomor lain)' : '') + '.');
    var date = normDate_(a.doc_date) || todayStr_(); assert_(date <= addDays_(todayStr_(), 1), 'Tanggal di masa depan');
    var lines = parseLines_(a.lines), warns = [], dir = DOC_TYPES[type].dir, from = str_(a.from_wh).toUpperCase(), to = str_(a.to_wh).toUpperCase();
    if (type === 'IT') {
      if (!from && to && to !== WH) from = WH; if (!to && from && from !== WH) to = WH;
      assert_(from && to && from !== to, 'IT: isi gudang asal dan tujuan'); assert_(from === WH || to === WH, 'IT harus melibatkan ' + WH);
      dir = from === WH ? -1 : 1;
    } else { from = ''; to = ''; }
    var cross = null;
    if (type === 'IT') {
      var other = Wh.get_(dir < 0 ? to : from);
      if (other && other.code !== WH) {
        assert_(other.active !== false, 'Gudang ' + other.code + ' tidak aktif');
        assert_(dir < 0, 'IT dari gudang ' + other.code + ' dibuat di gudang asal (' + other.code + '), lalu diterima di sini lewat "Terima IT"');
        cross = other;
      }
    }
    var party = str_(a.party), soNo = str_(a.so_no), soCalc = null;
    if (type === 'DO' && soNo) {
      soCalc = So.calc()[soNo];
      if (!soCalc) warns.push('SO ' + soNo + ' tidak ditemukan di aplikasi; DO tetap masuk ledger');
      else { if (soCalc.so.status === 'CANCELLED') warns.push('SO ' + soNo + ' berstatus batal'); if (!party) party = soCalc.so.customer; }
    }
    assert_(type !== 'DO' || party, 'DO: customer wajib (atau isi No SO yang sudah ada)');
    Bom.refuse_(lines.map(function(l){ return l.item; }));
    var fresh = ensureItems_(lines); if (fresh.length) warns.push('Item baru ditambahkan ke master: ' + fresh.join(', '));
    var efs = StockToday.eff(), bal = efs.stock, lbl = efs.has ? 'stok (Stock Today + pergerakan)' : 'saldo ledger';
    lines.forEach(function(l){
      if (dir < 0 && (bal[l.item] || 0) < l.qty) warns.push(l.item + ': ' + lbl + ' ' + (bal[l.item] || 0) + ' lebih kecil dari qty ' + l.qty + ' (ledger jadi minus, cek GR/IT yang belum diinput)');
      if (type === 'DO' && soCalc) {
        var sl = soCalc.lines.filter(function(x){ return x.item === l.item; })[0];
        if (!sl) warns.push(l.item + ' tidak ada di SO ' + soNo); else if (l.qty > sl.sisa) warns.push(l.item + ': qty DO ' + l.qty + ' melebihi sisa SO ' + sl.sisa);
        // item SO yang divalidasi PARTIAL: DO tidak boleh lebih dari stok tersedia (SO minta 6, stok 2 -> DO maksimal 2)
        if (sl && !sl.closed && sl.lstat === 'PARTIAL') { var cap = Math.max(num_(sl.tersedia), 0); assert_(l.qty <= cap + 1e-9, l.item + ': SO ' + soNo + ' divalidasi PARTIAL. Stok tersedia ' + fmtN_(cap) + ', jadi DO maksimal ' + fmtN_(cap) + ' (SO minta ' + fmtN_(sl.qty) + '). Isi sesuai stok, sisanya tetap di SO. Bila barang sudah lengkap, ubah validasi item jadi READY dulu.'); }
      }
    });
    var mode = a.ship_mode === 'INTERNAL' || a.ship_mode === 'EXTERNAL' ? a.ship_mode : '', car = str_(a.carrier);
    if (car) { var cr = Db.get('CARRIER', car); if (!cr) { Db.insert('CARRIER', {name: car, kind: mode || 'EXTERNAL', active: true}); cr = Db.get('CARRIER', car); } if (!mode) mode = cr.kind; }
    if (mode === 'INTERNAL' && !car) car = 'Kurir WH';
    var total = sumBy_(lines, function(l){ return l.qty; });
    if (cross) {   // IT dua sisi: sisi masuk dibuat di gudang tujuan dulu (status DIKIRIM, belum menambah stok sampai diterima)
      var mir = {id: id, no: no, date: date, party: party, from: from, to: to, total: total, note: str_(a.note), lines: lines, by: who_()};
      Wh.with(cross.code, function(){
        assert_(!Db.get('DOC', mir.id), 'IT ' + mir.no + ' sudah ada di gudang ' + cross.code);
        ensureItems_(mir.lines);
        Db.insert('DOC', {doc_id: mir.id, doc_no: mir.no, type: 'IT', doc_date: mir.date, party: mir.party, from_wh: mir.from, to_wh: mir.to, status: 'DIKIRIM', total_qty: mir.total, note: mir.note, created_by: mir.by, created_at: nowStr_(), sent_at: nowStr_()});
        mir.lines.forEach(function(l){ Db.insert('DOC_LINE', {doc_id: mir.id, item: l.item, qty: l.qty}); });
        Docs.track(mir.id, 'DIKIRIM', 'IT dari ' + mir.from + ' dalam perjalanan: ' + mir.total + ' unit, menunggu diterima');
      });
    }
    var d = Db.insert('DOC', {doc_id: id, doc_no: no, type: type, doc_date: date, so_no: type === 'DO' ? soNo : '', tujuan: str_(a.tujuan), party: party, from_wh: from, to_wh: to,
      ship_mode: type === 'DO' ? mode : '', carrier: type === 'DO' ? car : '', status: type === 'DO' ? 'BARU' : (cross ? 'DIKIRIM' : 'POSTED'), total_qty: total, note: str_(a.note), warn: warns.join(' | ').slice(0, 900), created_by: who_(), created_at: nowStr_()});
    lines.forEach(function(l){ Db.insert('DOC_LINE', {doc_id: id, item: l.item, qty: l.qty}); Stock.post(d, l.item, dir, l.qty, type === 'IT' ? from + ' -> ' + to : ''); });
    Docs.track(id, 'LEDGER', dir < 0 ? 'stok keluar ' + total : 'stok masuk ' + total);
    if ((type === 'GR' || type === 'RETURN') && !a.nowa) Notify.gir_(d, lines, type);
    return {doc_id: id, warns: warns, total_qty: total, arah: dir < 0 ? 'KELUAR' : 'MASUK'};
  },
  /** IT dua sisi: gudang tujuan menerima barang -> stok masuk, status DITERIMA di kedua gudang */
  receiveIt: function(a){
    need_('receive'); var d = Db.get('DOC', a.doc_id); assert_(d && d.type === 'IT' && d.to_wh === WH, 'IT masuk tidak ditemukan di gudang ' + WH);
    assert_(d.status === 'DIKIRIM', 'IT ini berstatus ' + d.status + ', bukan menunggu diterima');
    var lines = Db.where('DOC_LINE', function(l){ return l.doc_id === d.doc_id; }), qtyMap = {};
    (a.lines || []).forEach(function(x){ qtyMap[str_(x.item)] = num_(x.qty); });
    var total = 0, diff = [];
    lines.forEach(function(l){ var q = qtyMap[l.item] === undefined ? l.qty : qtyMap[l.item]; assert_(q >= 0, 'Qty tidak valid'); if (q !== l.qty) diff.push(l.item + ' ' + l.qty + '→' + q); total += q; Stock.post(d, l.item, 1, q, d.from_wh + ' -> ' + d.to_wh); });
    var now = nowStr_(), note = diff.length ? 'Selisih diterima: ' + diff.join(', ') : '';
    Db.update('DOC', d, {status: 'DITERIMA', received_at: now, received_by: who_(), total_qty: total, note: (d.note ? d.note + ' | ' : '') + note});
    Docs.track(d.doc_id, 'DITERIMA', 'Diterima ' + total + ' unit' + (note ? ' · ' + note : ''));
    var from = d.from_wh, did = d.doc_id, by = who_();
    Wh.with(from, function(){ var o = Db.get('DOC', did); if (!o) return; Db.update('DOC', o, {status: 'DITERIMA', received_at: now, received_by: by}); Docs.track(did, 'DITERIMA', 'Diterima gudang ' + WH_NAME_(d.to_wh) + (note ? ' · ' + note : '')); });
    Notify.gir_(Object.assign({}, d, {total_qty: total}), lines.map(function(l){ return {item: l.item, qty: qtyMap[l.item] === undefined ? l.qty : qtyMap[l.item]}; }), 'IT');
    return {doc_id: d.doc_id, total_qty: total, selisih: diff};
  },
  /** IT yang sedang menuju gudang ini */
  itMasuk: function(){
    need_('receive');
    return Db.where('DOC', function(d){ return d.type === 'IT' && d.to_wh === WH && d.status === 'DIKIRIM'; }).map(function(d){
      var o = clean_(d); o.lines = Db.where('DOC_LINE', function(l){ return l.doc_id === d.doc_id; }).map(function(l){ return {item: l.item, qty: l.qty}; }); return o; });
  },
  track: function(id, step, note, photo){ return Db.insert('TRACK', {doc_id: id, step: step, by: who_(), at: nowStr_(), note: note || '', photo_url: photo || ''}); },
  row: function(d){
    var o = clean_(d); o.created_name = nameOf_(d.created_by); o.type_label = DOC_TYPES[d.type].label;
    o.arah = d.type === 'ADJ' ? 'ADJ' : d.type === 'IT' ? (d.from_wh === WH ? 'KELUAR' : 'MASUK') : (DOC_TYPES[d.type].dir < 0 ? 'KELUAR' : 'MASUK');
    if (d.type === 'DO') o.umur_hari = d.status === 'DO_BALIK' ? ageDays_(d.sent_at || d.doc_date, d.returned_at) : ageDays_(d.sent_at || d.doc_date);
    return o;
  },
  list: function(a){
    a = a || {}; var q = str_(a.q).toLowerCase(), from = normDate_(a.from), to = normDate_(a.to), out = [];
    Db.all('DOC').forEach(function(d){
      if (a.type && d.type !== a.type) return; if (a.status && d.status !== a.status) return;
      if (a.carrier && d.carrier !== a.carrier) return;
      if (from && d.doc_date < from) return; if (to && d.doc_date > to) return;
      if (a.nocarrier && (d.type !== 'DO' || d.carrier || d.status === 'VOID')) return;
      if (a.open && !(d.type === 'DO' && (d.status === 'DIKIRIM' || d.status === 'DITERIMA'))) return;
      if (q && (d.doc_no + ' ' + d.party + ' ' + d.so_no + ' ' + d.carrier + ' ' + (d.note || '')).toLowerCase().indexOf(q) < 0) return;
      out.push(d);
    });
    var dirD = a.order === 'asc' ? -1 : 1;
    out.sort(function(x, y){ return (y.doc_date + y.created_at + y.doc_no) < (x.doc_date + x.created_at + x.doc_no) ? -dirD : dirD; });
    var n = Db.all('DOC_LINE'), cnt = {}; n.forEach(function(l){ cnt[l.doc_id] = (cnt[l.doc_id] || 0) + 1; });
    var lim = a.limit || 300;
    return {rows: out.slice(0, lim).map(function(d){ var o = Docs.row(d); o.n_item = cnt[d.doc_id] || 0; return o; }), total: out.length};
  },
  detail: function(id){
    var d = Db.get('DOC', id); assert_(d, 'Dokumen tidak ditemukan');
    var o = Docs.row(d); o.lines = Db.where('DOC_LINE', function(l){ return l.doc_id === id; }).map(function(l){ return {item: l.item, name: So.nameOf(l.item), uom: So.uomOf_(l.item), qty: l.qty}; });
    o.track = Db.where('TRACK', function(t){ return t.doc_id === id; }).map(function(t){ return {step: t.step, by: nameOf_(t.by), at: t.at, note: t.note, photo: t.photo_url || ''}; });
    return o;
  },
  /** jenis kirim / ekspedisi / catatan. Tidak menyentuh ledger. */
  update: function(a){
    need_('doc'); var d = Db.get('DOC', a.doc_id); assert_(d && d.status !== 'VOID', 'Dokumen tidak ditemukan / sudah void'); assert_(d.type === 'DO', 'Hanya DO yang punya jenis kirim');
    var patch = {};
    if (a.ship_mode !== undefined) patch.ship_mode = a.ship_mode === 'INTERNAL' || a.ship_mode === 'EXTERNAL' ? a.ship_mode : '';
    if (a.carrier !== undefined) { var c = str_(a.carrier); if (c && !Db.get('CARRIER', c)) Db.insert('CARRIER', {name: c, kind: patch.ship_mode || 'EXTERNAL', active: true}); patch.carrier = c; if (c && patch.ship_mode === undefined) patch.ship_mode = Db.get('CARRIER', c).kind; }
    if (patch.ship_mode === 'INTERNAL' && !(patch.carrier || d.carrier)) patch.carrier = 'Kurir WH';
    if (a.note !== undefined) patch.note = str_(a.note);
    if (a.tujuan !== undefined) patch.tujuan = str_(a.tujuan);
    if (a.so_no !== undefined && !d.so_no) patch.so_no = str_(a.so_no);
    Db.update('DOC', d, patch); return true;
  },
  /** resi pengiriman ekspedisi: nomor resi dan/atau foto resi. Tidak mengubah status atau ledger. Boleh diganti (tercatat di jejak). */
  resi: function(a){
    need_('manifest'); var d = Db.get('DOC', a.doc_id); assert_(d && d.type === 'DO' && d.status !== 'VOID', 'DO tidak ditemukan / sudah void');
    var no = str_(a.resi_no), p = {}, url = '';
    if (a.photo || a.photo_url) { try { url = Photo.resolve_({photo: a.photo, url: a.photo_url}, 'RESI-' + d.doc_no + '-' + todayStr_(), 'WMS_RESI'); } catch (e) { assert_(false, 'Foto resi gagal disimpan ke Drive: ' + String(e && e.message || e).slice(0, 140)); } }
    assert_(no || url || d.resi_no || d.resi_url, 'Isi nomor resi atau unggah foto resi');
    if (a.resi_no !== undefined) { assert_(/^[A-Za-z0-9\-\/_. ]{0,60}$/.test(no), 'Nomor resi: huruf/angka, maksimal 60 karakter'); p.resi_no = no; }
    if (url) p.resi_url = url;
    Db.update('DOC', d, p);
    Docs.track(d.doc_id, 'RESI', 'Resi ' + (p.resi_no !== undefined ? p.resi_no || '(dikosongkan)' : d.resi_no || '') + (url ? ' · foto resi' : '') + (d.carrier ? ' · ' + d.carrier : ''), url);
    return {ok: true, resi_no: p.resi_no !== undefined ? p.resi_no : d.resi_no || '', resi_url: url || d.resi_url || ''};
  },
  /** perpindahan status DO: DIKIRIM -> DITERIMA -> DO_BALIK. Tidak pernah menyentuh ledger. */
  mark: function(a){
    var to = a.to; assert_(['DIKIRIM', 'DITERIMA', 'DO_BALIK'].indexOf(to) >= 0, 'Status tujuan tidak valid');
    need_(to === 'DITERIMA' ? 'receive' : 'manifest');
    var ids = a.doc_ids || [a.doc_id], at = a.at ? (normDate_(a.at) + ' 12:00:00') : nowStr_(), done = [], skip = [];
    ids.forEach(function(id){
      var d = Db.get('DOC', id); if (!d || d.type !== 'DO' || d.status === 'VOID') { skip.push(id + ' bukan DO aktif'); return; }
      if (d.status === to) { skip.push(d.doc_no + ' sudah ' + to); return; }
      if (d.status === 'DO_BALIK') { skip.push(d.doc_no + ' sudah DO balik'); return; }
      var p = {status: to};
      if (to === 'DIKIRIM') { if (d.status !== 'BARU') { skip.push(d.doc_no + ' sudah dikirim'); return; } p.sent_at = at; }
      var rphoto = '';
      if (to === 'DITERIMA') {
        p.received_at = at; if (!d.sent_at) p.sent_at = at;
        if (str_(a.received_by)) p.received_by = str_(a.received_by);
        if (a.photo || a.photo_url) { try { rphoto = Photo.resolve_({photo: a.photo, url: a.photo_url}, 'POD-' + d.doc_no + '-' + todayStr_(), 'WMS_POD'); p.pod_url = rphoto; } catch (e) { assert_(false, 'Foto penerima gagal disimpan ke Drive: ' + String(e && e.message || e).slice(0, 140)); } }
      }
      if (to === 'DO_BALIK') { p.returned_at = at; if (!d.sent_at) p.sent_at = at; }
      Db.update('DOC', d, p); Docs.track(id, to, to === 'DITERIMA' && p.received_by ? 'Diterima ' + p.received_by + (str_(a.note) ? ' · ' + str_(a.note) : '') : str_(a.note), rphoto); done.push(d.doc_no);
      if (to === 'DITERIMA' && Notify.mode_() === 'ADMIN') Notify.doc_(Db.get('DOC', id), 'TERKIRIM', {by: p.received_by || '', url: rphoto, admin: nameOf_(who_()), at: at});
    });
    return {ok: done, skip: skip};
  },
  void: function(a){
    need_('void'); var d = Db.get('DOC', a.doc_id); assert_(d && d.status !== 'VOID', 'Dokumen tidak ditemukan / sudah void'); assert_(d.type !== 'ADJ', 'Adjustment opname tidak bisa di-void; buat opname koreksi'); assert_(str_(a.reason), 'Alasan void wajib');
    var dir = d.type === 'IT' ? (d.from_wh === WH ? -1 : 1) : DOC_TYPES[d.type].dir, noLedger = d.type === 'IT' && d.to_wh === WH && d.status === 'DIKIRIM';
    if (d.type === 'IT' && d.from_wh === WH && d.to_wh !== WH && Wh.get_(d.to_wh)) {   // IT dua sisi: sisi tujuan ikut di-void bila belum diterima
      var dest = d.to_wh, did = d.doc_id, why = str_(a.reason), blocked = false;
      Wh.with(dest, function(){ var m = Db.get('DOC', did); if (!m || m.status === 'VOID') return; if (m.status === 'DITERIMA') { blocked = true; return; } Db.update('DOC', m, {status: 'VOID', note: (m.note ? m.note + ' | ' : '') + 'VOID di gudang asal: ' + why}); Docs.track(did, 'VOID', 'Dibatalkan gudang asal: ' + why); });
      assert_(!blocked, 'IT ini sudah diterima di gudang ' + dest + '. Minta gudang tujuan membuat pengembalian dulu.');
      d = Db.get('DOC', did);
    }
    if (!noLedger) Db.where('DOC_LINE', function(l){ return l.doc_id === d.doc_id; }).forEach(function(l){ Stock.post(d, l.item, -dir, l.qty, 'VOID: ' + str_(a.reason)); });
    Db.update('DOC', d, {status: 'VOID', note: (d.note ? d.note + ' | ' : '') + 'VOID: ' + str_(a.reason)}); Docs.track(d.doc_id, 'VOID', str_(a.reason));
    return true;
  }
};

/* ===================== TRACKING (tambahan, tidak mengubah status) ===================== */
var Track = {
  STEPS: ['PICK_MULAI', 'PICK_SELESAI', 'CHECK', 'PACK'],
  /** batas foto: FOTO_PACK_MAX (0-5, bawaan 5; 0 = tanpa foto packing), FOTO_ITEM_MAX (0-2 foto per item, bawaan 1; 0 = tanpa foto) */
  fotoMax_: function(){ var g = function(k, d){ var n = parseInt(Cfg.get(k), 10); return isNaN(n) ? d : n; }; return {pack: Math.max(0, Math.min(5, g('FOTO_PACK_MAX', 5))), check: Math.max(0, Math.min(2, g('FOTO_ITEM_MAX', 1)))}; },
  add: function(a){
    need_('pick'); var d = Db.get('DOC', a.doc_id); assert_(d && d.type === 'DO' && d.status !== 'VOID', 'DO tidak ditemukan / void');
    assert_(Track.STEPS.indexOf(a.step) >= 0, 'Langkah tidak valid');
    var prev = Db.where('TRACK', function(t){ return t.doc_id === d.doc_id && t.step === a.step; });
    assert_(!prev.length || a.step === 'CHECK', 'Langkah ' + a.step + ' sudah dicatat oleh ' + nameOf_(prev[0] && prev[0].by));
    var note = a.step === 'CHECK' && num_(a.diff) !== 0 ? 'selisih:' + num_(a.diff) + (a.note ? ' ' + a.note : '') : str_(a.note);
    var photo = '', saved = 0;
    var packs = [], fm = Track.fotoMax_();
    if (a.step === 'PACK') {
      if (fm.pack > 0) {
        (a.packs || []).forEach(function(x){ if (x && (x.photo || x.url)) packs.push(x); });
        if (!packs.length && (a.photo || a.photo_url)) packs.push({photo: a.photo, url: a.photo_url});
        assert_(packs.length >= 1, 'Packing wajib foto hasil packing'); assert_(packs.length <= fm.pack, 'Foto packing maksimal ' + fm.pack);
      }
      var koli = Math.floor(num_(a.koli)); assert_(koli >= 1, 'Jumlah koli wajib diisi (minimal 1)');
    }
    if (a.step === 'CHECK') {
      // satu foto per item di DO. Wajib bila CHECK_FOTO_WAJIB = 1.
      var lines = Db.where('DOC_LINE', function(l){ return l.doc_id === d.doc_id; }), got = {};
      if (fm.check > 0) (a.photos || []).forEach(function(x){ if (x && x.item && (x.photo || x.url)) { var k = str_(x.item); (got[k] = got[k] || []).push(x); } });
      assert_(fm.check === 0 || (a.photos || []).length <= lines.length * fm.check, 'Foto barang maksimal ' + fm.check + ' per item (' + lines.length * fm.check + ' untuk DO ini)');
      Object.keys(got).forEach(function(k){ assert_(got[k].length <= fm.check, 'Item ' + k + ': foto maksimal ' + fm.check + ' per item'); });
      var act = {}; (a.actual || []).forEach(function(x){ if (x && x.item !== undefined && x.qty !== '' && x.qty !== null) act[str_(x.item)] = num_(x.qty); });
      var dsum = 0; lines.forEach(function(l){ if (act[l.item] !== undefined) { assert_(act[l.item] >= 0 && act[l.item] <= num_(l.qty), 'Qty aktual ' + l.item + ' tidak boleh melebihi qty DO (' + num_(l.qty) + ')'); dsum += act[l.item] - num_(l.qty); } });
      if (Object.keys(act).length) note = 'selisih:' + dsum + (a.note ? ' ' + a.note : '');
      var miss = lines.filter(function(l){ return !(got[l.item] || []).length; }).map(function(l){ return l.item; });
      if (fm.check > 0 && Cfg.num('CHECK_FOTO_WAJIB') > 0) assert_(!miss.length, 'Foto belum lengkap. Item tanpa foto: ' + miss.slice(0, 6).join(', ') + (miss.length > 6 ? ' dan ' + (miss.length - 6) + ' lainnya' : ''));
      if (prev.length) { Db.where('TRACK', function(t){ return t.doc_id === d.doc_id && t.step === 'CHECK_ITEM'; }).forEach(function(t){ Db.remove('TRACK', t); }); }   // cek ulang: foto lama diganti
      lines.forEach(function(l){
        (got[l.item] || []).forEach(function(x, i){
          var u; try { u = Photo.resolve_(x, 'CHK-' + d.doc_no + '-' + l.item + (i ? '-' + (i + 1) : ''), 'WMS_CHECK'); } catch (e) { assert_(false, 'Foto ' + l.item + ' gagal disimpan ke Drive: ' + String(e && e.message || e).slice(0, 140) + '. Pastikan izin Drive sudah disetujui.'); }
          Db.insert('TRACK', {doc_id: d.doc_id, step: 'CHECK_ITEM', by: who_(), at: nowStr_(), note: l.item + '|' + l.qty + (act[l.item] !== undefined ? '|' + act[l.item] : ''), photo_url: u}); saved++;
        });
      });
    }
    if (a.step === 'PACK') {
      packs.forEach(function(x, i){ var u; try { u = Photo.resolve_(x, 'PACK-' + d.doc_no + '-' + (i + 1), 'WMS_PACK'); } catch (e) { assert_(false, 'Foto packing gagal disimpan ke Drive: ' + String(e && e.message || e).slice(0, 140)); } if (i === 0) photo = u; else Db.insert('TRACK', {doc_id: d.doc_id, step: 'PACK_FOTO', by: who_(), at: nowStr_(), note: String(i + 1), photo_url: u}); });
      Db.update('DOC', d, {koli: koli}); note = 'koli:' + koli + (a.note ? ' ' + str_(a.note) : '');
    } else if (a.photo || a.photo_url) { try { photo = Photo.resolve_({photo: a.photo, url: a.photo_url}, a.step + '-' + d.doc_no + '-' + todayStr_(), a.step === 'PACK' ? 'WMS_PACK' : 'WMS_CHECK'); } catch (e) { assert_(false, 'Foto gagal disimpan ke Drive: ' + String(e && e.message || e).slice(0, 140) + '. Pastikan izin Drive sudah disetujui.'); } }
    Docs.track(d.doc_id, a.step, note, photo); return {ok: true, photo: photo, foto_item: saved};
  },
  /** satu layar: checking + packing sekaligus. Validasi dulu supaya tidak setengah tersimpan. */
  finish: function(a){
    need_('pick'); var d = Db.get('DOC', a.doc_id); assert_(d && d.type === 'DO' && d.status !== 'VOID', 'DO tidak ditemukan / void');
    assert_(!Db.where('TRACK', function(t){ return t.doc_id === d.doc_id && t.step === 'PACK'; }).length, 'DO ini sudah dipacking');
    var fm = Track.fotoMax_(); if (fm.pack > 0) { assert_((a.packs || []).length >= 1, 'Packing wajib foto hasil packing'); assert_((a.packs || []).length <= fm.pack, 'Foto packing maksimal ' + fm.pack); } assert_(Math.floor(num_(a.koli)) >= 1, 'Jumlah koli wajib diisi (minimal 1)');
    var r1 = Track.add({doc_id: a.doc_id, step: 'CHECK', photos: a.photos, actual: a.actual, note: a.note});
    var r2 = Track.add({doc_id: a.doc_id, step: 'PACK', packs: a.packs, koli: a.koli, note: a.note});
    return {ok: true, foto_item: r1.foto_item, koli: Math.floor(num_(a.koli))};
  },
  steps_: function(id, tracks){
    var s = {}; (tracks || Db.where('TRACK', function(t){ return t.doc_id === id; })).forEach(function(t){ if (!s[t.step]) s[t.step] = t; });
    return s;
  },
  list: function(a){
    a = a || {}; var q = str_(a.q).toLowerCase(), by = groupBy_(Db.all('TRACK'), function(t){ return t.doc_id; }), out = [];
    Db.where('DOC', function(d){ return d.type === 'DO' && d.status !== 'VOID'; }).forEach(function(d){
      if (a.from && d.doc_date < normDate_(a.from)) return; if (q && (d.doc_no + d.party + d.so_no).toLowerCase().indexOf(q) < 0) return;
      var s = Track.steps_(d.doc_id, by[d.doc_id]), dots = [!!s.LEDGER, !!s.PICK_SELESAI, !!s.CHECK, !!s.PACK, d.status === 'DIKIRIM' || d.status === 'DITERIMA' || d.status === 'DO_BALIK'];
      var done = d.status === 'DO_BALIK'; if (a.active && done) return;
      out.push({doc_id: d.doc_id, doc_no: d.doc_no, party: d.party, so_no: d.so_no, total_qty: d.total_qty, status: d.status, carrier: d.carrier, doc_date: d.doc_date, dots: dots});
    });
    var dirT = a.order === 'asc' ? -1 : 1;
    out.sort(function(x, y){ return (y.doc_date + y.doc_no) < (x.doc_date + x.doc_no) ? -dirT : dirT; });
    return {rows: out.slice(0, a.limit || 200), total: out.length};
  },
  detail: function(id){
    var d = Docs.detail(id), s = Track.steps_(id), so = d.so_no ? Db.get('SO', d.so_no) : null;
    var step = function(key, title, who, at, note, done, photo){ return {key: key, title: title, by: who ? nameOf_(who) : '', at: at || '', note: note || '', done: !!done, photo: photo || ''}; };
    var T = function(k){ return s[k]; };
    var efk = StockToday.eff(), snapAt = ''; Db.all('STOCK_TODAY').forEach(function(r){ if (!snapAt || r.data_at > snapAt) snapAt = r.data_at; });
    d.stok_dari = efk.has ? 'Stock Today' : 'ledger'; d.stok_data_at = snapAt; d.stok_basi = !!snapAt && (Date.now() - new Date(String(snapAt).replace(' ', 'T')).getTime()) / 3600000 > 9;
    (d.lines || []).forEach(function(l){ l.stok_kini = round_(efk.stock[l.item] || 0); l.stok_minus = l.stok_kini < 0; });
    var ngk = StockToday.noGr_(efk.stock); (d.lines || []).forEach(function(l){ l.belum_gr = !!ngk[l.item]; });
    d.check_photos = Db.where('TRACK', function(t){ return t.doc_id === id && t.step === 'CHECK_ITEM'; }).map(function(t){ var p = String(t.note).split('|'); return {item: p[0], qty: num_(p[1]), actual: p[2] === undefined ? null : num_(p[2]), url: t.photo_url, at: t.at, by: nameOf_(t.by)}; });
    d.foto_max = Track.fotoMax_();
    d.pack_photos = Db.where('TRACK', function(t){ return t.doc_id === id && (t.step === 'PACK' || t.step === 'PACK_FOTO') && t.photo_url; }).map(function(t){ return t.photo_url; });
    d.timeline = [
      step('VALIDASI', 'SO tervalidasi', so && so.validated_by, so && so.validated_at, so ? 'SO ' + so.so_no : 'Tanpa SO terdaftar', so && so.validated),
      step('LEDGER', 'DO masuk ledger', T('LEDGER') && T('LEDGER').by, T('LEDGER') && T('LEDGER').at, T('LEDGER') && T('LEDGER').note, T('LEDGER')),
      step('PICK_MULAI', 'Mulai pick', T('PICK_MULAI') && T('PICK_MULAI').by, T('PICK_MULAI') && T('PICK_MULAI').at, '', T('PICK_MULAI')),
      step('PICK_SELESAI', 'Selesai pick', T('PICK_SELESAI') && T('PICK_SELESAI').by, T('PICK_SELESAI') && T('PICK_SELESAI').at, '', T('PICK_SELESAI')),
      step('CHECK', 'Checking', T('CHECK') && T('CHECK').by, T('CHECK') && T('CHECK').at, T('CHECK') && T('CHECK').note, T('CHECK'), T('CHECK') && T('CHECK').photo_url),
      step('PACK', 'Packing', T('PACK') && T('PACK').by, T('PACK') && T('PACK').at, '', T('PACK'), T('PACK') && T('PACK').photo_url),
      step('DIKIRIM', 'Manifest & dikirim', T('DIKIRIM') && T('DIKIRIM').by, T('DIKIRIM') && T('DIKIRIM').at, d.manifest_no ? d.manifest_no + ' · ' + d.carrier : d.carrier, T('DIKIRIM')),
      step('DITERIMA', 'Diterima customer', T('DITERIMA') && T('DITERIMA').by, T('DITERIMA') && T('DITERIMA').at, '', T('DITERIMA')),
      step('DO_BALIK', 'DO balik', T('DO_BALIK') && T('DO_BALIK').by, T('DO_BALIK') && T('DO_BALIK').at, '', T('DO_BALIK'))
    ];
    return d;
  },
  /** pekerjaan yang menunggu Operator: DO belum selesai dipacking */
  tasks: function(a){
    a = a || {};
    var by = groupBy_(Db.all('TRACK'), function(t){ return t.doc_id; }), lines = groupBy_(Db.all('DOC_LINE'), function(l){ return l.doc_id; }), out = [];
    Db.where('DOC', function(d){ return d.type === 'DO' && d.status === 'BARU'; }).forEach(function(d){
      var s = Track.steps_(d.doc_id, by[d.doc_id]); if (s.PACK) return;
      var next = !s.PICK_MULAI ? 'PICK_MULAI' : !s.PICK_SELESAI ? 'PICK_SELESAI' : 'PACK';
      out.push({doc_id: d.doc_id, doc_no: d.doc_no, party: d.party, so_no: d.so_no || d.so_ref || '', total_qty: d.total_qty, doc_date: d.doc_date, next: next, mine: !!(s.PICK_MULAI && s.PICK_MULAI.by === who_()), picker: s.PICK_MULAI ? nameOf_(s.PICK_MULAI.by) : '', items: (lines[d.doc_id] || []).map(function(l){ return {item: l.item, name: So.nameOf(l.item), uom: So.uomOf_(l.item), qty: l.qty}; })});
    });
    var q = str_(a.q).toLowerCase(); if (q.length >= 3) out = out.filter(function(t){ return (t.doc_no + ' ' + t.party + ' ' + t.so_no + ' ' + t.items.map(function(i){ return i.item + ' ' + i.name; }).join(' ')).toLowerCase().indexOf(q) >= 0; });
    // potong dari yang TERBARU (bukan dari urutan tampil), supaya DO baru tidak hilang saat urutan "terlama dulu" atau antrean lama menumpuk
    out.sort(function(x, y){ return (x.doc_date + x.doc_no) < (y.doc_date + y.doc_no) ? 1 : -1; });
    out = out.slice(0, 400);
    if (a.order === 'asc') out.reverse();
    return out;
  }
};

/* ===================== MANIFEST ===================== */
var Manifest = {
  eligible: function(a){
    a = a || {}; var by = groupBy_(Db.all('TRACK'), function(t){ return t.doc_id; }), out = [];
    Db.where('DOC', function(d){ return d.type === 'DO' && d.status === 'BARU' && !d.manifest_no; }).forEach(function(d){
      var s = Track.steps_(d.doc_id, by[d.doc_id]);
      out.push({doc_id: d.doc_id, doc_no: d.doc_no, party: d.party, total_qty: d.total_qty, doc_date: d.doc_date, carrier: d.carrier, packed: !!s.PACK, koli: num_(d.koli)});
    });
    var dirE = a.order === 'asc' ? -1 : 1;
    out.sort(function(x, y){ return (x.doc_date + x.doc_no) < (y.doc_date + y.doc_no) ? dirE : -dirE; });
    return out;
  },
  create: function(a){
    need_('manifest'); var car = str_(a.carrier); assert_(car, 'Pilih ekspedisi / kurir'); var cr = Db.get('CARRIER', car); assert_(cr, 'Ekspedisi belum terdaftar'); assert_((a.doc_ids || []).length, 'Pilih minimal satu DO');
    var date = normDate_(a.mf_date) || todayStr_(), ymd = date.replace(/-/g, ''), pre = 'MF-' + ymd + '-', n = 0;
    Db.all('MANIFEST').forEach(function(m){ if (m.mf_no.indexOf(pre) === 0) n = Math.max(n, parseInt(m.mf_no.slice(pre.length), 10) || 0); });
    var no = pre + ('0' + (n + 1)).slice(-2), docs = a.doc_ids.map(function(id){
      var d = Db.get('DOC', id); assert_(d && d.type === 'DO' && d.status === 'BARU' && !d.manifest_no, (d ? d.doc_no : id) + ' tidak bisa dimanifest (sudah dikirim / void / bukan DO)'); return d; });
    Db.insert('MANIFEST', {mf_no: no, mf_date: date, carrier: car, driver: str_(a.driver), plate: str_(a.plate), status: 'AKTIF', created_by: who_(), created_at: nowStr_()});
    var at = date + ' ' + nowStr_().slice(11);
    docs.forEach(function(d){
      Db.insert('MANIFEST_LINE', {mf_no: no, doc_id: d.doc_id});
      Db.update('DOC', d, {manifest_no: no, carrier: car, ship_mode: cr.kind, status: 'DIKIRIM', sent_at: at});
      Docs.track(d.doc_id, 'MANIFEST', no); Docs.track(d.doc_id, 'DIKIRIM', car);
    });
    if (cr.kind === 'EXTERNAL') Notify.manifest_(docs.map(function(d){ return Db.get('DOC', d.doc_id); }), no, car);
    return Manifest.get(no);
  },
  get: function(no){
    var m = Db.get('MANIFEST', no); assert_(m, 'Manifest tidak ditemukan');
    var o = clean_(m); o.created_name = nameOf_(m.created_by);
    o.lines = Db.where('MANIFEST_LINE', function(l){ return l.mf_no === no; }).map(function(l){ var d = Db.get('DOC', l.doc_id); return {doc_id: d.doc_id, doc_no: d.doc_no, party: d.party, so_no: d.so_no, total_qty: d.total_qty, koli: num_(d.koli), status: d.status, returned_at: d.returned_at}; });
    o.total_qty = sumBy_(o.lines, function(l){ return l.total_qty; }); o.total_koli = sumBy_(o.lines, function(l){ return l.koli; });
    o.company = 'PT Wahana Safety Indonesia · Gudang ' + WH_NAME_(WH);
    return o;
  },
  list: function(a){
    a = a || {}; var lines = groupBy_(Db.all('MANIFEST_LINE'), function(l){ return l.mf_no; }), tgt = Cfg.num('KPI_KURIR_BALIK_HARI'), out = [];
    Db.all('MANIFEST').forEach(function(m){
      var ds = (lines[m.mf_no] || []).map(function(l){ return Db.get('DOC', l.doc_id); }).filter(function(d){ return d && d.status !== 'VOID'; });
      var balik = ds.filter(function(d){ return d.status === 'DO_BALIK'; }).length, open = ds.filter(function(d){ return d.status !== 'DO_BALIK'; });
      var age = open.length ? Math.max.apply(null, open.map(function(d){ return ageDays_(d.sent_at || d.doc_date); })) : 0;
      out.push({mf_no: m.mf_no, mf_date: m.mf_date, carrier: m.carrier, status: m.status, n: ds.length, balik: balik, age: age, late: open.length > 0 && age > tgt, total_qty: sumBy_(ds, function(d){ return d.total_qty; }), koli: sumBy_(ds, function(d){ return num_(d.koli); })});
    });
    var dirM = a.order === 'asc' ? -1 : 1;
    out.sort(function(x, y){ return y.mf_no < x.mf_no ? -dirM : dirM; });
    return out.slice(0, a.limit || 40);
  },
  cancel: function(a){
    need_('manifest'); var m = Db.get('MANIFEST', a.mf_no); assert_(m && m.status === 'AKTIF', 'Manifest tidak aktif');
    var ls = Db.where('MANIFEST_LINE', function(l){ return l.mf_no === m.mf_no; }), bad = ls.filter(function(l){ var d = Db.get('DOC', l.doc_id); return d.status === 'DITERIMA' || d.status === 'DO_BALIK'; });
    assert_(!bad.length, 'Ada DO yang sudah diterima / balik; manifest tidak bisa dibatalkan');
    ls.forEach(function(l){ var d = Db.get('DOC', l.doc_id); if (d.status === 'DIKIRIM') Db.update('DOC', d, {status: 'BARU', manifest_no: '', sent_at: ''}); });
    Db.update('MANIFEST', m, {status: 'BATAL'}); return true;
  }
};