/** PoSheet.gs - sumber data Monitoring PO dari Google Sheet (bentuk sama dengan file Excel PR List),
 *  menggantikan upload Excel. Link diisi SEKALI, lalu data ditarik otomatis tiap 1 jam.
 *
 *  - Link disimpan di config PO_SRC (boleh link penuh atau ID spreadsheet). Tab yang dibaca: semua tab yang
 *    punya judul kolom "Purchase Request No." dan "Item Code" (atau hanya tab di config PO_SRC_TAB, pisah koma).
 *  - Aturan impor sama persis dengan upload Excel: baris sama dilewati, yang berubah diperbarui, yang baru
 *    ditambah, update purchasing dan qty diterima tidak pernah tertimpa, mulai tanggal di config PO_DARI.
 *  - Tiap jam isi sheet dibandingkan dengan tarikan sebelumnya. Kalau tidak berubah, impor dilewati
 *    (riwayat impor tidak penuh baris kosong), tapi waktu cek tetap dicatat sehingga indikator
 *    "data impor basi" tetap benar.
 *  - Kalau sheet sumber memakai IMPORTRANGE, nilainya diperbarui Google sendiri; script membaca hasilnya.
 *
 *  - Sumber boleh Google Sheet ATAU file Excel (.xlsx) di Google Drive (link docs.google.com/spreadsheets/d/... dari
 *    file xlsx juga bisa). File xlsx dibaca langsung (dibuka zip-nya), dan dilewati kalau tanggal ubah file di Drive
 *    tidak berubah sejak tarikan sebelumnya (hemat waktu, tidak membaca 4 MB tiap jam).
 *  - Tanggal: sheet yang diketik d/m/yyyy di sheet berformat US membuat tanggal <= 12 terbaca terbalik
 *    (3 Agu jadi 8 Mar). Per kolom: kalau ada teks d/m (hari > 12) dan semua tanggal asli harinya <= 12,
 *    tanggal asli itu dibalik hari/bulannya. Contoh nyata: tab Balikpapan PR List.
 *  - Gudang PO (config PO_GUDANG, layar Import > Gudang PO): daftar gudang di Monitoring PO, masing-masing
 *    dengan kode SAP (PO Warehouse Code) yang masuk ke gudang itu dan tab sumber untuk PR yang belum punya kode.
 *    Kosong = otomatis dari daftar gudang WMS (kode SAP = kode gudang, tab = nama gudang).
 *
 *  Berdiri sendiri. Letakkan DI BAWAH PoMon.gs dan PoNotif.gs. Upload Excel tetap ada sebagai cadangan.
 */
