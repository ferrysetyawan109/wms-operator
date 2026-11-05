/**
 * Db.gs - lapisan data di atas Google Sheets.
 * - Satu sheet = satu entitas ERD. Semua sel disimpan sebagai TEKS (format '@') supaya kode '00123' / tanggal tidak diubah Sheets.
 * - Write-behind: perubahan ditampung di memori dan baru ditulis saat Db.flush() (di akhir RPC sukses).
 *   Kalau RPC melempar error -> Db.discard() : TIDAK ADA perubahan yang tertulis (all-or-nothing per transaksi).
 */
var Db = (function(){
  var ss_ = null, wss_ = null, rows_ = {}, idx_ = {}, pend_ = {}, dirty_ = {}, lastRow_ = {}, seq_ = null, seqDirty_ = false, rec_ = null, perf_ = {};
  /** rekaman perubahan untuk jejak audit + undo (hanya aktif bila Db.rec(true)) */
  function snap_(t, r){ var S = colOf(t), o = {}; S.cols.forEach(function(c){ o[c.name] = r[c.name]; }); return o; }

  function ss(){
    if (ss_) return ss_;
    var P = PropertiesService.getScriptProperties(), id = P.getProperty('SS_ID'), until = P.getProperty('SELFTEST_UNTIL');
    if (until && Date.now() > Number(until)) {   // Uji mandiri terbunuh sebelum sempat mengembalikan SS_ID: pulihkan sendiri
      var back = P.getProperty('SELFTEST_BACKUP'); if (back) P.setProperty('SS_ID', back); else P.deleteProperty('SS_ID');
      P.deleteProperty('SELFTEST_UNTIL'); P.deleteProperty('SELFTEST_BACKUP'); id = back || null;
    }
    ss_ = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
    if (!ss_) throw new Error('Spreadsheet tidak ditemukan. Buka script dari Spreadsheet (Extensions > Apps Script) atau set SS_ID.');
    return ss_;
  }
  /** spreadsheet tempat tabel t berada: tabel bersama (USER, CONFIG, dst) di hub, tabel gudang di spreadsheet gudang aktif */
  function ssFor(t){ return (wss_ && HUB_TABLES.indexOf(t) < 0) ? wss_ : ss(); }
  function sheet(t){
    var s = ssFor(t).getSheetByName(t);
    if (!s) throw new Error('Sheet ' + t + ' belum ada. Jalankan menu WMS > Setup.');
    return s;
  }
  function colOf(t){ return SCHEMA[t]; }

  function fromCell(c, v){
    switch (c.type) {
      case 'num': case 'int': return num_(v);
      case 'bool': return bool_(v);
      case 'date':
        if (v instanceof Date) return fmtDate_(v);
        return String(v === null || v === undefined ? '' : v).slice(0, 10);
      case 'datetime':
        if (v instanceof Date) return fmtDateTime_(v);
        return String(v === null || v === undefined ? '' : v);
      default: return (v === null || v === undefined) ? '' : String(v);
    }
  }
  function toCell(c, v){
    if (v === null || v === undefined) return '';
    if (c.type === 'bool') return bool_(v) ? 'Y' : 'N';
    if (c.type === 'num' || c.type === 'int') { if (v === '') return ''; return String(round_(num_(v), 4)); }
    if (c.type === 'json' && typeof v !== 'string') return JSON.stringify(v);
    return String(v);
  }
  function toArr(t, o){ return colOf(t).cols.map(function(c){ return toCell(c, o[c.name]); }); }

  function load(t){
    if (rows_[t]) return rows_[t];
    var S = colOf(t); assert_(S, 'Tabel tidak dikenal: ' + t); var t0_ = Date.now();
    var sh = sheet(t), n = S.cols.length, last = sh.getLastRow(), out = [], idx = {};
    lastRow_[t] = Math.max(last, 1);
    if (last > 1) {
      var PC_ = typeof Perf2 !== 'undefined' ? Perf2 : null, vals = PC_ ? PC_.tget_(t, n, last) : null;   // Perf.gs: cache tabel untuk permintaan baca
      if (!vals) { vals = sh.getRange(2, 1, last - 1, n).getValues(); if (PC_) PC_.tput_(t, n, last, vals); }
      for (var i = 0; i < vals.length; i++) {
        var o = {_row: i + 2};
        for (var j = 0; j < n; j++) o[S.cols[j].name] = fromCell(S.cols[j], vals[i][j]);
        if (o[S.pk] === '' ) continue;
        out.push(o); idx[o[S.pk]] = o;
      }
    }
    var p = pend_[t] || [];
    p.forEach(function(o){ out.push(o); idx[o[S.pk]] = o; });
    rows_[t] = out; idx_[t] = idx; perf_[t] = {ms: Date.now() - t0_, n: out.length};
    return out;
  }

  function nextId(t){
    if (t.indexOf('ARCH_') === 0) t = t.slice(5);   // arsip memakai urutan nomor yang sama dengan tabel aktif (id tidak pernah bentrok saat dipulihkan)
    var f = ID_FORMAT[t]; assert_(f, 'ID_FORMAT tidak ada untuk ' + t);
    loadSeq();
    var key, width, prefix = f[0];
    if (f[1] === 'D') { key = t + '|' + ymd_(); width = f[2]; } else { key = t; width = f[1]; }
    var n = (seq_[key] || 0) + 1, id, s, tb = idx_[t];
    for (var guard = 0; guard < 100000; guard++, n++) {   // self-heal: lewati nomor yang sudah dipakai (counter SEQ ketinggalan dari isi sheet)
      s = String(n); while (s.length < width) s = '0' + s;
      id = f[1] === 'D' ? prefix + ymd_() + '-' + s : prefix + '-' + s;
      if (!tb || !tb[id]) break;
    }
    seq_[key] = n; seqDirty_ = true;
    return id;
  }
  /** samakan counter SEQ dengan nomor tertinggi yang benar-benar ada di tiap sheet (aman dijalankan kapan saja, di dalam lock) */
  function repairSeq(){
    loadSeq(); var fixed = {};
    Object.keys(ID_FORMAT).forEach(function(t){
      var S; try { S = colOf(t); } catch (e) { return; }
      var tabs = [t, 'ARCH_' + t];
      tabs.forEach(function(tn){
        var sh; try { sh = ssFor(t).getSheetByName(tn); } catch (e) { sh = null; } if (!sh || sh.getLastRow() < 2) return;
        var pkIdx = 0; S.cols.forEach(function(c, i){ if (c.name === S.pk) pkIdx = i; });
        var f = ID_FORMAT[t], daily = f[1] === 'D', prefix = f[0];
        sh.getRange(2, pkIdx + 1, sh.getLastRow() - 1, 1).getValues().forEach(function(r){
          var id = String(r[0] || ''); if (id.indexOf(prefix + '-') !== 0 && !(daily && id.indexOf(prefix) === 0)) return;
          var m = daily ? /^[A-Z]+(\d+)-(\d+)$/.exec(id) : /^[A-Z]+-(\d+)$/.exec(id); if (!m) return;
          var key = daily ? t + '|' + m[1] : t, n = parseInt(daily ? m[2] : m[1], 10);
          if (n > (seq_[key] || 0)) { fixed[key] = {dari: seq_[key] || 0, jadi: n}; seq_[key] = n; seqDirty_ = true; }
        });
      });
    });
    return fixed;
  }
  function loadSeq(){
    if (seq_) return;
    seq_ = {};
    var sh = sheet('SEQ'), last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, 2).getValues().forEach(function(r){ if (r[0]) seq_[String(r[0])] = num_(r[1]); });
  }

  function validate(t, o){
    var S = colOf(t);
    S.cols.forEach(function(c){
      var v = o[c.name];
      if (c.req && c.name !== S.pk && (v === '' || v === null || v === undefined)) throw new Error(t + '.' + c.name + ' wajib diisi');
      if (c.type === 'enum' && v !== '' && v !== null && v !== undefined && c.values.indexOf(String(v)) < 0)
        throw new Error(t + '.' + c.name + ' harus salah satu dari: ' + c.values.join(', ') + ' (diterima: ' + v + ')');
    });
  }

  return {
    ss: ss, sheet: sheet, ssFor: ssFor,
    /** pindah ke spreadsheet gudang (null = gudang utama di hub). Cache baris dibuang. */
    setWss: function(book){ wss_ = book || null; this.discard(); },
    wss: function(){ return wss_ || ss(); },
    rows: function(t){ return load(t); },
    get: function(t, id){ load(t); return idx_[t][id] || null; },
    where: function(t, pred){ return load(t).filter(function(r){ return !r._deleted && pred(r); }); },
    one: function(t, pred){ var a = load(t); for (var i = 0; i < a.length; i++) if (!a[i]._deleted && pred(a[i])) return a[i]; return null; },
    all: function(t){ return load(t).filter(function(r){ return !r._deleted; }); },
    nextId: nextId, repairSeq: repairSeq,
    insert: function(t, obj, opts){
      var S = colOf(t), o = {};
      S.cols.forEach(function(c){
        var v = obj[c.name];
        if (v === undefined || v === null) v = (c.type === 'bool') ? false : (c.type === 'num' || c.type === 'int') ? 0 : '';
        o[c.name] = (c.type === 'num' || c.type === 'int') ? num_(v) : (c.type === 'bool') ? bool_(v) : (v instanceof Date ? (c.type === 'date' ? fmtDate_(v) : fmtDateTime_(v)) : (typeof v === 'object' ? JSON.stringify(v) : String(v)));
      });
      if (!o[S.pk]) o[S.pk] = nextId(t);
      if (!(opts && opts.noValidate)) validate(t, o);
      var loaded = !!rows_[t];
      if (!loaded) { var sh = sheet(t); if (lastRow_[t] == null) lastRow_[t] = Math.max(sh.getLastRow(), 1); }
      if (loaded && idx_[t][o[S.pk]]) throw new Error(t + ' id duplikat: ' + o[S.pk]);
      var p = (pend_[t] = pend_[t] || []);
      o._row = lastRow_[t] + p.length + 1;
      p.push(o);
      if (loaded) { rows_[t].push(o); idx_[t][o[S.pk]] = o; }
      if (rec_) rec_.push({t: t, op: 'I', pk: o[S.pk], b: null, a: snap_(t, o)});
      return o;
    },
    update: function(t, idOrRow, patch){
      var S = colOf(t); load(t);
      var r = (typeof idOrRow === 'object') ? idOrRow : idx_[t][idOrRow];
      assert_(r, t + ' tidak ditemukan: ' + idOrRow);
      var recB = rec_ ? snap_(t, r) : null;
      for (var k in patch) {
        if (k === S.pk || k.charAt(0) === '_') continue;
        var c = S.colMap[k]; if (!c) continue;
        var v = patch[k];
        r[k] = (c.type === 'num' || c.type === 'int') ? num_(v) : (c.type === 'bool') ? bool_(v) : (v === null || v === undefined ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v)));
      }
      validate(t, r);
      (dirty_[t] = dirty_[t] || {})[r._row] = r;
      if (rec_) rec_.push({t: t, op: 'U', pk: r[S.pk], b: recB, a: snap_(t, r)});
      return r;
    },
    remove: function(t, idOrRow){
      var S = colOf(t); load(t);
      var r = (typeof idOrRow === 'object') ? idOrRow : idx_[t][idOrRow];
      if (!r) return;
      if (rec_) rec_.push({t: t, op: 'D', pk: r[S.pk], b: snap_(t, r), a: null});
      r._deleted = true; delete idx_[t][r[S.pk]];
      (dirty_[t] = dirty_[t] || {})._delete = true;
    },
    /** baca N baris terakhir tanpa memuat seluruh tabel (untuk log besar) */
    tail: function(t, n){
      var S = colOf(t), sh = sheet(t), cols = S.cols.length, last = sh.getLastRow(), out = [];
      if (last > 1) {
        var start = Math.max(2, last - n + 1);
        sh.getRange(start, 1, last - start + 1, cols).getValues().forEach(function(v, i){
          var o = {_row: start + i}; S.cols.forEach(function(c, j){ o[c.name] = fromCell(c, v[j]); }); out.push(o);
        });
      }
      (pend_[t] || []).forEach(function(o){ out.push(o); });
      return out.slice(-n);
    },
    count: function(t){ var sh = sheet(t); return Math.max(sh.getLastRow() - 1, 0) + (pend_[t] || []).length; },
    flush: function(){
      Object.keys(pend_).forEach(function(t){
        var p = pend_[t]; if (!p || !p.length) return;
        if (dirty_[t] && dirty_[t]._delete) return; // akan ditulis ulang penuh
        var sh = sheet(t), n = colOf(t).cols.length;
        sh.getRange(p[0]._row, 1, p.length, n).setValues(p.map(function(o){ return toArr(t, o); }));
        // baris pending yg juga dirty (di-update setelah insert) sudah mengandung nilai final
        if (dirty_[t]) p.forEach(function(o){ delete dirty_[t][o._row]; });
        lastRow_[t] = lastRow_[t] + p.length;
      });
      Object.keys(dirty_).forEach(function(t){
        var d = dirty_[t], sh = sheet(t), S = colOf(t), n = S.cols.length;
        if (d._delete) {
          var keep = (rows_[t] || []).filter(function(r){ return !r._deleted; });
          var oldLast = sh.getLastRow();
          if (oldLast > 1) sh.getRange(2, 1, oldLast - 1, n).clearContent();
          if (keep.length) sh.getRange(2, 1, keep.length, n).setValues(keep.map(function(o){ return toArr(t, o); }));
          keep.forEach(function(o, i){ o._row = i + 2; });
          return;
        }
        var keys = Object.keys(d);
        if (!keys.length) return;
        if (keys.length > 8 && rows_[t]) {
          var all = rows_[t], first = 2;
          sh.getRange(first, 1, all.length, n).setValues(all.map(function(o){ return toArr(t, o); }));
        } else {
          keys.forEach(function(k){ var o = d[k]; sh.getRange(o._row, 1, 1, n).setValues([toArr(t, o)]); });
        }
      });
      if (seqDirty_) {
        var sh2 = sheet('SEQ'), keys2 = Object.keys(seq_), data = keys2.map(function(k){ return [k, String(seq_[k])]; });
        var l = sh2.getLastRow(); if (l > 1) sh2.getRange(2, 1, l - 1, 2).clearContent();
        if (data.length) sh2.getRange(2, 1, data.length, 2).setValues(data);
      }
      this.discard();
    },
    recGet: function(){ return rec_; }, recSet: function(x){ rec_ = x; },
    rec: function(on){ if (on) { rec_ = []; return null; } var x = rec_ || []; rec_ = null; return x; },
    perfTake: function(){ var o = perf_; perf_ = {}; return o; },
    discard: function(){ rec_ = null; rows_ = {}; idx_ = {}; pend_ = {}; dirty_ = {}; lastRow_ = {}; seq_ = null; seqDirty_ = false; },
    reset: function(){ this.discard(); ss_ = null; wss_ = null; },
    cfgAll: function(){
      var m = {}; DEFAULT_CONFIG.forEach(function(r){ m[r[0]] = r[1]; });
      var sh = sheet('CONFIG'), last = sh.getLastRow();
      if (last > 1) sh.getRange(2, 1, last - 1, 2).getValues().forEach(function(r){ if (r[0] !== '') m[String(r[0])] = String(r[1]); });
      return m;
    }
  };
})();

var Cfg = (function(){
  var m_ = null, r_ = null;
  return {
    all: function(){ if (!m_) m_ = Db.cfgAll(); return m_; },
    get: function(k){ var v = this.all()[k]; if (v === undefined || v === '') { var D = DEFAULT_CONFIG.concat(EXTRA_CONFIG); for (var i = 0; i < D.length; i++) if (D[i][0] === k) return D[i][1]; return ''; } return v; },
    num: function(k){ return num_(this.get(k)); },
    on: function(k){ return bool_(this.get(k)); },
    set: function(k, v){
      var sh = Db.sheet('CONFIG');
      if (!r_) { r_ = {}; var last = sh.getLastRow(); if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach(function(x, i){ var kk = String(x[0]); if (kk !== '' && !r_[kk]) r_[kk] = i + 2; }); }   // posisi baris dibaca sekali per permintaan
      if (r_[k]) sh.getRange(r_[k], 2).setValue(String(v));
      else { sh.appendRow([k, String(v), '']); r_[k] = sh.getLastRow(); }
      m_ = null;
    },
    reset: function(){ m_ = null; r_ = null; }
  };
})();

