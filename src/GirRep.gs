/** GirRep.gs - GIR Report: pantau permintaan barang (GIR) ke gudang Jakarta dan PO vendor yang barangnya ditunggu gudang ini.
 *  Data masuk dengan menempel (copy) sheet laporan dari Excel; ulangi kapan saja untuk memperbarui (upsert, tidak ada yang terhapus).
 *  TIDAK mengubah stok / Ledger. Stok tetap masuk lewat GR / IT / Return; nomor GIR yang sama dengan nomor dokumen itu otomatis dicocokkan (hanya dibaca).
 *  Tabel: GIRQ (header GIR), GIRQ_LINE (barang: diminta, sudah di-GI, resi, status gudang), GIRQ_VP (PO vendor: Open PO Vendor, Open Vendor <gudang>, Tokopedia).
 *  SLA: GIR / PO yang masih terbuka lebih dari GIRQ_SLA_HARI (14) hari ditandai merah dan dikirim ke WhatsApp manager WH (jadwal harian). */
var GirRep = {
  TABS: ['GIRQ', 'GIRQ_LINE', 'GIRQ_VP'],
  ensure_: function(){ God.ensure_(GirRep.TABS); },
  /** menu hanya aktif di gudang yang tercantum di config GIRQ_WH (default WB11 = Balikpapan). Gudang lain: menu tersembunyi, API ditolak, sheet tidak dibuat, tidak ada alert. */
  codes_: function(){ return String(Cfg.get('GIRQ_WH') || '').toUpperCase().split(/[,\s]+/).filter(String); },
  on_: function(){ return GirRep.codes_().indexOf(String(WH).toUpperCase()) >= 0; },
  gate_: function(){ assert_(GirRep.on_(), 'GIR Report hanya aktif di gudang ' + GirRep.codes_().join(', ') + '. Gudang ' + WH + ' tidak memakainya.'); GirRep.ensure_(); },
  /** status gudang yang diisi manual. INDENT = sengaja menunggu lama (tidak dialert). CLOSE = selesai. */
  WHST: ['', 'INDENT', 'DITERIMA', 'SEBAGIAN', 'MASALAH', 'CLOSE'],
  SRC: {OPEN_PO: 'Open PO Vendor', BPN: 'Open Vendor Balikpapan', TOKPED: 'Tokopedia'},

  /* ---------- baca teks tempelan ---------- */
  tsv_: function(text){
    var rows = [], row = [], cur = '', q = false, s = String(text || '').replace(/\r\n?/g, '\n');
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (q) { if (c === '"') { if (s.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"' && cur === '') q = true;
      else if (c === '\t') { row.push(cur); cur = ''; }
      else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows;
  },
  /** kandidat tanggal: {a: hari/bulan, b: bulan/hari atau null bila tidak ambigu} */
  dateCand_: function(v){
    var s = String(v === null || v === undefined ? '' : v).trim(); if (!s) return null;
    var m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/.exec(s), y, p1, p2;
    if (m) { y = m[3].length === 2 ? '20' + m[3] : m[3]; p1 = +m[1]; p2 = +m[2]; }
    else { m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s); if (!m) { var d0 = normDate_(s); return d0 ? {a: d0, b: null} : null; } y = m[1]; p1 = +m[3]; p2 = +m[2]; }   // ISO: hari = m[3], bulan = m[2]
    var mk = function(d, mo){ if (mo < 1 || mo > 12 || d < 1 || d > 31) return null; return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2); };
    var a = mk(p1, p2), b = mk(p2, p1); if (a && b && a !== b) return {a: a, b: b}; return a || b ? {a: a || b, b: null} : null;
  },
  /** Excel sering membaca "05/10/2026" sebagai 10 Mei. Tanggal yang ambigu (hari <= 12) dipilih yang paling dekat dengan dokumen bernomor terdekat
   *  yang tanggalnya pasti (nomor GIR / PO berurutan menurut waktu). items: [{k: nomor, raw: teks}] -> ['yyyy-mm-dd' atau ''] */
  seqDates_: function(items){
    var P = items.map(function(it){ return GirRep.dateCand_(it.raw); }), anchors = [], lim = addDays_(todayStr_(), 1);
    P.forEach(function(p, i){ if (p && !p.b && num_(items[i].k) > 0) anchors.push({k: num_(items[i].k), d: p.a}); });
    return items.map(function(it, i){
      var p = P[i]; if (!p) return ''; var pick = p.a;
      if (p.b) {
        var k = num_(it.k), best = null; anchors.forEach(function(z){ var dd = Math.abs(z.k - k); if (!best || dd < best.dd) best = {dd: dd, d: z.d}; });
        if (best && k > 0) { var da = Math.abs(daysBetween_(p.a, best.d)), db = Math.abs(daysBetween_(p.b, best.d)); if (db < da) pick = p.b; }
        else if (p.a > lim && p.b <= lim) pick = p.b;
      }
      return pick > lim ? '' : pick;
    });
  },
  date_: function(v){ var c = GirRep.dateCand_(v); if (!c) return ''; var lim = addDays_(todayStr_(), 1); return c.a <= lim ? c.a : (c.b && c.b <= lim ? c.b : ''); },
  qty_: function(v){ return round_(numId_(v)); },
  isNo_: function(s){ return /^\d{9}$/.test(String(s || '').trim()); },
  /** resi dan tanggal kirim dari kolom Remarks, mis. "Timex resi. 207641, Tanggal 11/11/2025" */
  resi_: function(t){
    t = String(t || ''); var m = /(?:resi\.?|timex)\s*[.,:]?\s*(\d{5,})/i.exec(t), d = /(?:tanggal|tgl)\.?\s*(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})/i.exec(t);
    return {resi: m ? m[1] : '', tgl: d ? GirRep.date_(d[1]) : ''};
  },
  closedTxt_: function(t){ return /^\s*close/i.test(String(t || '')); },

  /** laporan GIR (satu blok per dokumen): nomor dokumen + tanggal, baris judul "Item Code", lalu barang. Nama pelanggan boleh ada di baris sebelum nomor. */
  parseGir_: function(rows){
    var docs = [], byNo = {}, cur = null, party = '', warn = [], raws = [];
    rows.forEach(function(r){
      var a = str_(r[0]), rest = r.slice(2, 6).every(function(x){ return str_(x) === '' || /^(item name|item description|quantity|qty gi|uom|remaks|remarks)$/i.test(str_(x)); });
      if (!a) return; if (/^item (code|no\.?)$/i.test(a)) return;
      if (GirRep.isNo_(a) && rest) {
        var raw = str_(r[1]), note = raw.replace(/^\s*[\d\/.\-: ]+/, '').replace(/[()]/g, '').trim();
        cur = byNo[a]; if (!cur) { cur = byNo[a] = {no: a, raw: raw, date: '', note: note, party: party, lines: []}; docs.push(cur); } else if (!cur.raw) cur.raw = raw;
        party = ''; return;
      }
      if (rest && str_(r[1]) === '') { party = a; return; }   // baris nama customer
      if (!cur || str_(r[2]) === '') return;
      cur.lines.push({item: a, name: str_(r[1]), qty: GirRep.qty_(r[2]), gi: GirRep.qty_(r[3]), uom: str_(r[4]), remark: str_(r[5])});
    });
    var ds = GirRep.seqDates_(docs.map(function(d){ return {k: d.no, raw: d.raw}; }));
    docs.forEach(function(d, i){ d.date = ds[i]; if (!d.date) warn.push('GIR ' + d.no + ': tanggal tidak terbaca'); });
    return {docs: docs, warn: warn};
  },
  HDR_VP: {
    no: ['no'], pr_no: ['pr no'], pr_date: ['pr date'], po_no: ['po no'], po_date: ['date', 'po date'], item: ['item code'], name: ['item description', 'description'], qty: ['qty'], uom: ['uom'],
    remark: ['remarks'], resi: ['resi'], eta: ['estimasi kedatangan'], fin_submit: ['tgl pengajuan ke finance'], fin_pay: ['tgl payment finance']
  },
  /** laporan PO vendor (3 sheet: Open PO Vendor, Open Vendor Balikpapan, Tokopedia): judul memuat "PO NO" dan "Item Code" */
  parseVp_: function(rows){
    var hi = -1, i; for (i = 0; i < Math.min(rows.length, 30); i++) { var hn = rows[i].map(normHdr_); if (hn.indexOf('po no') >= 0 && hn.indexOf('item code') >= 0) { hi = i; break; } }
    if (hi < 0) return {rows: [], warn: ['Baris judul "PO NO" dan "Item Code" tidak ditemukan'], tokped: false};
    var hn2 = rows[hi].map(normHdr_), col = {}; Object.keys(GirRep.HDR_VP).forEach(function(k){ GirRep.HDR_VP[k].forEach(function(n){ var j = hn2.indexOf(n); if (j >= 0 && col[k] === undefined) col[k] = j; }); });
    var out = [], warn = [];
    rows.slice(hi + 1).forEach(function(r){
      var o = {}; Object.keys(col).forEach(function(k){ o[k] = str_(r[col[k]]); });
      if (!o.item) return; o.qty = GirRep.qty_(o.qty); out.push(o);
    });
    var pk = out.map(function(o){ return {k: o.po_no, raw: o.po_date}; }), rk = out.map(function(o){ return {k: o.pr_no || o.po_no, raw: o.pr_date}; }), fk = out.map(function(o){ return {k: o.po_no, raw: o.fin_submit}; }), fp = out.map(function(o){ return {k: o.po_no, raw: o.fin_pay}; });
    var a = GirRep.seqDates_(pk), b = GirRep.seqDates_(rk), c = GirRep.seqDates_(fk), d = GirRep.seqDates_(fp);
    out.forEach(function(o, j){ o.po_date = a[j]; o.pr_date = b[j]; o.fin_submit = c[j]; o.fin_pay = d[j]; });
    return {rows: out, warn: warn, tokped: col.resi !== undefined && col.eta !== undefined};
  },
  /** a: kind 'auto' | 'gir' | 'vp'; src untuk vp: OPEN_PO | BPN | TOKPED */
  kind_: function(rows, a){
    var kind = a.kind, hs = []; for (var i = 0; i < Math.min(rows.length, 40); i++) hs.push(rows[i].map(normHdr_));
    var has = function(n){ return hs.some(function(h){ return h.indexOf(n) >= 0; }); };
    if (kind !== 'gir' && kind !== 'vp') kind = has('po no') && has('item code') && !has('qty gi') ? 'vp' : 'gir';
    var src = String(a.src || '').toUpperCase();
    if (kind === 'vp') {
      if (has('resi') && has('estimasi kedatangan')) src = 'TOKPED';
      assert_(GirRep.SRC[src], 'Pilih sumbernya: Open PO Vendor, Open Vendor ' + WH_NAME_(WH) + ', atau Tokopedia (judul kolomnya sama untuk dua sheet pertama).');
    }
    return {kind: kind, src: src};
  },

  /* ---------- impor ---------- */
  /** a: {text, kind?, src?, baseline?: tanggal, dry?: true = hanya cek, tidak menyimpan} */
  import: function(a){
    need_('girmon'); a = a || {}; GirRep.gate_(); var text = String(a.text || ''); assert_(text.trim().length > 20, 'Tempel isi sheet dari Excel dulu'); assert_(text.length < 3500000, 'Teks terlalu besar. Tempel per sheet.');
    var rows = GirRep.tsv_(text), k = GirRep.kind_(rows, a), dry = a.dry === true || a.dry === 'true' || a.dry === 1, base = normDate_(a.baseline);
    return k.kind === 'vp' ? GirRep.importVp_(rows, k.src, dry, base) : GirRep.importGir_(rows, dry, base);
  },
  /** baseline: baris BARU yang sudah di-GI penuh dan dikirim (tanggal resi, atau tanggal GIR) sebelum tanggal ini dianggap sudah diterima, supaya riwayat lama tidak terbaca sebagai barang di jalan */
  importGir_: function(rows, dry, baseline){
    var p = GirRep.parseGir_(rows), now = nowStr_(), me = who_(); assert_(p.docs.length, 'Tidak ada dokumen GIR terbaca. Pastikan yang ditempel sheet GIR (judul kolom Item Code, Item Name, Quantity, Qty GI, UoM, Remaks).');
    var heads = {}; Db.all('GIRQ').forEach(function(h){ heads[h.gir_no] = h; });
    var ex = {}; Db.all('GIRQ_LINE').forEach(function(l){ ex[l.gir_no + '|' + l.item + '|' + (l.nth || 0)] = l; });
    var nm = {}; Db.all('ITEM').forEach(function(i){ nm[i.code] = i.name; });
    var R = {kind: 'gir', dry: dry, gir_baru: 0, gir_ubah: 0, baris_baru: 0, baris_ubah: 0, baris_sama: 0, baris_tutup: 0, baris_open: 0, baris_baseline: 0, baseline: baseline || '', tanpa_tanggal: 0, warn: p.warn.slice(0, 20), contoh: []};
    p.docs.forEach(function(d){
      var h = heads[d.no], seen = {};
      if (!h) { R.gir_baru++; if (!dry) heads[d.no] = Db.insert('GIRQ', {gir_no: d.no, gir_date: d.date, party: d.party, note: d.note, created_at: now, updated_at: now}); }
      else { var hp = {}; if (d.date && h.gir_date !== d.date) hp.gir_date = d.date; if (d.party && h.party !== d.party) hp.party = d.party; if (d.note && h.note !== d.note) hp.note = d.note; if (Object.keys(hp).length) { R.gir_ubah++; if (!dry) { hp.updated_at = now; Db.update('GIRQ', h, hp); } } }
      if (!d.date) R.tanpa_tanggal++;
      d.lines.forEach(function(l){
        var n = seen[l.item] = (seen[l.item] || 0) + 1, key = d.no + '|' + l.item + '|' + n, rs = GirRep.resi_(l.remark), cl = GirRep.closedTxt_(l.remark), e = ex[key];
        var next = {qty_req: l.qty, qty_gi: l.gi, name: l.name || nm[l.item] || '', uom: l.uom, remark: l.remark, resi: rs.resi, resi_date: rs.tgl};
        if (!e) {
          R.baris_baru++; var row = Object.assign({gir_no: d.no, item: l.item, nth: n, closed: cl ? 'Y' : '', st_wh: '', wh_note: '', updated_at: now, updated_by: me}, next), ref = rs.tgl || d.date;
          if (!cl && baseline && l.qty > 0 && l.gi + 1e-9 >= l.qty && ref && ref < baseline) { row.closed = 'Y'; row.wh_note = 'Dianggap sudah diterima saat impor awal (dikirim sebelum ' + baseline + ')'; R.baris_baseline++; }
          if (!dry) ex[key] = Db.insert('GIRQ_LINE', row); else ex[key] = row; e = ex[key];
        } else {
          var patch = {}; Object.keys(next).forEach(function(k){ var cv = (k === 'qty_req' || k === 'qty_gi') ? round_(num_(e[k])) : String(e[k] === null || e[k] === undefined ? '' : e[k]); if (cv !== next[k]) patch[k] = next[k]; });
          if (cl && e.closed !== 'Y') patch.closed = 'Y';
          if (Object.keys(patch).length) { R.baris_ubah++; if (R.contoh.length < 8) R.contoh.push({gir_no: d.no, item: l.item, ubah: Object.keys(patch).join(', ')}); if (!dry) { patch.updated_at = now; patch.updated_by = me; Db.update('GIRQ_LINE', e, patch); } } else R.baris_sama++;
        }
        var closed = (e.closed === 'Y') || cl; if (closed) R.baris_tutup++; else R.baris_open++;
      });
    });
    R.total_gir = p.docs.length; R.total_baris = R.baris_baru + R.baris_ubah + R.baris_sama; return R;
  },
  importVp_: function(rows, src, dry, baseline){
    var p = GirRep.parseVp_(rows), now = nowStr_(), me = who_(); assert_(p.rows.length, p.warn[0] || 'Tidak ada baris PO terbaca');
    var ex = {}; Db.all('GIRQ_VP').forEach(function(x){ ex[x.src + '|' + x.po_no + '|' + x.pr_no + '|' + x.item + '|' + (x.nth || 0)] = x; });
    var R = {kind: 'vp', src: src, src_label: GirRep.SRC[src], dry: dry, baris_baru: 0, baris_ubah: 0, baris_sama: 0, baris_baseline: 0, baris_open: 0, baris_tutup: 0, total_baris: 0, baseline: baseline || '', warn: p.warn.slice(0, 20), contoh: []}, seen = {}, lim = baseline || '';
    var FIELDS = ['pr_no', 'pr_date', 'po_date', 'name', 'qty', 'uom', 'remark', 'resi', 'eta', 'fin_submit', 'fin_pay'];
    p.rows.forEach(function(o){
      var k0 = src + '|' + o.po_no + '|' + o.pr_no + '|' + o.item, n = seen[k0] = (seen[k0] || 0) + 1, e = ex[k0 + '|' + n], next = {};
      FIELDS.forEach(function(f){ next[f] = o[f] === undefined ? '' : o[f]; });
      if (!e) {
        R.baris_baru++; var row = Object.assign({src: src, po_no: o.po_no, item: o.item, nth: n, st_wh: '', wh_note: '', updated_at: now, updated_by: me}, next), st = GirRep.vpSt_(row), ref = row.po_date || row.pr_date;
        if (lim && ref && ref < lim && (st === 'DI_JKT' || st === 'DI_BPN')) { row.st_wh = 'CLOSE'; row.wh_note = 'Dianggap selesai saat impor awal (barang sudah di gudang, PO sebelum ' + lim + ')'; R.baris_baseline++; }
        if (!dry) ex[k0 + '|' + n] = Db.insert('GIRQ_VP', row); else ex[k0 + '|' + n] = row; e = ex[k0 + '|' + n];
      } else {
        var patch = {}; FIELDS.forEach(function(f){ var cv = f === 'qty' ? round_(num_(e[f])) : String(e[f] === null || e[f] === undefined ? '' : e[f]); if (cv !== next[f]) patch[f] = next[f]; });
        if (Object.keys(patch).length) { R.baris_ubah++; if (R.contoh.length < 8) R.contoh.push({po_no: o.po_no, item: o.item, ubah: Object.keys(patch).join(', ')}); if (!dry) { patch.updated_at = now; patch.updated_by = me; Db.update('GIRQ_VP', e, patch); } } else R.baris_sama++;
      }
      var s2 = GirRep.vpSt_(e); if (GirRep.VOPEN[s2]) R.baris_open++; else R.baris_tutup++;
    });
    R.total_baris = p.rows.length; return R;
  },

  /* ---------- status turunan ---------- */
  /** stok dokumen GR / IT / Return per nomor, untuk mencocokkan nomor GIR dengan Ledger (hanya dibaca) */
  wms_: function(){
    var docs = Db.all('DOC').filter(function(d){ return d.status !== 'VOID' && (d.type === 'GR' || d.type === 'RETURN' || (d.type === 'IT' && d.to_wh === WH)); }), by = {}, ids = {};
    docs.forEach(function(d){ var k = Inbound.sanitizeNo_(d.doc_no); by[k] = d; ids[d.doc_id] = k; });
    var q = {}; Db.all('DOC_LINE').forEach(function(l){ var k = ids[l.doc_id]; if (k) { q[k] = q[k] || {}; q[k][l.item] = round_((q[k][l.item] || 0) + num_(l.qty)); } });
    return {doc: by, qty: q};
  },
  /** BELUM: Jakarta belum GI. SEBAGIAN: GI sebagian. KIRIM: sudah GI penuh, belum diterima / ditutup. TERIMA: sudah ada di Ledger. TUTUP: ditutup (status gudang CLOSE atau dari sheet) */
  lineSt_: function(l, wmsQty){
    var req = num_(l.qty_req), gi = num_(l.qty_gi);
    if (l.closed === 'Y' || l.st_wh === 'CLOSE') return 'TUTUP'; if (gi <= 1e-9) return 'BELUM'; if (gi + 1e-9 < req) return 'SEBAGIAN';
    return wmsQty + 1e-9 >= gi ? 'TERIMA' : 'KIRIM';
  },
  pub_: function(l, st, wmsQty){
    var req = num_(l.qty_req), gi = num_(l.qty_gi);
    return {line_id: l.line_id, item: l.item, name: l.name, uom: l.uom, qty_req: req, qty_gi: gi, sisa_jkt: st === 'BELUM' || st === 'SEBAGIAN' ? round_(Math.max(req - gi, 0)) : 0, wms: wmsQty, st: st, resi: l.resi || '', resi_date: normDate_(l.resi_date), remark: l.remark || '', wh_note: l.wh_note || '',
      closed: st === 'TUTUP', st_wh: l.closed === 'Y' ? 'CLOSE' : (l.st_wh || '')};
  },
  OPEN: {BELUM: 1, SEBAGIAN: 1, KIRIM: 1},
  /** status PO vendor: BELUM_PO (barang sudah diminta, belum ada PO), BATAL, SELESAI, INDENT, DI_BPN (barang sudah di gudang ini), DI_JKT (di gudang Jakarta), DI_JALAN (ada resi), VENDOR (masih menunggu vendor) */
  vpSt_: function(x){
    var rm = String(x.remark || ''), w = String(x.st_wh || '').toUpperCase();
    if (w === 'CLOSE') return 'SELESAI';
    if (/cancel|refund|rufend|diretur/i.test(rm)) return 'BATAL';
    if (/done grpo|^\s*close|close warehouse|close gr/i.test(rm)) return 'SELESAI';
    if (w === 'INDENT' || /indent|proses produksi/i.test(rm)) return 'INDENT';
    if (!x.po_no) return 'BELUM_PO';
    if (/whs bpn|gudang bpn|whs balikpapan/i.test(rm)) return 'DI_BPN';
    if (/whs jkt|gudang jakarta|whs jakarta/i.test(rm)) return 'DI_JKT';
    if (x.resi) return 'DI_JALAN';
    return 'VENDOR';
  },
  VOPEN: {BELUM_PO: 1, VENDOR: 1, DI_JKT: 1, DI_JALAN: 1, DI_BPN: 1, INDENT: 1},
  sla_: function(){ return Math.max(Math.round(Cfg.num('GIRQ_SLA_HARI') || 14), 1); },

  /** a: {mode: 'open'|'telat'|'selesai'|'all', q} */
  list: function(a){
    need_('girmon'); GirRep.gate_(); a = a || {}; var mode = ['open', 'telat', 'selesai', 'all'].indexOf(a.mode) >= 0 ? a.mode : 'open', q = str_(a.q).toLowerCase(), today = todayStr_();
    var sla = GirRep.sla_(), w = GirRep.wms_();
    var lines = groupBy_(Db.all('GIRQ_LINE'), function(l){ return l.gir_no; }), K = {gir: 0, gir_open: 0, baris_open: 0, belum: 0, sebagian: 0, kirim: 0, telat: 0, selesai: 0, baris_telat: 0}, aging = [0, 0, 0, 0, 0], AG = ['0-7', '8-14', '15-30', '31-60', '> 60'];
    var all = [], resi = {}, items = {};
    Db.all('GIRQ').forEach(function(h){
      var ls = (lines[h.gir_no] || []).map(function(l){ var wq = (w.qty[Inbound.sanitizeNo_(h.gir_no)] || {})[l.item] || 0; return GirRep.pub_(l, GirRep.lineSt_(l, wq), wq); });
      var op = ls.filter(function(l){ return GirRep.OPEN[l.st]; }), date = normDate_(h.gir_date), age = date ? Math.max(daysBetween_(date, today), 0) : 0;
      var nb = op.filter(function(l){ return l.st === 'BELUM'; }).length, ns = op.filter(function(l){ return l.st === 'SEBAGIAN'; }).length, nk = op.filter(function(l){ return l.st === 'KIRIM'; }).length;
      var nt = age > sla ? op.filter(function(l){ return l.st_wh !== 'INDENT'; }).length : 0, telat = nt > 0, doc = w.doc[Inbound.sanitizeNo_(h.gir_no)];
      ls.forEach(function(l){ l.telat = telat && GirRep.OPEN[l.st] && l.st_wh !== 'INDENT'; });
      K.gir++; if (op.length) { K.gir_open++; K.baris_open += op.length; K.belum += nb; K.sebagian += ns; K.kirim += nk; if (telat) { K.telat++; K.baris_telat += nt; } aging[age <= 7 ? 0 : age <= 14 ? 1 : age <= 30 ? 2 : age <= 60 ? 3 : 4] += op.length; } else K.selesai++;
      op.forEach(function(l){
        var k = l.item; var it = items[k] = items[k] || {item: k, name: l.name, uom: l.uom, jkt: 0, jalan: 0, n_gir: 0, umur: 0, girs: {}};
        if (l.st === 'KIRIM') it.jalan = round_(it.jalan + Math.max(l.qty_gi - l.wms, 0)); else it.jkt = round_(it.jkt + l.sisa_jkt);
        if (l.st === 'SEBAGIAN' && l.qty_gi > l.wms) it.jalan = round_(it.jalan + Math.max(l.qty_gi - l.wms, 0));
        if (!it.girs[h.gir_no]) { it.girs[h.gir_no] = 1; it.n_gir++; } it.umur = Math.max(it.umur, age);
        if ((l.st === 'KIRIM' || l.st === 'SEBAGIAN') && l.resi) { var r = resi[l.resi] = resi[l.resi] || {resi: l.resi, tgl: l.resi_date || '', girs: {}, n_baris: 0, qty: 0}; r.girs[h.gir_no] = 1; r.n_baris++; r.qty = round_(r.qty + l.qty_gi); if (!r.tgl) r.tgl = l.resi_date || ''; }
      });
      var row = {gir_no: h.gir_no, date: date, party: h.party || '', note: h.note || '', umur: age, n_baris: ls.length, n_open: op.length, n_telat: nt, belum: nb, sebagian: ns, kirim: nk, telat: telat, selesai: !op.length,
        qty_req: round_(sumBy_(ls, function(l){ return l.qty_req; })), qty_gi: round_(sumBy_(ls, function(l){ return l.qty_gi; })), wms: doc ? {type: doc.type, doc_no: doc.doc_no, status: doc.status} : null,
        resi: uniq_(ls.map(function(l){ return l.resi; }).filter(Boolean)), lines: ls};
      if (q && (row.gir_no + ' ' + row.party + ' ' + row.note + ' ' + ls.map(function(l){ return l.item + ' ' + l.name + ' ' + l.resi + ' ' + l.remark + ' ' + l.wh_note; }).join(' ')).toLowerCase().indexOf(q) < 0) return;
      all.push(row);
    });
    var rows = all.filter(function(r){ return mode === 'all' || (mode === 'open' && !r.selesai) || (mode === 'telat' && r.telat) || (mode === 'selesai' && r.selesai); });
    rows.sort(function(x, y){ return (y.telat ? 1 : 0) - (x.telat ? 1 : 0) || y.umur - x.umur || (x.gir_no < y.gir_no ? -1 : 1); });
    var rs = Object.keys(resi).map(function(k){ var r = resi[k], u = r.tgl ? Math.max(daysBetween_(r.tgl, today), 0) : null; return {resi: r.resi, tgl: r.tgl, umur: u, telat: u !== null && u > sla, gir: Object.keys(r.girs), n_baris: r.n_baris, qty: r.qty}; })
      .sort(function(x, y){ return (y.umur === null ? -1 : y.umur) - (x.umur === null ? -1 : x.umur); });
    var its = Object.keys(items).map(function(k){ var z = items[k]; delete z.girs; return z; }).sort(function(x, y){ return (y.jkt + y.jalan) - (x.jkt + x.jalan) || y.umur - x.umur; });
    var vp = GirRep.vpRingkas_();
    var rowsOut = rows.slice(0, 250); if (mode === 'all' || mode === 'selesai') rowsOut.forEach(function(r){ r.lines = r.lines.slice(0, 40); });
    return {wh: WH, mode: mode, ringkas: K, aging: AG.map(function(l, i){ return {label: l, n: aging[i]}; }), rows: rowsOut, total: rows.length, resi: rs.slice(0, 200), items: its.slice(0, 300), vp: vp, sla: sla, bisa_hapus: can_('koreksi'), manager: can_('koreksi'), ada_data: all.length > 0 || vp.total > 0, status_wh: GirRep.WHST};
  },
  vpRows_: function(){
    var today = todayStr_(), sla = GirRep.sla_();
    return Db.all('GIRQ_VP').map(function(x){
      var st = GirRep.vpSt_(x), open = !!GirRep.VOPEN[st], ref = normDate_(x.po_date) || normDate_(x.pr_date), umur = open && ref ? Math.max(daysBetween_(ref, today), 0) : 0;
      return {vp_id: x.vp_id, src: x.src, st: st, open: open, telat: open && st !== 'INDENT' && umur > sla, umur: umur, po_no: x.po_no, po_date: normDate_(x.po_date), pr_no: x.pr_no, pr_date: normDate_(x.pr_date), item: x.item, name: x.name, qty: num_(x.qty), uom: x.uom,
        remark: x.remark, resi: x.resi, eta: x.eta, fin_submit: normDate_(x.fin_submit), fin_pay: normDate_(x.fin_pay), st_wh: x.st_wh || '', wh_note: x.wh_note || '', alert_at: x.alert_at || '', _row: x};
    });
  },
  vpRingkas_: function(){
    var k = {total: 0, buka: 0, telat: 0, BELUM_PO: 0, VENDOR: 0, DI_JKT: 0, DI_JALAN: 0, DI_BPN: 0, INDENT: 0, SELESAI: 0, BATAL: 0}, src = {};
    GirRep.vpRows_().forEach(function(r){ k.total++; k[r.st]++; if (r.open) { k.buka++; src[r.src] = (src[r.src] || 0) + 1; } if (r.telat) k.telat++; }); k.per_src = src; return k;
  },
  /** a: {mode: 'buka'|'telat'|'vendor'|'jalan'|'selesai'|'all', src, q} */
  vpList: function(a){
    need_('girmon'); GirRep.gate_(); a = a || {}; var mode = ['buka', 'telat', 'vendor', 'jalan', 'selesai', 'all'].indexOf(a.mode) >= 0 ? a.mode : 'buka', q = str_(a.q).toLowerCase(), src = GirRep.SRC[a.src] ? a.src : '';
    var all = GirRep.vpRows_(), K = GirRep.vpRingkas_();
    var rows = all.filter(function(r){
      if (src && r.src !== src) return false;
      if (!(mode === 'all' || (mode === 'buka' && r.open) || (mode === 'telat' && r.telat) || (mode === 'vendor' && (r.st === 'BELUM_PO' || r.st === 'VENDOR' || r.st === 'INDENT')) || (mode === 'jalan' && (r.st === 'DI_JKT' || r.st === 'DI_JALAN' || r.st === 'DI_BPN')) || (mode === 'selesai' && (r.st === 'SELESAI' || r.st === 'BATAL')))) return false;
      return !q || [r.po_no, r.pr_no, r.item, r.name, r.remark, r.wh_note, r.resi].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    rows.sort(function(x, y){ return (y.telat ? 1 : 0) - (x.telat ? 1 : 0) || y.umur - x.umur || (x.po_no < y.po_no ? -1 : 1); });
    return {ringkas: K, rows: rows.slice(0, 300).map(function(r){ delete r._row; return r; }), total: rows.length, src: GirRep.SRC, sla: GirRep.sla_(), status_wh: GirRep.WHST};
  },

  /* ---------- ubah data ---------- */
  /** a: {line_id, st_wh?, wh_note?, closed?, qty_gi?, resi?}. Status gudang CLOSE = baris ditutup. */
  line: function(a){
    need_('girmon'); GirRep.gate_(); a = a || {}; var l = Db.get('GIRQ_LINE', a.line_id); assert_(l, 'Baris tidak ditemukan'); var p = {updated_at: nowStr_(), updated_by: who_()};
    if (a.wh_note !== undefined) p.wh_note = str_(a.wh_note).slice(0, 300);
    if (a.st_wh !== undefined) { var s = str_(a.st_wh).toUpperCase(); assert_(GirRep.WHST.indexOf(s) >= 0, 'Status gudang tidak dikenal'); p.st_wh = s === 'CLOSE' ? '' : s; p.closed = s === 'CLOSE' ? 'Y' : ''; }
    else if (a.closed !== undefined) p.closed = (a.closed === true || a.closed === 'true' || a.closed === 1 || a.closed === 'Y') ? 'Y' : '';
    if (a.qty_gi !== undefined) { var g = num_(a.qty_gi); assert_(g >= 0, 'Qty GI tidak valid'); p.qty_gi = g; }
    if (a.resi !== undefined) p.resi = str_(a.resi).slice(0, 40);
    Db.update('GIRQ_LINE', l, p); return {ok: true};
  },
  /** tutup (atau buka lagi) semua baris satu GIR. a: {gir_no, buka?: true} */
  tutup: function(a){
    need_('girmon'); GirRep.gate_(); a = a || {}; var no = str_(a.gir_no); assert_(Db.get('GIRQ', no), 'GIR tidak ditemukan'); var buka = a.buka === true || a.buka === 'true', n = 0, now = nowStr_(), me = who_();
    Db.where('GIRQ_LINE', function(l){ return l.gir_no === no; }).forEach(function(l){ if (buka ? l.closed === 'Y' : l.closed !== 'Y') { Db.update('GIRQ_LINE', l, {closed: buka ? '' : 'Y', updated_at: now, updated_by: me}); n++; } });
    return {ok: true, n: n};
  },
  /** status gudang + catatan untuk PO vendor. a: {vp_id, st_wh?, wh_note?} */
  vpEdit: function(a){
    need_('girmon'); GirRep.gate_(); a = a || {}; var x = Db.get('GIRQ_VP', a.vp_id); assert_(x, 'Baris tidak ditemukan'); var p = {updated_at: nowStr_(), updated_by: who_()};
    if (a.wh_note !== undefined) p.wh_note = str_(a.wh_note).slice(0, 300);
    if (a.st_wh !== undefined) { var s = str_(a.st_wh).toUpperCase(); assert_(GirRep.WHST.indexOf(s) >= 0, 'Status gudang tidak dikenal'); p.st_wh = s; }
    Db.update('GIRQ_VP', x, p); return {ok: true};
  },
  /** salah impor: hapus satu GIR, atau semua data GIR / PO vendor. a: {gir_no} atau {semua: 'gir'|'vp'} */
  hapus: function(a){
    need_('koreksi'); GirRep.gate_(); a = a || {};
    if (a.gir_no) { var no = str_(a.gir_no), n = 0; assert_(Db.get('GIRQ', no), 'GIR tidak ditemukan'); Db.where('GIRQ_LINE', function(l){ return l.gir_no === no; }).forEach(function(l){ Db.remove('GIRQ_LINE', l); n++; }); Db.remove('GIRQ', no); return {ok: true, baris: n}; }
    assert_(a.semua === 'gir' || a.semua === 'vp', 'Pilih yang dihapus'); var c = 0;
    (a.semua === 'gir' ? ['GIRQ_LINE', 'GIRQ'] : ['GIRQ_VP']).forEach(function(t){ Db.all(t).slice().forEach(function(r){ Db.remove(t, r); c++; }); });
    return {ok: true, dihapus: c};
  },

  /* ---------- alert SLA (WhatsApp ke manager WH) ---------- */
  tgl_: function(s){ var p = String(s || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(s || ''); },
  /** yang perlu diingatkan: lewat SLA dan belum pernah dialert, atau terakhir dialert >= GIRQ_ULANG_HARI hari lalu. dry = hanya hitung */
  remind_: function(dry){
    if (!GirRep.on_()) return {off: true, n_gir: 0, n_vp: 0, n_pesan: 0, pesan: '', tanpa_nomor: false};
    GirRep.ensure_(); var today = todayStr_(), sla = GirRep.sla_(), ulang = Math.max(Math.round(Cfg.num('GIRQ_ULANG_HARI') || 7), 1), res = {gir: [], vp: []};
    var due = function(at){ var d = String(at || '').slice(0, 10); return !d || daysBetween_(d, today) >= ulang; };
    var L = GirRep.list({mode: 'telat'}); var hdr = {}; Db.all('GIRQ').forEach(function(h){ hdr[h.gir_no] = h; });
    L.rows.forEach(function(g){ var h = hdr[g.gir_no]; if (h && due(h.alert_at)) res.gir.push({row: g, h: h}); });
    GirRep.vpRows_().forEach(function(r){ if (r.telat && due(r.alert_at)) res.vp.push(r); });
    var total = res.gir.length + res.vp.length, pesan = null;
    if (total) {
      var T = ['⏰ *LEWAT SLA ' + sla + ' HARI* - ' + WH, ''];
      if (res.gir.length) { T.push('*GIR ke Jakarta: ' + res.gir.length + '*'); res.gir.slice(0, 8).forEach(function(z){ var g = z.row; T.push('• ' + g.gir_no + (g.party ? ' (' + g.party + ')' : '') + ' · ' + g.umur + ' hari · ' + g.n_telat + ' barang' + (g.belum ? ' belum di-GI' : '')); }); if (res.gir.length > 8) T.push('… dan ' + (res.gir.length - 8) + ' GIR lain'); T.push(''); }
      if (res.vp.length) { T.push('*PO vendor: ' + res.vp.length + '*'); res.vp.sort(function(x, y){ return y.umur - x.umur; }).slice(0, 8).forEach(function(r){ T.push('• PO ' + r.po_no + ' · ' + (r.name || r.item) + ' · ' + r.umur + ' hari · ' + GirRep.SRC[r.src]); }); if (res.vp.length > 8) T.push('… dan ' + (res.vp.length - 8) + ' PO lain'); T.push(''); }
      T.push('Mohon update status gudang di menu GIR Report (INDENT bila memang menunggu lama, CLOSE bila selesai).'); pesan = T.join('\n');
    }
    var to = Notify.mgrWh_().filter(Boolean);
    if (!dry && pesan && to.length) {
      var now = nowStr_(); res.gir.forEach(function(z){ Db.update('GIRQ', z.h, {alert_at: now}); }); res.vp.forEach(function(r){ Db.update('GIRQ_VP', r._row, {alert_at: now}); });
      Notify.queue_({to: to, msg: pesan, doc: 'GIR Report', kind: 'GIRQ', n: 0});
    }
    return {n_gir: res.gir.length, n_vp: res.vp.length, n_pesan: pesan && to.length ? 1 : 0, pesan: pesan || '', tanpa_nomor: !to.length};
  },
  /** gudang mana saja yang memakai GIR Report (Manager). a: {codes: 'WB11, WB12'} */
  setWh: function(a){
    need_('koreksi'); var cs = String((a || {}).codes || '').toUpperCase().split(/[,\s]+/).filter(String); assert_(cs.length, 'Isi minimal satu kode gudang');
    cs.forEach(function(c){ assert_(Wh.get_(c), 'Gudang ' + c + ' tidak dikenal'); }); Cfg.set('GIRQ_WH', cs.join(',')); return {codes: cs};
  },
  status: function(){
    need_('koreksi'); var P = PropertiesService.getScriptProperties(), trg = ScriptApp.getProjectTriggers().filter(function(t){ return t.getHandlerFunction() === 'girAlertJob'; }), last = null; try { last = JSON.parse(P.getProperty('GIRQ_LAST') || 'null'); } catch (e) {}
    return {scheduled: trg.length > 0, hour: P.getProperty('GIRQ_HOUR') || '', wh_aktif: GirRep.codes_(), sla: GirRep.sla_(), ulang: Cfg.num('GIRQ_ULANG_HARI') || 7, wa_on: Cfg.on('WA_ON'), last: last};
  },
  schedule: function(a){
    need_('koreksi'); a = a || {}; var P = PropertiesService.getScriptProperties();
    ScriptApp.getProjectTriggers().forEach(function(t){ if (t.getHandlerFunction() === 'girAlertJob') ScriptApp.deleteTrigger(t); });
    if (a.sla !== undefined) { var s = Math.round(num_(a.sla)); assert_(s >= 1 && s <= 120, 'SLA 1-120 hari'); Cfg.set('GIRQ_SLA_HARI', String(s)); }
    if (a.ulang !== undefined) { var u = Math.round(num_(a.ulang)); assert_(u >= 1 && u <= 30, 'Ulang tiap 1-30 hari'); Cfg.set('GIRQ_ULANG_HARI', String(u)); }
    if (a.on === false) { P.deleteProperty('GIRQ_HOUR'); return {scheduled: false}; }
    if (a.on === undefined && !P.getProperty('GIRQ_HOUR')) return {scheduled: false};
    var h = Math.round(num_(a.hour === undefined ? (P.getProperty('GIRQ_HOUR') || 8) : a.hour)); assert_(h >= 0 && h <= 23, 'Jam 0-23');
    ScriptApp.newTrigger('girAlertJob').timeBased().everyDays(1).atHour(h).create(); P.setProperty('GIRQ_HOUR', String(h)); return {scheduled: true, hour: h};
  },
  /** mode KIRIM: masuk antrean WA sekarang (semua gudang); selain itu hanya hitung */
  now: function(a){ need_('koreksi'); return GirRep.run_(who_(), (a || {}).mode !== 'KIRIM'); },
  run_: function(by, dry){
    var cu = CTX.user, items = []; if (!CTX.user) CTX.user = {email: 'system', name: 'Sistem', role: 'MANAGER'};
    var codes = Wh.rows_().filter(function(w){ return w.active !== false && w.active !== 'FALSE' && w.active !== 'false'; }).map(function(w){ return w.code; }); if (codes.indexOf(WH) < 0 && codes.indexOf(WH_MAIN) < 0) codes.push(WH_MAIN); if (!codes.length) codes = [WH];
    try { codes.forEach(function(c){ try { Wh.with(c, function(){ var r = GirRep.remind_(dry); if (r.off) return; items.push({wh: c, n_gir: r.n_gir, n_vp: r.n_vp, n_pesan: r.n_pesan, pesan: r.pesan, tanpa_nomor: r.tanpa_nomor}); }); } catch (e) { items.push({wh: c, error: String(e && e.message ? e.message : e)}); } }); }
    finally { CTX.user = cu; }
    var last = {at: nowStr_(), by: by, dry: !!dry, items: items.map(function(x){ return {wh: x.wh, n_gir: x.n_gir, n_vp: x.n_vp, n_pesan: x.n_pesan, error: x.error}; })}; if (!dry) PropertiesService.getScriptProperties().setProperty('GIRQ_LAST', JSON.stringify(last));
    return {last: last, items: items};
  }
};
/** dipanggil time-driven trigger harian */
function girAlertJob(){
  var lock = LockService.getScriptLock();
  try { if (!lock.tryLock(30000)) return; Db.reset(); Cfg.reset(); if (!Cfg.on('WA_ON')) return; GirRep.run_('otomatis (jadwal)', false); }
  catch (e) { try { PropertiesService.getScriptProperties().setProperty('GIRQ_LAST', JSON.stringify({at: nowStr_(), by: 'otomatis (jadwal)', items: [{error: String(e && e.message ? e.message : e)}]})); } catch (x) {} }
  finally { try { lock.releaseLock(); } catch (x) {} }
}