var PoSheet = {
  id_: function(v){ v = str_(v); var m = /\/d\/([A-Za-z0-9_-]{20,})/.exec(v); return m ? m[1] : (/^[A-Za-z0-9_-]{20,}$/.test(v) ? v : ''); },
  src_: function(){ return PoSheet.id_(Cfg.get('PO_SRC')); },
  tabs_: function(){ return str_(Cfg.get('PO_SRC_TAB')).split(/[,;]+/).map(function(x){ return x.trim(); }).filter(String); },

  /** baca semua tab sumber -> {title, sheets:[{name, rows}], mod} (format sama dengan hasil baca file Excel) */
  baca_: function(id){
    var f = null; try { f = DriveApp.getFileById(id); } catch (e) { f = null; }
    var mime = ''; try { mime = f ? String(f.getMimeType()) : ''; } catch (e) {}
    if (f && mime && mime !== 'application/vnd.google-apps.spreadsheet') {
      assert_(/sheet|excel|officedocument|octet|zip/i.test(mime) || /\.xlsx$/i.test(f.getName()), 'File sumber bukan Google Sheet / Excel (.xlsx): ' + mime);
      var x = PoSheet.xlsx_(f.getBlob()), want0 = PoSheet.tabs_();
      var sh0 = x.filter(function(t){ return (!want0.length || want0.indexOf(t.name) >= 0) && PoSheet.bentuk_(t.rows); });
      sh0.forEach(function(t){ t.rows = PoSheet.tgl_(t.rows); });
      return {title: f.getName(), sheets: sh0, mod: PoSheet.mod_(f), xlsx: true};
    }
    var book = SpreadsheetApp.openById(id), want = PoSheet.tabs_(), out = [];
    book.getSheets().forEach(function(sh){
      var n = sh.getName(); if (want.length && want.indexOf(n) < 0) return;
      var lr = sh.getLastRow(), lc = sh.getLastColumn(); if (lr < 2 || lc < 2) return;
      var v = sh.getRange(1, 1, lr, lc).getValues().map(function(r){
        return r.map(function(x){
          if (Object.prototype.toString.call(x) === '[object Date]') { if (isNaN(x.getTime())) return ''; var p = fmtDate_(x).split('-'); return {__d: [Number(p[0]), Number(p[1]), Number(p[2])]}; }
          return x === null || x === undefined ? '' : x;
        });
      });
      if (PoSheet.bentuk_(v)) out.push({name: n, rows: PoSheet.tgl_(v)});
    });
    return {title: book.getName(), sheets: out, mod: '', xlsx: false};
  },
  mod_: function(f){ try { return String(f.getLastUpdated().getTime()) + ':' + String(f.getSize()); } catch (e) { return ''; } },
  /** hanya tab yang benar-benar berbentuk PR List */
  bentuk_: function(v){ return v.slice(0, 20).some(function(r){ var hn = (r || []).map(PoMon.nh_); return hn.indexOf('purchaserequestno') >= 0 && hn.indexOf('itemcode') >= 0; }); },

  /** tanggal asli ({__d:[y,m,d]}) -> 'yyyy-mm-dd'. Per kolom: dibalik hari/bulan bila kolom itu jelas diketik d/m tapi terbaca m/d */
  tgl_: function(rows){
    var nc = 0; rows.forEach(function(r){ if (r.length > nc) nc = r.length; });
    var balik = {};
    for (var j = 0; j < nc; j++) {
      var dm = 0, md = 0, asli = 0, besar = 0;
      for (var i = 0; i < rows.length; i++) {
        var x = rows[i][j];
        if (x && x.__d) { asli++; if (x.__d[2] > 12) besar++; continue; }
        var m = typeof x === 'string' && /^\s*(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/.exec(x);
        if (m) { if (Number(m[1]) > 12) dm++; else if (Number(m[2]) > 12) md++; }
      }
      if (asli && dm && !md && !besar) balik[j] = 1;
    }
    var z = function(n){ return ('0' + n).slice(-2); };
    return rows.map(function(r){
      return r.map(function(x, j){
        if (!x || !x.__d) return x;
        var y = x.__d[0], m = x.__d[1], d = x.__d[2];
        if (balik[j]) { var t = m; m = d; d = t; }
        return y + '-' + z(m) + '-' + z(d);
      });
    });
  },

  /** baca .xlsx (blob) tanpa layanan tambahan: unzip + baca XML. -> [{name, rows}] dengan tanggal sebagai {__d:[y,m,d]} */
  xlsx_: function(blob){
    var parts; try { parts = Utilities.unzip(blob.setContentType('application/zip')); } catch (e) { throw new Error('File Excel tidak bisa dibuka (bukan .xlsx?): ' + e.message); }
    var F = {}; parts.forEach(function(b){ F[String(b.getName()).replace(/^\/+/, '')] = b; });
    var txt = function(n){ n = String(n).replace(/^\/+/, ''); return F[n] ? F[n].getDataAsString('UTF-8') : ''; };
    var dec = function(t){ return String(t).replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, function(a, k){ return k === 'amp' ? '&' : k === 'lt' ? '<' : k === 'gt' ? '>' : k === 'quot' ? '"' : k === 'apos' ? "'" : String.fromCharCode(k.charAt(1) === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)); }); };
    var tOf = function(body){ var out = '', r = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, k; body = body.replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''); while ((k = r.exec(body))) out += k[1]; return dec(out); };
    /* shared strings */
    var sst = [], sx = txt('xl/sharedStrings.xml'), re = /<si\b[^>]*>([\s\S]*?)<\/si>|<si\s*\/>/g, m;
    while ((m = re.exec(sx))) sst.push(m[1] ? tOf(m[1]) : '');
    /* format tanggal */
    var stx = txt('xl/styles.xml'), cust = {}, rn = /<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g;
    while ((m = rn.exec(stx))) cust[m[1]] = dec(m[2]);
    var isDateFmt = function(id){
      id = Number(id); if ((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58)) return true;
      var c = cust[id]; if (!c) return false; c = c.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''); return /[dy]/i.test(c) && !/^[#0.,%E+\- ]*$/.test(c);
    };
    var xfDate = [], cx = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stx);
    if (cx) { var rx = /<xf\b([^>]*?)(?:\/>|>)/g; while ((m = rx.exec(cx[1]))) { var nf = /numFmtId="(\d+)"/.exec(m[1]); xfDate.push(nf ? isDateFmt(nf[1]) : false); } }
    /* daftar sheet */
    var wb = txt('xl/workbook.xml'), rels = txt('xl/_rels/workbook.xml.rels'), tgt = {};
    var rr = /<Relationship\b([^>]*)\/?>/g; while ((m = rr.exec(rels))) { var ida = /\bId="([^"]+)"/.exec(m[1]), ta = /\bTarget="([^"]+)"/.exec(m[1]); if (ida && ta) tgt[ida[1]] = ta[1]; }
    var col = function(a){ var n = 0; for (var i = 0; i < a.length; i++) n = n * 26 + (a.charCodeAt(i) - 64); return n - 1; };
    var out = [], rs = /<sheet\b([^>]*?)\/?>/g;
    while ((m = rs.exec(wb))) {
      var nm = /\bname="([^"]*)"/.exec(m[1]), rid = /\br:id="([^"]+)"/.exec(m[1]) || /\bid="([^"]+)"/.exec(m[1]);
      if (!nm || !rid || !tgt[rid[1]]) continue;
      var path = tgt[rid[1]].charAt(0) === '/' ? tgt[rid[1]].slice(1) : 'xl/' + tgt[rid[1]].replace(/^\.\//, '');
      var xml = txt(path); if (!xml) continue;
      var rows = [], rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, rm, seqR = 0;
      while ((rm = rowRe.exec(xml))) {
        var ra = /\br="(\d+)"/.exec(rm[1]), ri = ra ? Number(ra[1]) - 1 : seqR; seqR = ri + 1;
        if (!rm[2]) continue;
        var row = [], cre = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, cm, seqC = 0;
        while ((cm = cre.exec(rm[2]))) {
          var at = cm[1], ref = /\br="([A-Z]+)\d+"/.exec(at), ci = ref ? col(ref[1]) : seqC; seqC = ci + 1;
          var body = cm[2] || '', ty = (/\bt="(\w+)"/.exec(at) || [])[1] || 'n', st = Number((/\bs="(\d+)"/.exec(at) || [])[1] || 0);
          var vv = /<v>([\s\S]*?)<\/v>/.exec(body), v = '';
          if (ty === 's') v = vv ? (sst[Number(vv[1])] || '') : '';
          else if (ty === 'inlineStr') v = tOf(body);
          else if (ty === 'str') v = vv ? dec(vv[1]) : '';
          else if (ty === 'b') v = vv ? vv[1] === '1' : '';
          else if (ty === 'e') v = '';
          else if (vv && vv[1] !== '') {
            var num = Number(vv[1]);
            if (xfDate[st] && isFinite(num) && num > 0 && num < 2958466) { var dt = new Date(Math.round((num - 25569) * 864e5)); v = {__d: [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()]}; }
            else v = isFinite(num) ? num : vv[1];
          }
          if (v !== '') { while (row.length < ci) row.push(''); row[ci] = v; }
        }
        if (row.length) { while (rows.length < ri) rows.push([]); rows[ri] = row; }
      }
      out.push({name: dec(nm[1]), rows: rows});
    }
    return out;
  },
  modOf_: function(id){
    try { var f = DriveApp.getFileById(id); if (String(f.getMimeType()) === 'application/vnd.google-apps.spreadsheet') return ''; return PoSheet.mod_(f); } catch (e) { return ''; }
  },

  /* ---------- Gudang PO ---------- */
  /** [{code, nama, sap:[kode SAP], tab}] dari config PO_GUDANG; kosong = otomatis dari gudang WMS */
  gudang_: function(){
    var g = []; try { g = JSON.parse(str_(Cfg.get('PO_GUDANG')) || '[]'); } catch (e) { g = []; }
    if (!Array.isArray(g) || !g.length) {
      g = []; try { Wh.rows_().forEach(function(w){ if (w.active === false || w.active === 'N') return; var c = str_(w.code).toUpperCase(); g.push({code: c, nama: str_(w.name), sap: [c], tab: str_(w.name), auto: true}); }); } catch (e) {}
    }
    return g.map(function(x){ return {code: str_(x.code).toUpperCase(), nama: str_(x.nama), sap: (Array.isArray(x.sap) ? x.sap : String(x.sap || '').split(/[,; ]+/)).map(function(k){ return str_(k).toUpperCase(); }).filter(String), tab: str_(x.tab), auto: !!x.auto}; });
  },
  gudangInfo_: function(){
    var L = {}; try { L = JSON.parse(str_(Cfg.get('PO_SRC_LAST')) || '{}'); } catch (e) {}
    var g = PoSheet.gudang_(), dikenal = {}; g.forEach(function(x){ x.sap.forEach(function(k){ dikenal[k] = x.code; }); });
    var kode = L.kode || {}, baru = Object.keys(kode).filter(function(k){ return k && !dikenal[k]; }).map(function(k){ return {kode: k, n: kode[k]}; }).sort(function(a, b){ return b.n - a.n; });
    var per = {}; try { Db.all('PO_LINE').forEach(function(l){ if (l.miss === 'Y') return; per[l.wh || '-'] = (per[l.wh || '-'] || 0) + 1; }); } catch (e) {}
    return {list: g, auto: g.length > 0 && g[0].auto, kode: kode, belum: baru, per_wh: per, wms: PoMon.whs_(), can: can_('poimport')};
  },
  /** a: {list:[{code, nama, sap, tab}]} */
  gudangSet: function(a){
    need_('poimport'); a = a || {};
    var list = Array.isArray(a.list) ? a.list : [], seen = {}, sapSeen = {}, out = [];
    list.forEach(function(x){
      var c = str_(x.code).toUpperCase(), n = str_(x.nama), tab = str_(x.tab);
      var sap = (Array.isArray(x.sap) ? x.sap : String(x.sap || '').split(/[,; ]+/)).map(function(k){ return str_(k).toUpperCase(); }).filter(String);
      if (!c && !n && !sap.length) return;
      assert_(/^[A-Z0-9]{2,12}$/.test(c), 'Kode gudang 2-12 huruf/angka tanpa spasi: ' + (c || '(kosong)'));
      assert_(!seen[c], 'Kode gudang ' + c + ' dobel'); seen[c] = 1;
      assert_(n, 'Nama gudang ' + c + ' wajib');
      if (!sap.length) sap = [c];
      sap.forEach(function(k){ assert_(/^[A-Z0-9]{2,12}$/.test(k), 'Kode SAP tidak valid: ' + k); assert_(!sapSeen[k], 'Kode SAP ' + k + ' dipakai di dua gudang (' + sapSeen[k] + ' dan ' + c + ')'); sapSeen[k] = c; });
      out.push({code: c, nama: n.slice(0, 40), sap: sap, tab: tab.slice(0, 60)});
    });
    Cfg.set('PO_GUDANG', out.length ? JSON.stringify(out) : '');
    Cfg.set('PO_SRC_HASH', ''); Cfg.set('PO_SRC_MOD', '');   /* tarikan berikutnya menerapkan pembagian baru */
    return PoSheet.gudangInfo_();
  },

  hash_: function(sheets){
    var b = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(sheets), Utilities.Charset.UTF_8);
    return Utilities.base64Encode(b);
  },
  info_: function(){
    var s = {}; try { s = JSON.parse(str_(Cfg.get('PO_SRC_LAST')) || '{}'); } catch (e) {}
    var id = PoSheet.src_();
    return {id: id, url: id ? 'https://docs.google.com/spreadsheets/d/' + id : '', tab: PoSheet.tabs_().join(', '), cek_at: str_(Cfg.get('PO_SRC_AT')), last: s,
      jadwal: PoSheet.jadwal_(), can: can_('poimport')};
  },
  jadwal_: function(){ try { return ScriptApp.getProjectTriggers().some(function(t){ return t.getHandlerFunction() === 'poSrcSync'; }); } catch (e) { return null; } },

  /** a: {url, tab} - simpan link, langsung dicoba dibaca (belum diimpor) */
  set: function(a){
    need_('poimport'); a = a || {};
    var id = PoSheet.id_(a.url); assert_(id, 'Tempel link Google Sheet PR List (https://docs.google.com/spreadsheets/d/...)');
    Cfg.set('PO_SRC', id); Cfg.set('PO_SRC_TAB', str_(a.tab)); Cfg.set('PO_SRC_HASH', '');
    var r;
    try { r = PoSheet.baca_(id); } catch (e) { throw new Error('Sheet tidak bisa dibuka: ' + e.message + '. Share sheet itu ke akun pemilik script (minimal Viewer).'); }
    assert_(r.sheets.length, 'Sheet terbuka (' + r.title + '), tapi tidak ada tab dengan judul kolom Purchase Request No. dan Item Code' + (PoSheet.tabs_().length ? ' di tab ' + PoSheet.tabs_().join(', ') : ''));
    return {ok: true, title: r.title, tabs: r.sheets.map(function(s){ return s.name + ' (' + (s.rows.length - 1) + ' baris)'; }), info: PoSheet.info_()};
  },

  /** tarik + impor. a.dry: hanya cek. a.paksa: impor walau isi sama dengan tarikan sebelumnya */
  sync: function(a){
    a = a || {};
    var id = PoSheet.src_(); assert_(id, 'Link Google Sheet PR List belum diisi (Monitoring PO > Import > Sumber Google Sheet)');
    var now = nowStr_();
    /* file Excel di Drive yang tidak berubah sejak tarikan sebelumnya: tidak dibaca sama sekali */
    if (!a.dry && !a.paksa) {
      var mod0 = PoSheet.modOf_(id);
      if (mod0 && mod0 === str_(Cfg.get('PO_SRC_MOD'))) {
        Cfg.set('PO_SRC_AT', now);
        var keep0 = {}; try { keep0 = JSON.parse(str_(Cfg.get('PO_SRC_LAST')) || '{}'); } catch (e) {}
        keep0.sama_at = now; Cfg.set('PO_SRC_LAST', JSON.stringify(keep0));
        return {ok: true, sama: true, title: keep0.title || '', baris: keep0.baris || 0, at: now, file_sama: true};
      }
    }
    var r = PoSheet.baca_(id);
    assert_(r.sheets.length, 'Tidak ada tab PR List di sheet ' + r.title);
    var h = PoSheet.hash_(r.sheets), rows = r.sheets.reduce(function(n, s){ return n + s.rows.length - 1; }, 0);
    if (!a.dry && !a.paksa && h === str_(Cfg.get('PO_SRC_HASH'))) {
      Cfg.set('PO_SRC_AT', now); if (r.mod) Cfg.set('PO_SRC_MOD', r.mod);
      var keep = {}; try { keep = JSON.parse(str_(Cfg.get('PO_SRC_LAST')) || '{}'); } catch (e) {}
      keep.sama_at = now; Cfg.set('PO_SRC_LAST', JSON.stringify(keep));
      return {ok: true, sama: true, title: r.title, baris: rows, at: now};
    }
    /* pengaman: sheet sumber kosong / terpotong tidak boleh membuat semua PO ditandai "hilang dari file" */
    var exist = 0; try { var dari = PoMon.dari_(); Db.all('PO_LINE').forEach(function(l){ var ref = normDate_(l.po_date) || normDate_(l.pr_date); if (l.miss !== 'Y' && ref && ref >= dari) exist++; }); } catch (e) {}
    var semua = !exist || rows > exist * 0.5;
    PoSheet.kode_ = null;
    var res = PoMon.import({sheets: r.sheets, file: (r.xlsx ? 'Excel Drive: ' : 'GSheet: ') + r.title, dry: !!a.dry, semua: semua, tanpaHilang: !semua});
    res.kode = PoSheet.kode_ || {};
    if (!semua) res.warn = (res.warn || []).concat(['Sheet sumber hanya ' + rows + ' baris, jauh lebih sedikit dari ' + exist + ' baris di WMS: baris yang tidak ada di sheet TIDAK ditandai hilang']);
    if (!a.dry) {
      Cfg.set('PO_SRC_HASH', h); Cfg.set('PO_SRC_AT', now); Cfg.set('PO_SRC_MOD', r.mod || '');
      Cfg.set('PO_SRC_LAST', JSON.stringify({at: now, title: r.title, baris: rows, baru: res.baru, ubah: res.ubah, sama: res.sama, cek: res.cek, hilang: res.hilang, auto_n: res.auto_n || 0, kode: res.kode}));
    }
    res.title = r.title; res.baris_sheet = rows;
    return res;
  }
};

/** ===== Pendaftaran mandiri ===== */
(function(){
  try {
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG) {
      [['PO_SRC', '', 'Monitoring PO: link / ID Google Sheet PR List (sumber otomatis per jam)'],
       ['PO_SRC_TAB', '', 'Monitoring PO: nama tab yang dibaca, pisah koma (kosong = semua tab berbentuk PR List)'],
       ['PO_GUDANG', '', 'Monitoring PO: pembagian per gudang (diisi dari layar Import > Gudang PO). Kosong = otomatis dari daftar gudang WMS']].forEach(function(c){
        if (!EXTRA_CONFIG.some(function(x){ return x[0] === c[0]; })) EXTRA_CONFIG.push(c);
      });
    }
  } catch (e) {}
  try {
    if (API) {
      if (!API['po.src']) API['po.src'] = {p: 'pomon', fn: function(){ return PoSheet.info_(); }};
      if (!API['po.srcSet']) API['po.srcSet'] = {w: 1, p: 'poimport', fn: function(a){ return PoSheet.set(a); }};
      if (!API['po.srcSync']) API['po.srcSync'] = {w: 1, p: 'poimport', fn: function(a){ return PoSheet.sync(a); }};
      if (!API['po.srcPasang']) API['po.srcPasang'] = {w: 1, p: 'poimport', fn: function(){ return poSrcPasang(); }};
      if (!API['po.gudang']) API['po.gudang'] = {p: 'pomon', fn: function(){ return PoSheet.gudangInfo_(); }};
      if (!API['po.gudangSet']) API['po.gudangSet'] = {w: 1, p: 'poimport', fn: function(a){ return PoSheet.gudangSet(a); }};
    }
  } catch (e) {}
  /* pembagian per gudang saat impor (upload Excel juga ikut): kode SAP -> gudang PO, tab -> gudang untuk PR tanpa kode */
  try {
    if (PoMon.parse_ && !PoMon.parse_.__gd) {
      var p0 = PoMon.parse_;
      PoMon.parse_ = function(sheets){
        var g = PoSheet.gudang_(), map = {}, sw0 = PoMon.SHEET_WH, sw = {};
        Object.keys(sw0 || {}).forEach(function(k){ sw[k] = sw0[k]; });
        g.forEach(function(x){ x.sap.forEach(function(k){ map[k] = x.code; }); if (x.tab) String(x.tab).split(/[,;]+/).forEach(function(t){ if (str_(t)) sw[PoMon.nh_(t)] = x.code; }); });
        /* kode SAP mentah per baris dicatat dulu (sebelum diganti), untuk daftar "kode belum terdaftar" */
        PoMon.SHEET_WH = sw;
        var r; try { r = p0.apply(PoMon, arguments); } finally { PoMon.SHEET_WH = sw0; }
        var kode = {};
        (r.rows || []).forEach(function(o){ var k = str_(o.wh).toUpperCase(); if (k) kode[k] = (kode[k] || 0) + 1; if (k && map[k]) o.wh = map[k]; });
        PoSheet.kode_ = kode;
        return r;
      };
      PoMon.parse_.__gd = 1;
    }
    if (PoMon.whName_ && !PoMon.whName_.__gd) {
      var wn0 = PoMon.whName_;
      PoMon.whName_ = function(code){ var c = str_(code).toUpperCase(), x = PoSheet.gudang_().filter(function(y){ return y.code === c; })[0]; return x && x.nama ? x.nama + ' (' + c + ')' : wn0.apply(PoMon, arguments); };
      PoMon.whName_.__gd = 1;
    }
    /* nama gudang untuk tombol filter di Monitoring PO / Papan */
    var pl = API && API['po.list'];
    if (pl && !pl.fn.__gd) {
      var pf0 = pl.fn;
      pl.fn = function(a){ var r = pf0(a); try { if (r && r.per_wh) { var nm = {}; PoSheet.gudang_().forEach(function(x){ nm[x.code] = x.nama; }); r.wh_nama = nm; } } catch (e) {} return r; };
      Object.keys(pf0).forEach(function(k){ if (k.indexOf('__') === 0) pl.fn[k] = pf0[k]; });
      pl.fn.__gd = 1;
    }
  } catch (e) {}
  /* indikator "data impor basi": cek per jam yang isinya sama juga dihitung sebagai data terbaru */
  try {
    if (PoMon.imporInfo_ && !PoMon.imporInfo_.__src) {
      var i0 = PoMon.imporInfo_;
      PoMon.imporInfo_ = function(){
        var r = i0.apply(PoMon, arguments), at = str_(Cfg.get('PO_SRC_AT'));
        if (at && (!r.at || at > String(r.at))) { r = Object.assign({}, r, {at: at, by: 'sinkron Google Sheet', file: 'GSheet', umur: daysBetween_(at.slice(0, 10), todayStr_())}); }
        return r;
      };
      PoMon.imporInfo_.__src = 1;
    }
  } catch (e) {}
})();

/** trigger per jam */
function poSrcSync(){
  try { resetState_(); } catch (e) {}
  if (!PoSheet.src_()) return {ok: false, why: 'PO_SRC kosong'};
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) return {ok: false, why: 'sibuk'};
  var u0 = CTX.user, e0 = CTX.elev;
  try {
    if (!CTX.user) CTX.user = {email: 'sinkron-otomatis', name: 'Sinkron otomatis', role: 'MANAGER'};
    CTX.elev = 'poimport';
    var r = PoSheet.sync({});
    Db.flush();
    return r;
  } catch (e) {
    try { Db.discard(); } catch (x) {}
    try { Cfg.set('PO_SRC_LAST', JSON.stringify({at: nowStr_(), error: String(e.message || e).slice(0, 200)})); Db.flush(); } catch (x) {}
    return {ok: false, error: String(e.message || e)};
  } finally { CTX.user = u0; CTX.elev = e0; try { lock.releaseLock(); } catch (x) {} }
}
/** jalankan sekali (atau tombol di layar Import): pasang trigger tiap 1 jam */
function poSrcPasang(){
  var ada = ScriptApp.getProjectTriggers().filter(function(t){ return t.getHandlerFunction() === 'poSrcSync'; });
  if (ada.length === 1) return 'poSrcSync: sudah terpasang (tiap 1 jam)';
  ada.forEach(function(t){ ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('poSrcSync').timeBased().everyHours(1).create();
  return 'poSrcSync: dipasang tiap 1 jam';
}
