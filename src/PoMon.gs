/** PoMon.gs - Monitoring PO: dari PR sampai barang diterima (delivered).
 *  Sumber data: Excel PR List (kolom PR + PO + item) yang diimpor ulang kapan saja (upsert: baru ditambah, berubah diperbarui, sama dilewati).
 *  Isian purchasing (tanggal update, status, week per blok tanggal 1-10 / 11-20 / 21-akhir bulan) disimpan sebagai riwayat di PO_UPD, TIDAK pernah ditimpa impor.
 *  Penerimaan: saat Input GIR diisi No PO, qty tiap item dicatat di PO_RCV dan dibandingkan dengan qty PO (alert barang kurang).
 *  TIDAK mengubah stok / Ledger. Stok tetap masuk lewat GR (Docs.save); modul ini hanya menambah tautan ke nomor PO.
 *  Tabel: PO_LINE (baris SAP), PO_UPD (riwayat purchasing), PO_RCV (penerimaan per PO), PO_IMP (log impor). Semuanya tabel hub (dipakai bersama semua gudang). */
var PoMon = {
  TABS: ['PO_LINE', 'PO_UPD', 'PO_RCV', 'PO_IMP', 'PO_SHIP', 'PO_SISA', 'PO_NOTIF'],
  ensure_: function(){ God.ensure_(PoMon.TABS); },
  /** status isian purchasing */
  ST: {MENUNGGU: 'Menunggu konfirmasi vendor', PRODUKSI: 'On produksi', SIAP: 'Siap kirim di vendor', ORDER: 'Sudah order / bayar', SELLER: 'Dikirim seller', ALOKASI: 'Dialokasikan di WHS Jakarta', WHS_JKT: 'Barang di WHS Jakarta', WH_ALOKASI: 'Dialokasikan di gudang asal', WH_SIAP: 'Siap kirim dari gudang asal', DIKIRIM: 'Dikirim ke cabang', TERTUNDA: 'Tertunda / kendala', BATAL: 'Dibatalkan'},
  /** sumber PO -> status yang masuk akal (urutan tampil di form) */
  SRC: {VENDOR: 'Vendor', ECOM: 'E-commerce', JKT: 'WH Jakarta', WH: 'Gudang lain'},
  ST_SRC: {VENDOR: ['MENUNGGU', 'PRODUKSI', 'SIAP', 'WHS_JKT', 'DIKIRIM', 'TERTUNDA', 'BATAL'],
           ECOM: ['ORDER', 'SELLER', 'WHS_JKT', 'DIKIRIM', 'TERTUNDA', 'BATAL'],
           JKT: ['ALOKASI', 'DIKIRIM', 'TERTUNDA', 'BATAL'],
           WH: ['WH_ALOKASI', 'WH_SIAP', 'DIKIRIM', 'TERTUNDA', 'BATAL'],
           '': ['MENUNGGU', 'PRODUKSI', 'SIAP', 'ORDER', 'SELLER', 'ALOKASI', 'WHS_JKT', 'WH_ALOKASI', 'WH_SIAP', 'DIKIRIM', 'TERTUNDA', 'BATAL']},
  /** status yang berarti barang sudah ada di gudang perantara (WHS Jakarta / gudang asal lain) */
  ST_TRANSIT: ['WHS_JKT', 'ALOKASI', 'WH_ALOKASI', 'WH_SIAP'],
  /** alasan baku saat status Tertunda / sisa dibatalkan (dipakai untuk rekap, bukan teks bebas) */
  KENDALA: ['Stok vendor kosong', 'Indent / inden produksi', 'Menunggu pembayaran', 'Harga berubah', 'Salah item / salah spesifikasi', 'Minimum order (MOQ)', 'Diganti item lain', 'Lain-lain'],
  STAGE: ['PR dibuat', 'PO dibuat', 'Diproses vendor', 'Di WH Jakarta / gudang asal', 'Dikirim', 'Diterima WH', 'Delivered'],
  /** baris PR yang belum punya PO tidak membawa kode gudang; dipetakan dari nama sheet (ubah di sini bila nama sheet / gudangnya beda) */
  SHEET_WH: {balikpapan: 'WB11', banjarbaru: 'WBJ21'},
  HDR: {
    so_no: ['salesorderno'], so_date: ['salesorderdate'], cust_po: ['customerpo'], customer: ['customername'], pr_no: ['purchaserequestno'], pr_date: ['purchaserequestdate'], pr_remark: ['purchaserequestremark'],
    pr_status: ['prstatus'], pr_cancel: ['prcanceled'], sap_by: ['createdby'], po_no: ['purchaseorderno'], po_date: ['purchaseorderdate'], po_status: ['postatus'], po_cancel: ['pocanceled'],
    item: ['itemcode'], name: ['description'], qty_pr: ['prquantity'], qty_po: ['poquantity'], uom: ['unitofmeasure'], wh: ['powarehousecode'], gir_ref: ['girreference'], exec: ['executionstatus']
  },
  FIELDS: ['po_date', 'pr_no', 'pr_date', 'pr_remark', 'so_no', 'customer', 'wh', 'name', 'uom', 'qty_pr', 'qty_po', 'po_status', 'pr_status', 'canceled', 'gir_ref', 'exec', 'sap_by'],
  NUMF: {qty_pr: 1, qty_po: 1},
  sla_: function(){ return Math.max(Math.round(Cfg.num('PO_SLA_HARI') || 14), 1); },
  /** semua gudang aktif {code, name} - dipakai pilihan "gudang asal" dan pick up antar cabang */
  whs_: function(){
    var out = [];
    try { Wh.rows_().forEach(function(w){ if (w.active !== false && w.active !== 'N') out.push({code: str_(w.code).toUpperCase(), name: str_(w.name)}); }); } catch (e) {}
    if (!out.some(function(w){ return w.code === WH; })) out.unshift({code: WH, name: WH});
    return out;
  },
  whName_: function(code){ code = str_(code).toUpperCase(); var w = PoMon.whs_().filter(function(x){ return x.code === code; })[0]; return w && w.name ? w.name + ' (' + code + ')' : code; },
  /** sumber "Gudang lain": kode gudang asal disimpan di kolom toko PO_SHIP (kolom toko hanya dipakai e-commerce),
   *  nomor GI / IT dari gudang asal di kolom gir_jkt. Tidak menambah kolom di sheet yang sudah ada. */
  srcLabel_: function(sh){
    if (!sh) return '';
    var k = str_(sh.sumber).toUpperCase();
    if (k === 'WH') return 'Gudang ' + (str_(sh.toko) || '?');
    return PoMon.SRC[k] || '';
  },
  dari_: function(){ return normDate_(Cfg.get('PO_DARI')) || '2026-10-01'; },
  nh_: function(s){ return String(s === null || s === undefined ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, ''); },
  no_: function(v){ return str_(v).replace(/\.0+$/, ''); },
  noPo_: function(v){ return PoMon.no_(v).replace(/[^0-9A-Za-z\-\/]/g, ''); },
  nq_: function(v){ return typeof v === 'number' ? round_(v) : round_(numId_(v)); },

  /* ---------- baca Excel / tempelan ---------- */
  /** a.sheets = [{name, rows: [[...]]}] (dibaca di browser) atau a.text (tempelan TSV satu sheet) */
  sheets_: function(a){
    if (Array.isArray(a.sheets) && a.sheets.length) return a.sheets.map(function(s){ return {name: str_(s.name), rows: Array.isArray(s.rows) ? s.rows : []}; });
    var t = String(a.text || ''); assert_(t.trim().length > 20, 'Pilih file Excel PR List dulu (atau tempel isi sheet)');
    return [{name: str_(a.sheet), rows: GirRep.tsv_(t)}];
  },
  parse_: function(sheets){
    var out = [], warn = [], total = 0;
    sheets.forEach(function(sh){
      var hi = -1, i; for (i = 0; i < Math.min(sh.rows.length, 20); i++) { var hn = (sh.rows[i] || []).map(PoMon.nh_); if (hn.indexOf('purchaserequestno') >= 0 && hn.indexOf('itemcode') >= 0) { hi = i; break; } }
      if (hi < 0) { warn.push('Sheet "' + sh.name + '" dilewati: judul kolom Purchase Request No. dan Item Code tidak ditemukan'); return; }
      var hn2 = sh.rows[hi].map(PoMon.nh_), col = {};
      Object.keys(PoMon.HDR).forEach(function(k){ PoMon.HDR[k].forEach(function(n){ var j = hn2.indexOf(n); if (j >= 0 && col[k] === undefined) col[k] = j; }); });
      ['pr_no', 'item'].forEach(function(k){ assert_(col[k] !== undefined, 'Kolom ' + k + ' tidak ada di sheet ' + sh.name); });
      var sw = PoMon.SHEET_WH[PoMon.nh_(sh.name)] || '';
      sh.rows.slice(hi + 1).forEach(function(r, ri){
        if (!r || !r.some(function(x){ return str_(x) !== ''; })) return;
        total++; var g = function(k){ return col[k] === undefined ? '' : r[col[k]]; };
        var o = {sheet: sh.name, row: hi + ri + 2, item: str_(g('item')), pr_no: PoMon.no_(g('pr_no')), po_no: PoMon.no_(g('po_no')), pr_date: normDate_(g('pr_date')), po_date: normDate_(g('po_date')),
          so_no: PoMon.no_(g('so_no')), customer: str_(g('customer')), pr_remark: str_(g('pr_remark')).slice(0, 300), name: str_(g('name')), uom: str_(g('uom')), qty_pr: PoMon.nq_(g('qty_pr')), qty_po: PoMon.nq_(g('qty_po')),
          po_status: str_(g('po_status')).toUpperCase(), pr_status: str_(g('pr_status')).toUpperCase(), sap_by: str_(g('sap_by')), gir_ref: str_(g('gir_ref')), exec: str_(g('exec'))};
        o.wh = str_(g('wh')).toUpperCase() || sw;
        o.canceled = (o.po_no ? str_(g('po_cancel')) : str_(g('pr_cancel'))).toUpperCase() === 'Y' ? 'Y' : '';
        out.push(o);
      });
    });
    // Excel yang punya sheet "ALL" (gabungan semua cabang) + sheet per area: pakai ALL saja supaya tidak dobel; gudang PR-only diambil dari sheet area
    var isAll = function(n){ var k = PoMon.nh_(n); return k === 'all' || k === 'semua'; };
    if (sheets.some(function(x){ return isAll(x.name); }) && sheets.length > 1) {
      var wmap = {}; out.forEach(function(o){ if (!isAll(o.sheet) && o.wh) wmap[o.pr_no + '|' + o.po_no + '|' + o.item] = o.wh; });
      var skip = out.filter(function(o){ return !isAll(o.sheet); }).length;
      out = out.filter(function(o){ return isAll(o.sheet); }); out.forEach(function(o){ if (!o.wh) o.wh = wmap[o.pr_no + '|' + o.po_no + '|' + o.item] || ''; });
      total = out.length; warn.push('Sheet "ALL" dipakai sebagai sumber; ' + skip + ' baris di sheet per-area tidak dihitung ulang (hanya dipakai untuk menentukan gudang).');
    }
    return {rows: out, warn: warn, total: total};
  },

  /* ---------- impor (upsert) ---------- */
  /** a: {sheets|text, dari?: 'yyyy-mm-dd', lama?: true (ikutkan PO lama yang masih Open), dry?: true, file?} */
  import: function(a){
    need_('poimport'); a = a || {}; PoMon.ensure_();
    var dry = bool_(a.dry), lama = bool_(a.lama), dari = normDate_(a.dari) || PoMon.dari_(), p = PoMon.parse_(PoMon.sheets_(a)), now = nowStr_(), me = who_();
    assert_(p.rows.length, p.warn[0] || 'Tidak ada baris terbaca');
    var ex = {}; Db.all('PO_LINE').forEach(function(l){ ex[l.key] = l; });
    var R = {dry: dry, dari: dari, lama: lama, total_file: p.total, di_luar: 0, masuk: 0, baru: 0, ubah: 0, sama: 0, cek: 0, hilang: 0, po_baru: 0, warn: p.warn.slice(0, 10), pv_ubah: [], pv_baru: [], pv_cek: [], pv_hilang: []};
    var seen = {}, cnt = {}, newPo = {}, oldPo = {}; var shSeen = {}; p.rows.forEach(function(o){ shSeen[o.sheet || ''] = 1; });
    Object.keys(ex).forEach(function(k){ if (ex[k].po_no) oldPo[ex[k].po_no] = 1; });
    p.rows.forEach(function(o){
      var ref = o.po_date || o.pr_date, inScope = !!ref && ref >= dari || (lama && o.po_no && o.po_status === 'O');
      if (!ref && !(lama && o.po_no && o.po_status === 'O')) { R.cek++; if (R.pv_cek.length < 30) R.pv_cek.push({sheet: o.sheet, row: o.row, po_no: o.po_no, pr_no: o.pr_no, item: o.item, why: 'Tanggal PO / PR kosong'}); return; }
      if (!inScope) { R.di_luar++; return; }
      if (!o.item) { R.cek++; if (R.pv_cek.length < 30) R.pv_cek.push({sheet: o.sheet, row: o.row, po_no: o.po_no, pr_no: o.pr_no, item: '', why: 'Item Code kosong'}); return; }
      R.masuk++;
      var base = o.po_no || ('PR' + o.pr_no), k0 = base + '|' + o.item, n = cnt[k0] = (cnt[k0] || 0) + 1, key = k0 + '|' + n; seen[key] = 1;
      var next = {}; PoMon.FIELDS.forEach(function(f){ next[f] = o[f] === undefined ? '' : o[f]; });
      var e = ex[key];
      if (!e) {
        R.baru++; if (o.po_no && !oldPo[o.po_no] && !newPo[o.po_no]) { newPo[o.po_no] = 1; R.po_baru++; }
        if (R.pv_baru.length < 40) R.pv_baru.push({po_no: o.po_no, pr_no: o.pr_no, item: o.item, name: o.name, wh: o.wh, po_date: o.po_date, pr_date: o.pr_date, qty: o.po_no ? o.qty_po : o.qty_pr});
        if (!dry) ex[key] = Db.insert('PO_LINE', Object.assign({key: key, po_no: o.po_no, item: o.item, nth: n, sheet: o.sheet, miss: '', first_at: now, updated_at: now, updated_by: me}, next)); else ex[key] = Object.assign({key: key, miss: ''}, next);
      } else {
        var patch = {}, chg = [];
        PoMon.FIELDS.forEach(function(f){ if (f === 'wh' && !next.wh && e.wh) return; var cv = PoMon.NUMF[f] ? round_(num_(e[f])) : (f === 'po_date' || f === 'pr_date' ? normDate_(e[f]) : String(e[f] === null || e[f] === undefined ? '' : e[f])); if (cv !== next[f]) { patch[f] = next[f]; chg.push({f: f, dari: cv, ke: next[f]}); } });
        if (e.miss === 'Y') { patch.miss = ''; chg.push({f: 'status data', dari: 'tidak ada di file sebelumnya', ke: 'muncul lagi'}); }
        if (Object.keys(patch).length) { R.ubah++; if (R.pv_ubah.length < 60) R.pv_ubah.push({po_no: o.po_no, pr_no: o.pr_no, item: o.item, wh: o.wh, ubah: chg}); if (!dry) { patch.updated_at = now; patch.updated_by = me; Db.update('PO_LINE', e, patch); } } else R.sama++;
      }
    });
    Object.keys(ex).forEach(function(k){
      var e = ex[k]; if (a.tanpaHilang || seen[k] || e.miss === 'Y' || (!a.semua && !shSeen[e.sheet || ''])) return; /* a.semua: sumber Google Sheet memuat semua gudang dalam satu tab */ /* baris dari sheet yang tidak ikut impor ini tidak dianggap hilang */ var ref = normDate_(e.po_date) || normDate_(e.pr_date);
      if (!ref || ref < dari) return; R.hilang++; if (R.pv_hilang.length < 30) R.pv_hilang.push({po_no: e.po_no, pr_no: e.pr_no, item: e.item});
      if (!dry && e.line_id) Db.update('PO_LINE', e, {miss: 'Y', updated_at: now, updated_by: me});
    });
    if (!dry) { try { R.auto = PoMon.autoAll_(); R.auto_n = Object.keys(R.auto).reduce(function(t, k){ return t + (typeof R.auto[k] === 'number' ? R.auto[k] : 0); }, 0); } catch (e) { R.auto = {}; R.auto_n = 0; } }
    if (!dry) Db.insert('PO_IMP', {at: now, by: me, file: str_(a.file).slice(0, 120), dari: dari, lama: lama ? 'Y' : '', n_file: p.total, n_masuk: R.masuk, n_baru: R.baru, n_ubah: R.ubah, n_sama: R.sama, n_cek: R.cek, n_hilang: R.hilang});
    return R;
  },
  imports: function(){
    need_('pomon'); PoMon.ensure_(); return {rows: Db.all('PO_IMP').slice().sort(function(x, y){ return String(y.at) < String(x.at) ? -1 : 1; }).slice(0, 50).map(function(r){ return {at: r.at, by: r.by, file: r.file, dari: normDate_(r.dari), lama: r.lama === 'Y', n_file: num_(r.n_file), n_masuk: num_(r.n_masuk), n_baru: num_(r.n_baru), n_ubah: num_(r.n_ubah), n_sama: num_(r.n_sama), n_cek: num_(r.n_cek), n_hilang: num_(r.n_hilang)}; })};
  },

  /* ---------- week per blok tanggal ---------- */
  /** blok tanggal: 1-10, 11-20, 21-akhir bulan. Blok tempat tanggal update jatuh = W1, W2 = blok berikutnya, dst (lintas bulan). */
  weekRange_: function(d, n){
    d = normDate_(d); n = Math.round(num_(n)); if (!d || n < 1) return null;
    var p = d.split('-'), y = +p[0], m = +p[1] - 1, dd = +p[2], b = dd <= 10 ? 0 : dd <= 20 ? 1 : 2, t = y * 36 + m * 3 + b + (n - 1), ym = Math.floor(t / 3), part = t - ym * 3, yy = Math.floor(ym / 12), mm = ym - yy * 12;
    var eom = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate(), z = function(x){ return ('0' + x).slice(-2); }, f = [1, 11, 21][part], to = [10, 20, eom][part];
    return {from: yy + '-' + z(mm + 1) + '-' + z(f), to: yy + '-' + z(mm + 1) + '-' + z(to)};
  },

  /* ---------- dokumen barang masuk ---------- */
  /** Barang untuk PO bisa datang sebagai GIR (vendor / e-commerce), IT masuk (transfer dari gudang lain, mis. WHS Jakarta), atau Return.
   *  IT keluar (from_wh = gudang ini) bukan barang masuk. IT dihitung hanya setelah diterima. */
  MASUK: ['GR', 'IT', 'RETURN'],
  masuk_: function(d){
    if (!d || d.status === 'VOID' || PoMon.MASUK.indexOf(d.type) < 0) return false;
    if (d.type !== 'IT') return true;
    return str_(d.to_wh).toUpperCase() === WH && (d.status === 'DITERIMA' || d.status === 'POSTED');
  },
  /** label jenis dokumen untuk layar dan pesan */
  jenis_: function(d){ return !d ? '' : d.type === 'GR' ? 'GIR' : d.type === 'IT' ? 'IT masuk' : d.type === 'RETURN' ? 'Return' : str_(d.type); },
  /** cari dokumen barang masuk berdasarkan nomor (yang terbaru bila nomornya dobel) */
  docMasuk_: function(docNo){
    var key = Inbound.sanitizeNo_(docNo);
    var ds = Db.where('DOC', function(d){ return PoMon.masuk_(d) && Inbound.sanitizeNo_(d.doc_no) === key; });
    ds.sort(function(x, y){ return String(y.created_at) < String(x.created_at) ? -1 : 1; });
    return ds[0] || null;
  },

  /* ---------- penerimaan (PO_RCV) ---------- */
  /** qty diterima per PO per item; GIR yang sudah di-VOID tidak dihitung */
  rcvMap_: function(){
    var rows = Db.all('PO_RCV'), st = {}, whs = {};
    rows.forEach(function(r){ if (r.doc_id) whs[r.wh || WH] = 1; });
    var live = {};   // qty GIR saat ini (ikut berubah bila isi GIR dikoreksi)
    Object.keys(whs).forEach(function(w){ try { var read = function(){ var m = {}, q = {}; Db.all('DOC').forEach(function(d){ m[d.doc_id] = d.status; }); Db.all('DOC_LINE').forEach(function(l){ var k = l.doc_id + '|' + l.item; q[k] = round_((q[k] || 0) + num_(l.qty)); }); return {m: m, q: q}; }; var x = w === WH ? read() : Wh.with(w, read); st[w] = x.m; live[w] = x.q; } catch (e) { st[w] = null; live[w] = null; } });
    var by = {}, det = {};
    rows.forEach(function(r){
      var s = st[r.wh || WH]; if (s && r.doc_id && s[r.doc_id] === 'VOID') return;
      var lq = live[r.wh || WH], k = r.doc_id + '|' + r.item, q = (s && r.doc_id && s[r.doc_id] && lq) ? (lq[k] || 0) : num_(r.qty);
      if (q !== num_(r.qty)) r = Object.assign({}, r, {qty: q, qty_awal: num_(r.qty)});
      var m = by[r.po_no] = by[r.po_no] || {}; m[r.item] = round_((m[r.item] || 0) + q); (det[r.po_no] = det[r.po_no] || []).push(r);
    });
    return {qty: by, rows: det};
  },
  /** hubungkan GIR (type GR) ke satu PO. only = daftar item (kosong = semua item GIR). Mengembalikan daftar peringatan. */
  linkDoc_: function(docNo, poNo, only, via){
    PoMon.ensure_(); poNo = PoMon.noPo_(poNo); assert_(poNo, 'No PO kosong');
    var doc = PoMon.docMasuk_(docNo); assert_(doc, 'Dokumen barang masuk ' + docNo + ' tidak ditemukan (GIR, IT masuk, atau Return di gudang ' + WH + ')');
    var q = {}; Db.where('DOC_LINE', function(l){ return l.doc_id === doc.doc_id; }).forEach(function(l){ q[l.item] = round_((q[l.item] || 0) + num_(l.qty)); });
    var items = Object.keys(q).filter(function(i){ return !only || !only.length || only.indexOf(i) >= 0; });
    var warns = [], lines = Db.where('PO_LINE', function(l){ return l.po_no === poNo; }), poQty = {}; lines.forEach(function(l){ poQty[l.item] = round_((poQty[l.item] || 0) + num_(l.qty_po)); });
    if (!lines.length) warns.push('PO ' + poNo + ' belum ada di Monitoring PO (import Excel dulu); tautan disimpan dan ikut terhitung begitu PO diimpor');
    else if (lines[0].wh && lines[0].wh !== WH) warns.push('PO ' + poNo + ' milik gudang ' + lines[0].wh + ', GIR ini di gudang ' + WH);
    var old = Db.where('PO_RCV', function(r){ return r.doc_id === doc.doc_id && items.indexOf(r.item) >= 0; }); old.forEach(function(r){ Db.remove('PO_RCV', r); });
    var cur = PoMon.rcvMap_().qty[poNo] || {}, now = nowStr_(), me = who_();
    items.forEach(function(i){
      if (lines.length && poQty[i] === undefined) warns.push(i + ' tidak ada di PO ' + poNo);
      else if (lines.length && round_((cur[i] || 0) + q[i]) > poQty[i] + 1e-9) warns.push(i + ': diterima ' + round_((cur[i] || 0) + q[i]) + ' dari PO ' + poQty[i] + ' (lebih ' + round_((cur[i] || 0) + q[i] - poQty[i]) + ')');
      Db.insert('PO_RCV', {po_no: poNo, doc_id: doc.doc_id, doc_no: doc.doc_no, item: i, qty: q[i], wh: WH, by: me, at: now, via: via || 'GIR'});
    });
    return warns;
  },
  /** Input GIR + No PO dalam satu langkah. Tanpa po_no sama persis dengan doc.save. */
  grSave: function(a){
    need_('gr'); a = a || {}; var po = PoMon.noPo_(a.po_no), args = Object.assign({}, a); delete args.po_no;
    PoMon.skipAuto_ = !!po; var res; try { res = (API['doc.save'] && API['doc.save'].fn) ? API['doc.save'].fn(args) : Docs.save(args); } finally { PoMon.skipAuto_ = false; } if (!po) return res;   // lewat jalur doc.save milik aplikasi supaya perubahan di sana ikut terbawa
    var w = PoMon.linkDoc_(a.doc_no, po, null, 'GIR'); res = res || {}; res.warns = (res.warns || []).concat(w); res.po_no = po;
    try { if (typeof PoNotif !== 'undefined') PoNotif.afterGir_(po, a.doc_no, PoMon.jenis_({type: str_(a.type) || 'GR'})); } catch (e) {}
    return res;
  },
  /** Terima IT masuk + isi No PO sekaligus (layar IT Masuk). a: {doc_no, lines:[{item,qty}], po_no?}
   *  Tanpa po_no sama persis dengan tombol Terima IT biasa. */
  itRcv: function(a){
    a = a || {}; PoMon.ensure_(); var no = PoMon.no_(a.doc_no), po = PoMon.noPo_(a.po_no);
    var key = Inbound.sanitizeNo_(no);
    var d = Db.where('DOC', function(x){ return x.type === 'IT' && x.status !== 'VOID' && Inbound.sanitizeNo_(x.doc_no) === key && str_(x.to_wh).toUpperCase() === WH; })[0];
    assert_(d, 'IT ' + no + ' tidak ditemukan di gudang ' + WH);
    var fn = API['doc.it.receive'] && API['doc.it.receive'].fn; assert_(fn, 'Fungsi Terima IT tidak tersedia di aplikasi ini');
    PoMon.skipAuto_ = !!po; var res;
    try { res = fn({doc_id: d.doc_id, lines: Array.isArray(a.lines) ? a.lines : []}); } finally { PoMon.skipAuto_ = false; }
    res = res || {};
    if (po) {
      res.warns = (res.warns || []).concat(PoMon.linkDoc_(no, po, null, 'IT'));
      res.po_no = po;
      try { if (typeof PoNotif !== 'undefined') PoNotif.afterGir_(po, no, 'IT masuk'); } catch (e) {}
    }
    return res;
  },
  /** a: {items: [{doc_no, po_no, only?: [item]}]} sambungkan dokumen masuk yang sudah ada ke PO */
  link: function(a){
    need_('gr'); PoMon.ensure_(); a = a || {}; var its = Array.isArray(a.items) ? a.items : [], ok = 0, warns = [];
    assert_(its.length, 'Tidak ada GIR yang dipilih');
    its.forEach(function(x){ var w = PoMon.linkDoc_(x.doc_no, x.po_no, x.only, 'LAMA'); ok++; w.forEach(function(t){ warns.push(x.doc_no + ': ' + t); }); });
    return {ok: ok, warns: warns.slice(0, 30)};
  },
  /** lepas tautan GIR dari PO (salah pilih). a: {doc_id, po_no?} */
  unlink: function(a){
    need_('gr'); PoMon.ensure_(); a = a || {}; var n = 0;
    Db.where('PO_RCV', function(r){ return r.doc_id === a.doc_id && (!a.po_no || r.po_no === PoMon.noPo_(a.po_no)); }).forEach(function(r){ Db.remove('PO_RCV', r); n++; });
    return {dilepas: n};
  },
  /** daftar PO terbuka gudang aktif untuk pilihan di form Input GIR */
  opts: function(){
    need_('gr'); PoMon.ensure_(); var out = [];
    PoMon.build_().forEach(function(p){ if (p.open && (!p.wh || p.wh === WH)) out.push({po_no: p.po_no, po_date: p.po_date, n_item: p.n_item, kurang: p.kurang, item: p.items.slice(0, 3).map(function(i){ return i.item; }).join(', ')}); });
    out.sort(function(x, y){ return x.po_date < y.po_date ? -1 : 1; }); return out.slice(0, 500);
  },
  /** peta doc_id -> No PO (untuk kolom Riwayat GIR), gudang aktif */
  docPo: function(){
    need_('gr'); PoMon.ensure_(); var m = {}; Db.all('PO_RCV').forEach(function(r){ if ((r.wh || WH) !== WH) return; var a = m[r.doc_id] = m[r.doc_id] || {}; a[r.po_no] = 1; if (r.doc_no) { var z = m['no:' + r.doc_no] = m['no:' + r.doc_no] || {}; z[r.po_no] = 1; } });
    var o = {}; Object.keys(m).forEach(function(k){ o[k] = Object.keys(m[k]).join(', '); }); return o;
  },
  /** saran PO untuk GIR yang belum tersambung (gudang aktif).
   *  Urutan dasar: (1) GIR Reference di file SAP, (2) item + qty sama persis dengan sisa PO, (3) semua item ada di satu PO dengan sisa cukup.
   *  PO yang sudah Closed di SAP tetap dihitung selama qty diterima di WMS belum penuh. Sisa PO dikurangi berurutan (GIR terlama dulu) supaya dua GIR tidak berebut sisa yang sama. */
  backfill: function(){
    need_('gr'); return PoMon.backfill_();
  },
  backfill_: function(only){
    PoMon.ensure_(); var pos = PoMon.build_(), dari = PoMon.dari_(), linked = {};
    Db.all('PO_RCV').forEach(function(r){ if ((r.wh || WH) === WH) linked[r.doc_id] = 1; });
    pos = pos.filter(function(p){ return !p.canceled && !p.full && p.wh === WH; });   // hanya PO dengan kode gudang SAP = gudang aktif (WBJ21 / WB11); kode lain (WBJ31, WB22, ...) gudang berbeda
    var minD = ''; pos.forEach(function(p){ if (p.po_date && (!minD || p.po_date < minD)) minD = p.po_date; }); var from = minD && minD < dari ? minD : dari;
    var docs = Db.where('DOC', function(d){ return PoMon.masuk_(d) && !linked[d.doc_id] && normDate_(d.doc_date) >= from && (!only || d.doc_id === only); });
    docs.sort(function(x, y){ return normDate_(x.doc_date) < normDate_(y.doc_date) ? -1 : 1; });
    var lines = {}; Db.all('DOC_LINE').forEach(function(l){ var x = lines[l.doc_id] = lines[l.doc_id] || {}; x[l.item] = round_((x[l.item] || 0) + num_(l.qty)); });
    var gref = {}, gpr = {}; Db.all('PO_LINE').forEach(function(l){ if (!l.gir_ref) return; String(l.gir_ref).split(/[^0-9]+/).forEach(function(t){ if (!/^\d{9}$/.test(t)) return; if (l.po_no) { var g = gref[t] = gref[t] || {}; g[l.po_no] = 1; } else if (l.pr_no) { var q = gpr[t] = gpr[t] || {}; q[l.pr_no] = 1; } }); });
    var sisa = {}; pos.forEach(function(p){ var m = sisa[p.po_no] = {}; p.items.forEach(function(i){ m[i.item] = round_((m[i.item] || 0) + i.kurang); }); });
    var take = function(po, it){ var m = sisa[po]; if (!m) return; Object.keys(it).forEach(function(k){ if (m[k] !== undefined) m[k] = round_(Math.max(m[k] - it[k], 0)); }); };
    var out = [];
    docs.forEach(function(d){
      var it = lines[d.doc_id] || {}, keys = Object.keys(it), dd = normDate_(d.doc_date), dn = Inbound.sanitizeNo_(d.doc_no), hard = Object.keys(gref[dn] || {}), prs = Object.keys(gpr[dn] || {}),
          row = {doc_id: d.doc_id, doc_no: d.doc_no, type: d.type, jenis: PoMon.jenis_(d), asal: d.type === 'IT' ? str_(d.from_wh) : '', date: dd, party: d.party || '', n_item: keys.length, qty: round_(keys.reduce(function(s, k){ return s + it[k]; }, 0)), items: keys.slice(0, 4), opsi: [], po_no: '', dasar: '', st: 'TANPA'};
      if (hard.length === 1) { row.po_no = hard[0]; row.opsi = hard; row.dasar = 'File SAP (GIR Reference)'; row.st = 'YAKIN'; take(hard[0], it); out.push(row); return; }
      var exact = [], full = [], part = [];
      if (keys.length) pos.forEach(function(p){
        var m = sisa[p.po_no]; if (!m || (p.po_date && p.po_date > dd) || (p.po_date && daysBetween_(p.po_date, dd) > 180)) return;
        var have = keys.filter(function(k){ return m[k] !== undefined; }); if (!have.length) return;
        if (have.length < keys.length) { part.push(p); return; }
        if (!keys.every(function(k){ return m[k] + 1e-9 >= it[k]; })) { part.push(p); return; }
        full.push(p); if (keys.every(function(k){ return Math.abs(m[k] - it[k]) < 1e-9; }) && Object.keys(m).every(function(k){ return it[k] !== undefined || m[k] < 1e-9; })) exact.push(p);
      });
      var pick = null;
      if (exact.length === 1) { pick = exact[0]; row.dasar = 'Item dan qty sama persis dengan sisa PO'; }
      else if (!exact.length && full.length === 1) { pick = full[0]; row.dasar = 'Semua item ada di PO ini, sisa qty cukup'; }
      if (pick && d.type === 'RETURN') { row.opsi = [pick.po_no]; row.dasar = 'Mirip PO ' + pick.po_no + ', tapi Return perlu dicek manual'; row.st = 'PILIH'; }   // barang kembali dari customer jarang memenuhi PO
      else if (pick) { row.po_no = pick.po_no; row.opsi = [pick.po_no]; row.st = 'YAKIN'; if (pick.sap_closed) row.dasar += ' · PO sudah Closed di SAP'; take(pick.po_no, it); }
      else if (exact.length || full.length) { row.opsi = (exact.length ? exact : full).slice(0, 8).map(function(p){ return p.po_no; }); row.dasar = 'Cocok dengan ' + (exact.length || full.length) + ' PO, pilih salah satu'; row.st = 'PILIH'; }
      else if (part.length) { row.opsi = part.slice(0, 8).map(function(p){ return p.po_no; }); row.dasar = 'Hanya sebagian item / qty cocok'; row.st = 'PILIH'; }
      else if (prs.length) { row.st = 'PR'; row.dasar = 'Menurut SAP, GIR ini memenuhi PR ' + prs.join(', ') + ' (tanpa PO)'; }
      out.push(row);
    });
    var ord = {YAKIN: 0, PILIH: 1, TANPA: 2, PR: 3}; out.sort(function(x, y){ return ord[x.st] - ord[y.st] || (x.date < y.date ? 1 : -1); });
    return {rows: out.slice(0, 300), total: out.length, ringkas: {yakin: out.filter(function(r){ return r.st === 'YAKIN'; }).length, pilih: out.filter(function(r){ return r.st === 'PILIH'; }).length, tanpa: out.filter(function(r){ return r.st === 'TANPA'; }).length, pr: out.filter(function(r){ return r.st === 'PR'; }).length}, dari: from};
  },
  /** sambungkan semua GIR berstatus YAKIN sekaligus (gudang aktif) */
  autoLink: function(){
    need_('gr'); return PoMon.autoLink_();
  },
  autoLink_: function(){
    var r = PoMon.backfill_(), ok = 0, warns = [];
    r.rows.forEach(function(x){ if (x.st !== 'YAKIN' || !x.po_no) return; PoMon.linkDoc_(x.doc_no, x.po_no, null, 'AUTO_IMP').forEach(function(t){ warns.push(x.doc_no + ': ' + t); }); ok++; });
    return {ok: ok, warns: warns.slice(0, 30), sisa_pilih: r.ringkas.pilih, sisa_tanpa: r.ringkas.tanpa};
  },

  /** GIR baru disimpan tanpa No PO: sambungkan otomatis bila cocok pasti dengan satu PO (status YAKIN). Mengembalikan No PO atau ''. */
  autoOne_: function(docNo){
    var d = PoMon.docMasuk_(docNo);
    if (!d) return ''; var r = PoMon.backfill_(d.doc_id).rows[0]; if (!r || r.st !== 'YAKIN' || !r.po_no) return '';
    PoMon.linkDoc_(d.doc_no, r.po_no, null, 'AUTO');
    try { if (typeof PoNotif !== 'undefined') PoNotif.afterGir_(r.po_no, d.doc_no, PoMon.jenis_(d)); } catch (e) {}
    return r.po_no;
  },
  /** gudang yang GIR lamanya disambung otomatis setelah impor Excel */
  AUTO_WH: ['WBJ21', 'WB11'],
  /** sambung otomatis (hanya status YAKIN) di semua gudang AUTO_WH yang ada di aplikasi. Hasil {WBJ21: n, WB11: n}. */
  autoAll_: function(){
    var out = {};
    PoMon.AUTO_WH.forEach(function(w){
      try { if (w !== WH && !(typeof Wh !== 'undefined' && Wh.get_ && Wh.get_(w))) return; out[w] = PoMon.inWh_(w, function(){ return PoMon.autoLink_().ok; }); } catch (e) { out[w] = 'gagal: ' + (e && e.message ? e.message : e); }
    });
    return out;
  },

  /* ---------- sambungan ke tracking SO / DO (Tracking Resi) ---------- */
  /** gudang WMS tempat SO dicari: gudang PO bila ada di aplikasi, lalu tebakan dari awalan No SO, lalu gudang aktif */
  SO_WH: {'263': 'WBJ21', '262': 'WB11'},
  whCands_: function(so, wh){
    var c = [], add = function(w){ w = String(w || '').toUpperCase(); if (w && c.indexOf(w) < 0) { try { if (w === WH || (typeof Wh !== 'undefined' && Wh.get_ && Wh.get_(w))) c.push(w); } catch (e) {} } };
    add(wh); add(PoMon.SO_WH[String(so).slice(0, 3)]); add(WH); return c;
  },
  inWh_: function(w, fn){ return w === WH ? fn() : Wh.with(w, fn); },
  /** posisi pengiriman customer untuk satu No SO: [{wh, kind, doc_id, doc_no, so_no, pos, label, steps}] (maks 3 DO) */
  trk_: function(so, wh){
    so = PoMon.no_(so); if (!so || typeof Resi === 'undefined') return [];
    var cands = PoMon.whCands_(so, wh);
    for (var i = 0; i < cands.length; i++) {
      var w = cands[i], res = null;
      try {
        res = PoMon.inWh_(w, function(){
          var dos = Db.where('DOC', function(d){ return (d.type === 'DO' || d.type === 'IT') && d.status !== 'VOID' && String(d.so_no || d.so_ref || '') === so && !(d.type === 'IT' && str_(d.to_wh).toUpperCase() === WH); }).sort(function(x, y){ return String(x.created_at) < String(y.created_at) ? -1 : 1; });
          var pick = function(det){ return {wh: w, kind: det.kind, doc_id: det.head.doc_id || '', doc_no: det.head.doc_no || '', so_no: det.head.so_no || so, pos: det.pos, label: det.label, qty: det.head.qty, status: det.head.status,
            steps: det.steps.map(function(s){ return {key: s.key, label: s.label, at: s.at ? String(s.at) : '', by: s.by || '', note: s.note || '', done: !!s.done, skipped: !!s.skipped}; })}; };
          if (dos.length) return dos.slice(0, 3).map(function(d){
            if (d.type !== 'IT') return pick(Resi.detail({doc_id: d.doc_id}));
            var tiba = d.status === 'DITERIMA', st = [{key: 'SO', label: 'SO diterima', at: '', by: '', note: '', done: true, skipped: false},
              {key: 'IT', label: 'Transfer ke gudang ' + str_(d.to_wh), at: String(d.sent_at || d.created_at || d.doc_date || ''), by: '', note: 'IT ' + d.doc_no, done: true, skipped: false},
              {key: 'TERIMA', label: 'Diterima gudang ' + str_(d.to_wh), at: String(d.received_at || ''), by: '', note: tiba ? '' : 'menunggu', done: tiba, skipped: false}];
            return {wh: w, kind: 'IT', doc_id: d.doc_id, doc_no: d.doc_no, so_no: so, pos: tiba ? 2 : 1, label: tiba ? 'Diterima gudang ' + str_(d.to_wh) : 'Transfer ke gudang ' + str_(d.to_wh), qty: num_(d.total_qty), status: d.status, steps: st};
          });
          var c0 = null; try { c0 = So.calc()[so]; } catch (e) {}
          return c0 ? [pick(Resi.soOnly_(c0))] : null;
        });
      } catch (e) { res = null; }
      if (res && res.length) return res;
    }
    return [];
  },
  /** PO beli dan PR untuk satu No SO (dipakai di Tracking Resi) */
  forSo_: function(so){
    so = PoMon.no_(so); if (!so) return null;
    var lines = Db.where('PO_LINE', function(l){ return PoMon.no_(l.so_no) === so && l.canceled !== 'Y'; }); if (!lines.length) return null;
    var poNos = {}; lines.forEach(function(l){ if (l.po_no) poNos[l.po_no] = 1; });
    var pos = Object.keys(poNos).length ? PoMon.build_().filter(function(p){ return poNos[p.po_no]; }) : [];
    var prs = {}; lines.forEach(function(l){ if (l.po_no) return; var x = prs[l.pr_no] = prs[l.pr_no] || {pr_no: l.pr_no, pr_date: normDate_(l.pr_date), n_item: 0, gir: '', status: l.pr_status}; x.n_item++; if (l.gir_ref) x.gir = String(l.gir_ref); });
    return {po: pos.map(function(p){
      var steps = PoMon.STAGE.map(function(lb, i){ return {label: lb, done: i + 1 < p.stage || (p.stage === 7 && i === 6), now: i + 1 === p.stage && p.stage < 7}; });
      steps[0].at = normDate_(lines.filter(function(l){ return l.po_no === p.po_no; })[0].pr_date); steps[1].at = p.po_date;
      if (p.upd) steps[2].info = p.upd.label + (p.upd.week ? ' · W' + p.upd.week + ' (' + p.upd.est_from + ' s/d ' + p.upd.est_to + ')' : '');
      steps[5].info = p.rcv ? p.rcv + ' dari ' + p.qty : (p.sap_closed ? 'Closed di SAP, GIR belum disambung' : ''); if (p.sap_closed && !p.rcv) { steps[5].done = false; steps[5].skipped = true; }
      return {po_no: p.po_no, pr_no: p.pr_no, po_date: p.po_date, wh: p.wh, stage: p.stage, label: p.full ? 'Diterima penuh' : p.sap_closed ? 'Closed di SAP' : p.canceled ? 'Dibatalkan' : PoMon.STAGE[Math.min(p.stage, 7) - 1], qty: p.qty, rcv: p.rcv, full: p.full, sap_closed: p.sap_closed, items: p.items.slice(0, 30).map(function(i){ return {item: i.item, name: i.name, qty: i.qty, rcv: i.rcv, uom: i.uom}; }), steps: steps};
    }), pr: Object.keys(prs).map(function(k){ return prs[k]; })};
  },

  /** umur data impor terakhir (dipakai label "data per ..." dan pengingat WA) */
  imporInfo_: function(){
    var last = null; Db.all('PO_IMP').forEach(function(r){ if (!last || String(r.at) > String(last.at)) last = r; });
    if (!last) return {at: '', by: '', umur: null, file: ''};
    var hari = daysBetween_(String(last.at).slice(0, 10), todayStr_());
    return {at: last.at, by: last.by, file: str_(last.file), umur: hari};
  },

  /* ---------- isian purchasing ---------- */
  /** a: {po_no, upd_date, status, week?, resi?, note?} */
  upd: function(a){
    need_('poupd'); PoMon.ensure_(); a = a || {}; var po = PoMon.noPo_(a.po_no); assert_(po, 'No PO kosong');
    assert_(Db.where('PO_LINE', function(l){ return l.po_no === po; }).length, 'PO ' + po + ' tidak ditemukan');
    var st = str_(a.status).toUpperCase(); assert_(PoMon.ST[st], 'Pilih status'); var d = normDate_(a.upd_date) || todayStr_(); assert_(d <= addDays_(todayStr_(), 1), 'Tanggal update tidak boleh di masa depan');
    var wk = a.week === '' || a.week === null || a.week === undefined ? 0 : Math.round(num_(a.week)); assert_(wk >= 0 && wk <= 20, 'Week 1-20');
    var r = wk ? PoMon.weekRange_(d, wk) : null;
    var src = str_(a.sumber).toUpperCase(); assert_(!src || PoMon.SRC[src], 'Sumber PO tidak dikenal');
    if (src === 'WH') {
      var asal = str_(a.src_wh || a.toko).toUpperCase(); assert_(asal, 'Sumber Gudang lain: pilih gudang asalnya');
      assert_(PoMon.whs_().some(function(w){ return w.code === asal; }), 'Gudang asal ' + asal + ' tidak dikenal');
      var poWh = (Db.where('PO_LINE', function(l){ return l.po_no === po; })[0] || {}).wh;
      assert_(!poWh || asal !== String(poWh).toUpperCase(), 'Gudang asal tidak boleh sama dengan gudang PO (' + poWh + ')');
      a.toko = asal;
    }
    if (src && PoMon.ST_SRC[src] && PoMon.ST_SRC[src].indexOf(st) < 0) assert_(false, 'Status "' + PoMon.ST[st] + '" tidak dipakai untuk sumber ' + PoMon.SRC[src]);
    var resi = str_(a.resi).slice(0, 40), now = nowStr_(), me = who_();
    if (st === 'DIKIRIM') assert_(resi || str_(a.gir_jkt) || src === 'JKT', 'Status Dikirim: isi No resi (atau No GI / IT dari gudang asal)');
    if (st === 'TERTUNDA') assert_(str_(a.kendala), 'Status Tertunda: pilih alasan kendala');
    var row = Db.insert('PO_UPD', {po_no: po, upd_date: d, status: st, week: wk || '', est_from: r ? r.from : '', est_to: r ? r.to : '', resi: resi, note: str_(a.note).slice(0, 300), by: me, at: now});
    var uid = row && row.upd_id, eta = normDate_(a.eta);
    var ship = {upd_id: uid, po_no: po, sumber: src, eta: eta, carrier: str_(a.carrier).slice(0, 60), resi: resi, koli: round_(num_(a.koli)), berat: round_(num_(a.berat)),
      order_no: str_(a.order_no).slice(0, 60), toko: str_(a.toko).slice(0, 60), gir_jkt: PoMon.no_(a.gir_jkt).slice(0, 40), kendala: str_(a.kendala).slice(0, 80), lampiran: str_(a.lampiran).slice(0, 300), inb_no: '', by: me, at: now};
    var adaShip = src || eta || ship.carrier || ship.koli || ship.berat || ship.order_no || ship.toko || ship.gir_jkt || ship.kendala || ship.lampiran;
    var shipRow = adaShip ? Db.insert('PO_SHIP', ship) : null;
    /* qty dikirim per item + keputusan sisa */
    var poQty = {}; Db.where('PO_LINE', function(l){ return l.po_no === po; }).forEach(function(l){ poQty[l.item] = round_((poQty[l.item] || 0) + num_(l.qty_po)); });
    var nSisa = 0, kirim = [];
    (Array.isArray(a.items) ? a.items : []).forEach(function(it){
      var item = str_(it.item); if (!item || poQty[item] === undefined) return;
      var qk = round_(num_(it.qty_kirim)), sisaQ = round_(Math.max(poQty[item] - qk, 0)), aksi = str_(it.aksi).toUpperCase();
      if (!qk && !aksi) return;
      assert_(qk <= poQty[item] + 1e-9, item + ': qty dikirim ' + qk + ' lebih besar dari qty PO ' + poQty[item]);
      if (aksi && ['SUSUL', 'BATAL'].indexOf(aksi) < 0) assert_(false, 'Keputusan sisa harus SUSUL atau BATAL');
      if (aksi === 'BATAL') assert_(str_(it.alasan), item + ': sisa dibatalkan wajib diisi alasan');
      var wkI = it.week ? Math.round(num_(it.week)) : 0, rI = wkI ? PoMon.weekRange_(d, wkI) : null;
      Db.where('PO_SISA', function(z){ return z.po_no === po && z.item === item; }).forEach(function(z){ Db.remove('PO_SISA', z); });
      Db.insert('PO_SISA', {po_no: po, item: item, upd_id: uid, qty_kirim: qk, sisa: sisaQ, aksi: aksi, week: wkI || '', est_from: rI ? rI.from : '', est_to: rI ? rI.to : '', alasan: str_(it.alasan).slice(0, 120), by: me, at: now});
      nSisa++; if (qk > 0) kirim.push({item: item, qty: qk});
    });
    /* draft Inbound di gudang tujuan (bila diminta dan statusnya Dikirim) */
    var inb = '';
    if (bool_(a.inbound) && st === 'DIKIRIM' && typeof PoNotif !== 'undefined') {
      try { inb = PoNotif.inbound_(po, {sumber: src, carrier: ship.carrier, resi: resi, koli: ship.koli, eta: eta, note: str_(a.note), gir_jkt: ship.gir_jkt, toko: ship.toko, items: kirim}) || ''; } catch (e) { inb = ''; }
      if (inb && shipRow) Db.update('PO_SHIP', shipRow, {inb_no: inb});
    }
    return {ok: true, est_from: r ? r.from : '', est_to: r ? r.to : '', upd_id: uid, n_sisa: nSisa, inbound: inb};
  },

  /* ---------- hitung status semua PO ---------- */
  build_: function(){
    var today = todayStr_(), sla = PoMon.sla_(), lines = {}, ups = {}, rc = PoMon.rcvMap_();
    Db.all('PO_LINE').forEach(function(l){ if (l.po_no) (lines[l.po_no] = lines[l.po_no] || []).push(l); });
    Db.all('PO_UPD').forEach(function(u){ (ups[u.po_no] = ups[u.po_no] || []).push(u); });
    var ship = {}, sisa = {};
    Db.all('PO_SHIP').forEach(function(x){ var a = ship[x.po_no] = ship[x.po_no] || []; a.push(x); });
    Db.all('PO_SISA').forEach(function(x){ var a = sisa[x.po_no] = sisa[x.po_no] || []; a.push(x); });
    var out = [];
    Object.keys(lines).forEach(function(no){
      var ls = lines[no], it = {}, order = [];
      ls.forEach(function(l){ var x = it[l.item]; if (!x) { x = it[l.item] = {item: l.item, name: l.name, uom: l.uom, qty: 0, rcv: 0, kurang: 0}; order.push(l.item); } x.qty = round_(x.qty + num_(l.qty_po)); });
      var got = rc.qty[no] || {}, items = order.map(function(k){ var x = it[k]; x.rcv = round_(got[k] || 0); x.kurang = round_(Math.max(x.qty - x.rcv, 0)); x.full = x.qty > 0 && x.rcv + 1e-9 >= x.qty; return x; });
      var qty = round_(items.reduce(function(s, x){ return s + x.qty; }, 0)), rcv = round_(items.reduce(function(s, x){ return s + Math.min(x.rcv, x.qty); }, 0)), full = items.length > 0 && items.every(function(x){ return x.full; });
      var us = (ups[no] || []).slice().sort(function(x, y){ return (String(y.upd_date) + String(y.at)) < (String(x.upd_date) + String(x.at)) ? -1 : 1; }), last = us[0] || null;
      var canceled = ls.every(function(l){ return l.canceled === 'Y'; }) || (last && last.status === 'BATAL');
      var sapClosed = ls.every(function(l){ return l.po_status === 'C' || l.canceled === 'Y'; });
      var date = normDate_(ls[0].po_date), umur = date ? Math.max(daysBetween_(date, today), 0) : 0;
      var open = !full && !canceled && !sapClosed, stage = 2;
      if (last) stage = Math.max(stage, PoMon.ST_TRANSIT.indexOf(last.status) >= 0 ? 4 : last.status === 'DIKIRIM' ? 5 : 3); else stage = 3;
      if (rcv > 0) stage = Math.max(stage, 6); if (full || (sapClosed && !canceled)) stage = 7;
      var est_to = last && last.est_to ? normDate_(last.est_to) : '', lewat = open && !!est_to && today > est_to, mapW = {};
      var sh = (ship[no] || []).slice().sort(function(x, y){ return String(y.at) < String(x.at) ? -1 : 1; }), sh0 = sh[0] || null;
      var ss = (sisa[no] || []), putus = {}; ss.forEach(function(x){ if (x.aksi) putus[x.item] = x.aksi; });
      var kurangItem = items.filter(function(x){ return x.kurang > 0 && x.rcv > 0; });
      var belumPutus = open && kurangItem.length > 0 && kurangItem.some(function(x){ return !putus[x.item]; });
      var batalSisa = ss.filter(function(x){ return x.aksi === 'BATAL'; }).length;
      out.push({po_no: no, po_date: date, wh: ls[0].wh || '', pr_no: ls[0].pr_no, so_no: ls[0].so_no, customer: ls[0].customer, sap_by: ls[0].sap_by, umur: umur, open: open, full: full, canceled: !!canceled, sap_closed: sapClosed && !full, stage: stage,
        urgent: open && umur > sla, belum: open && !last, kurang_alert: open && rcv > 0 && !full, lewat: lewat, miss: ls.every(function(l){ return l.miss === 'Y'; }),
        n_item: items.length, qty: qty, rcv: rcv, kurang: round_(qty - rcv), pct: qty ? Math.min(100, Math.round(rcv / qty * 100)) : 0, items: items,
        sumber: sh0 ? str_(sh0.sumber) : '', sumber_label: PoMon.srcLabel_(sh0), src_wh: sh0 && str_(sh0.sumber).toUpperCase() === 'WH' ? str_(sh0.toko).toUpperCase() : (sh0 && str_(sh0.sumber).toUpperCase() === 'JKT' ? 'JKT' : ''),
        eta: sh0 ? normDate_(sh0.eta) : '', resi_no: sh0 ? str_(sh0.resi) : '',
        belum_putus: belumPutus, n_sisa_batal: batalSisa, _ship: sh, _sisa: ss,
        upd: last ? {upd_date: normDate_(last.upd_date), status: last.status, label: PoMon.ST[last.status] || last.status, week: last.week ? num_(last.week) : 0, est_from: normDate_(last.est_from), est_to: est_to, resi: last.resi || '', note: last.note || '', by: last.by} : null, n_upd: us.length, _ups: us});
    });
    return out;
  },
  row_: function(p){ var o = Object.assign({}, p); delete o.items; delete o._ups; delete o._ship; delete o._sisa; return o; },
  /** a: {mode: 'buka'|'urgent'|'kurang'|'lewat'|'belum'|'selesai'|'pr'|'all', wh, q} */
  list: function(a){
    need_('pomon'); PoMon.ensure_(); a = a || {}; var mode = ['buka', 'urgent', 'kurang', 'putus', 'lewat', 'belum', 'selesai', 'pr', 'all'].indexOf(a.mode) >= 0 ? a.mode : 'buka', wh = str_(a.wh).toUpperCase(), q = str_(a.q).toLowerCase();
    var all = PoMon.build_(), perWh = {}; all.forEach(function(p){ if (p.open) perWh[p.wh || '-'] = (perWh[p.wh || '-'] || 0) + 1; });
    var pool = all.filter(function(p){ return !wh || p.wh === wh; });
    var K = {buka: 0, urgent: 0, belum: 0, kurang: 0, putus: 0, lewat: 0, full: 0, selesai: 0};
    pool.forEach(function(p){ if (p.open) { K.buka++; if (p.urgent) K.urgent++; if (p.belum) K.belum++; if (p.kurang_alert) K.kurang++; if (p.belum_putus) K.putus++; if (p.lewat) K.lewat++; } else K.selesai++; if (p.full) K.full++; });
    var res = {sla: PoMon.sla_(), today: todayStr_(), dari: PoMon.dari_(), mode: mode, wh: wh, per_wh: perWh, ringkas: K, st: PoMon.ST, stage: PoMon.STAGE, can_upd: can_('poupd'), can_import: can_('poimport'), can_gr: can_('gr'), src: PoMon.SRC, impor: PoMon.imporInfo_()};
    if (mode === 'pr') {   // PR yang masih Open dan belum jadi PO
      var prs = {}; Db.all('PO_LINE').forEach(function(l){ if (l.po_no || l.pr_status !== 'O' || l.canceled === 'Y' || (wh && l.wh !== wh)) return; var x = prs[l.pr_no] = prs[l.pr_no] || {pr_no: l.pr_no, pr_date: normDate_(l.pr_date), wh: l.wh, remark: l.pr_remark, so_no: l.so_no, customer: l.customer, sap_by: l.sap_by, n_item: 0, qty: 0, items: []}; x.n_item++; x.qty = round_(x.qty + num_(l.qty_pr)); if (x.items.length < 3) x.items.push(l.item); });
      var rows = Object.keys(prs).map(function(k){ var x = prs[k]; x.umur = x.pr_date ? Math.max(daysBetween_(x.pr_date, res.today), 0) : 0; return x; }).filter(function(x){ return !q || [x.pr_no, x.remark, x.customer, x.so_no, x.items.join(' ')].join(' ').toLowerCase().indexOf(q) >= 0; }).sort(function(x, y){ return y.umur - x.umur; });
      res.pr = rows.slice(0, 300); res.total = rows.length; res.rows = []; return res;
    }
    /* historis: PO yang sudah selesai / ditutup / batal dan aktivitas terakhirnya lebih lama dari PO_HIST_HARI (bawaan 14 hari).
       Tampilan harian hanya PO open (+ yang baru selesai); sisanya hanya di mode Historis. */
    var histH = Math.max(Math.round(Cfg.num('PO_HIST_HARI') || 14), 0), batas = addDays_(res.today, -histH), rcm = {};
    try { rcm = PoMon.rcvMap_().rows || {}; } catch (e) {}
    var lastAt = function(p){ var t = String(p.po_date || ''); (p._ups || []).forEach(function(u){ var x = String(u.at || u.upd_date || '').slice(0, 10); if (x > t) t = x; }); (rcm[p.po_no] || []).forEach(function(r){ var x = String(r.at || '').slice(0, 10); if (x > t) t = x; }); return t; };
    var isHist = function(p){ return !p.open && lastAt(p) < batas; };
    K.historis = pool.filter(isHist).length; K.selesai_baru = K.selesai - K.historis; res.hist_hari = histH;
    var rows2 = pool.filter(function(p){
      if (mode === 'all' && isHist(p)) return false;
      if (!(mode === 'all' || (mode === 'buka' && p.open) || (mode === 'urgent' && p.urgent) || (mode === 'kurang' && p.kurang_alert) || (mode === 'putus' && p.belum_putus) || (mode === 'lewat' && p.lewat) || (mode === 'belum' && p.belum) || (mode === 'selesai' && !p.open))) return false;
      return !q || [p.po_no, p.pr_no, p.so_no, p.customer, p.items.map(function(i){ return i.item + ' ' + i.name; }).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    if (mode === 'selesai') { rows2.forEach(function(p){ p._last = lastAt(p); }); rows2.sort(function(x, y){ return x._last < y._last ? 1 : x._last > y._last ? -1 : 0; }); }
    else rows2.sort(function(x, y){ return (y.kurang_alert ? 1 : 0) - (x.kurang_alert ? 1 : 0) || (y.urgent ? 1 : 0) - (x.urgent ? 1 : 0) || y.umur - x.umur; });
    res.rows = rows2.slice(0, 400).map(function(p){ var o = PoMon.row_(p); o.item1 = p.items[0] ? p.items[0].item : ''; o.name1 = p.items[0] ? p.items[0].name : ''; return o; }); res.total = rows2.length; return res;
  },
  /** a: {po_no} rincian item + tracking + riwayat purchasing + penerimaan */
  detail: function(a){
    need_('pomon'); PoMon.ensure_(); var no = PoMon.noPo_((a || {}).po_no), p = PoMon.build_().filter(function(x){ return x.po_no === no; })[0]; assert_(p, 'PO ' + no + ' tidak ditemukan');
    var rc = (PoMon.rcvMap_().rows[no] || []).slice().sort(function(x, y){ return String(x.at) < String(y.at) ? -1 : 1; }), first = function(f){ var z = p._ups.slice().reverse().filter(f)[0]; return z ? normDate_(z.upd_date) : ''; };
    var lines = Db.where('PO_LINE', function(l){ return l.po_no === no; }), l0 = lines[0] || {}, vend = first(function(u){ return u.status === 'MENUNGGU' || u.status === 'PRODUKSI' || u.status === 'TERTUNDA'; });
    var lastV = p._ups.filter(function(u){ return u.status === 'MENUNGGU' || u.status === 'PRODUKSI' || u.status === 'TERTUNDA'; })[0], kirim = p._ups.slice().reverse().filter(function(u){ return u.status === 'DIKIRIM'; })[0];
    var steps = [
      {label: PoMon.STAGE[0], at: normDate_(l0.pr_date), info: l0.sap_by || ''},
      {label: PoMon.STAGE[1], at: p.po_date, info: 'jam SLA mulai'},
      {label: PoMon.STAGE[2], at: vend || p.po_date, info: lastV ? (PoMon.ST[lastV.status] + (lastV.week ? ' · W' + lastV.week : '')) : 'belum ada update purchasing'},
      {label: PoMon.STAGE[3], at: first(function(u){ return PoMon.ST_TRANSIT.indexOf(u.status) >= 0; }), info: p.sumber_label && (p.sumber === 'WH' || p.sumber === 'JKT') ? p.sumber_label : ''},
      {label: PoMon.STAGE[4], at: kirim ? normDate_(kirim.upd_date) : '', info: kirim && kirim.resi ? 'resi ' + kirim.resi : ''},
      {label: PoMon.STAGE[5], at: rc[0] ? String(rc[0].at).slice(0, 10) : '', info: rc.length ? p.rcv + ' dari ' + p.qty : (p.sap_closed ? 'GIR belum disambung ke PO ini' : '')},
      {label: PoMon.STAGE[6], at: p.full ? String(rc[rc.length - 1].at).slice(0, 10) : '', info: p.full ? '' : (p.sap_closed ? 'ditutup di SAP' : 'menunggu ' + p.kurang)}
    ];
    steps.forEach(function(s, i){ s.done = i + 1 < p.stage || (p.stage === 7 && i === 6); s.now = i + 1 === p.stage && p.stage < 7; });
    var o = PoMon.row_(p); o.items = p.items; o.steps = steps; o.wh_now = WH;
    o.upds = p._ups.map(function(u){ return {upd_id: u.upd_id, upd_date: normDate_(u.upd_date), status: u.status, label: PoMon.ST[u.status] || u.status, week: u.week ? num_(u.week) : 0, est_from: normDate_(u.est_from), est_to: normDate_(u.est_to), resi: u.resi || '', note: u.note || '', by: u.by, at: u.at}; });
    o.rcv = rc.map(function(r){ var dd = null; try { dd = Db.get('DOC', r.doc_id); } catch (e) {} return {doc_id: r.doc_id, doc_no: r.doc_no, item: r.item, qty: num_(r.qty), at: r.at, by: r.by, via: r.via, wh: r.wh, jenis: PoMon.jenis_(dd) || 'GIR'}; });
    o.ship = p._ship.map(function(x){ return {at: x.at, by: x.by, sumber: str_(x.sumber), sumber_label: PoMon.srcLabel_(x), src_wh: str_(x.sumber).toUpperCase() === 'WH' ? str_(x.toko).toUpperCase() : '', eta: normDate_(x.eta), carrier: str_(x.carrier), resi: str_(x.resi), koli: num_(x.koli), berat: num_(x.berat), order_no: str_(x.order_no), toko: str_(x.toko), gir_jkt: str_(x.gir_jkt), kendala: str_(x.kendala), inb_no: str_(x.inb_no)}; });
    o.sisa = p._sisa.map(function(x){ return {item: x.item, qty_kirim: num_(x.qty_kirim), sisa: num_(x.sisa), aksi: str_(x.aksi), week: x.week ? num_(x.week) : 0, est_from: normDate_(x.est_from), est_to: normDate_(x.est_to), alasan: str_(x.alasan), by: x.by, at: x.at}; });
    o.src = PoMon.SRC; o.st_src = PoMon.ST_SRC; o.kendala_opt = PoMon.KENDALA; o.whs = PoMon.whs_();
    o.trk = []; try { o.trk = PoMon.trk_(p.so_no, p.wh); } catch (e) {} o.can_trk = can_('salestrack');
    o.sla = PoMon.sla_(); o.pr_remark = l0.pr_remark || ''; o.gir_ref = l0.gir_ref || ''; o.can_upd = can_('poupd'); o.can_gr = can_('gr'); o.st = PoMon.ST; return o;
  }
};

/** ===== Pendaftaran mandiri =====
 *  Modul ini mendaftarkan dirinya sendiri (tabel, ID, role, perm, API) saat file dimuat, jadi Config.gs / Api.gs / Pengaturan.gs TIDAK perlu diubah.
 *  Syarat: PoMon.gs berada DI BAWAH Config.gs, Api.gs dan Pengaturan.gs di daftar file Apps Script (default file baru ada di paling bawah).
 *  Aman dijalankan berulang (idempoten) dan tidak menimpa apa pun yang sudah ada. */
(function(){
  var T = {
    PO_LINE: ['POL', 6, 'line_id', 'line_id:id, key:text*, po_no:text, item:text*, nth:num, sheet:text, po_date:date, pr_no:text, pr_date:date, pr_remark:text, so_no:text, customer:text, wh:text, name:text, uom:text, qty_pr:num, qty_po:num, po_status:text, pr_status:text, canceled:text, gir_ref:text, exec:text, sap_by:text, miss:text, first_at:datetime, updated_at:datetime, updated_by:text'],
    PO_UPD:  ['POU', 6, 'upd_id', 'upd_id:id, po_no:text*, upd_date:date*, status:text*, week:text, est_from:date, est_to:date, resi:text, note:text, by:text, at:datetime'],
    PO_RCV:  ['POR', 6, 'rcv_id', 'rcv_id:id, po_no:text*, doc_id:text, doc_no:text, item:text*, qty:num, wh:text, by:text, at:datetime, via:text'],
    PO_IMP:  ['POI', 4, 'imp_id', 'imp_id:id, at:datetime, by:text, file:text, dari:date, lama:text, n_file:num, n_masuk:num, n_baru:num, n_ubah:num, n_sama:num, n_cek:num, n_hilang:num'],
    PO_SHIP: ['POS', 6, 'ship_id', 'ship_id:id, upd_id:text, po_no:text*, sumber:text, eta:date, carrier:text, resi:text, koli:num, berat:num, order_no:text, toko:text, gir_jkt:text, kendala:text, lampiran:text, inb_no:text, by:text, at:datetime'],
    PO_SISA: ['POX', 6, 'sisa_id', 'sisa_id:id, po_no:text*, item:text*, upd_id:text, qty_kirim:num, sisa:num, aksi:text, week:text, est_from:date, est_to:date, alasan:text, by:text, at:datetime'],
    PO_NOTIF: ['PON', 6, 'nt_id', 'nt_id:id, key:text*, po_no:text, doc:text, kind:text, wh:text, at:datetime']
  };
  function has_(a, x){ return a.indexOf(x) >= 0; }
  function col_(sp){
    var s = sp.trim(), req = false;
    if (s.charAt(s.length - 1) === '*') { req = true; s = s.slice(0, -1); }
    var i = s.indexOf(':'), c = {name: s.slice(0, i), req: req}, t = s.slice(i + 1), m = t.match(/^enum\((.*)\)$/);
    if (m) { c.type = 'enum'; c.values = m[1].split('|'); } else c.type = t;
    return c;
  }
  Object.keys(T).forEach(function(n){
    var d = T[n];
    if (!has_(HUB_TABLES, n)) HUB_TABLES.push(n);
    if (!ID_FORMAT[n]) ID_FORMAT[n] = [d[0], d[1]];
    if (!TABLE_DEFS.some(function(x){ return x[0] === n; })) TABLE_DEFS.push([n, d[2], d[3]]);
    if (!SCHEMA[n]) {
      var cols = d[3].split(',').map(col_);
      SCHEMA[n] = {name: n, pk: d[2], cols: cols, colNames: cols.map(function(c){ return c.name; }), colMap: cols.reduce(function(a, c){ a[c.name] = c; return a; }, {})};
    }
  });
  // role baru di kolom USER.role (validasi enum)
  try { var rc = SCHEMA.USER.colMap.role; ['PURCHASING', 'MANAGER_SALES'].forEach(function(r){ if (!has_(rc.values, r)) rc.values.push(r); }); } catch (e) {}
  // perm per role (hanya menambah)
  function can_add(role, perms){ ROLE_CAN[role] = ROLE_CAN[role] || ['read', 'salestrack']; perms.forEach(function(p){ if (!has_(ROLE_CAN[role], p)) ROLE_CAN[role].push(p); }); }
  can_add('MANAGER', ['pomon', 'poimport', 'poupd']);
  ['KOORDINATOR', 'ADMIN_WH', 'SALES_ADMIN'].forEach(function(r){ if (ROLE_CAN[r]) can_add(r, ['pomon']); });
  // SALES_ADMIN: ikut kontrol PO (update status / estimasi, minta pick up, kirim email ke gudang asal), bukan hanya lihat. Impor Excel tetap purchasing.
  if (ROLE_CAN.SALES_ADMIN) can_add('SALES_ADMIN', ['poupd']);
  // PURCHASING: hanya Monitoring PO (lihat, impor Excel, update status) dan Tracking Resi. Tanpa 'read' supaya menu Beranda / SO / DO / Stok tidak tampil.
  if (!ROLE_CAN.PURCHASING) ROLE_CAN.PURCHASING = ['salestrack'];
  can_add('PURCHASING', ['pomon', 'poimport', 'poupd']);
  can_add('MANAGER_SALES', ['pomon']);
  // config bawaan
  [['PO_SLA_HARI', '14', 'Monitoring PO: PO terbuka lebih dari N hari sejak tanggal PO dibuat ditandai URGENT'],
   ['PO_HIST_HARI', '14', 'Monitoring PO: PO yang sudah selesai/ditutup/batal dan tidak ada aktivitas lebih dari N hari pindah ke Historis (tidak tampil di tampilan harian)'],
   ['PO_DARI', '2026-10-01', 'Monitoring PO: impor Excel hanya memuat PO / PR yang dibuat mulai tanggal ini (yyyy-mm-dd)']].forEach(function(c){
    if (!EXTRA_CONFIG.some(function(x){ return x[0] === c[0]; })) EXTRA_CONFIG.push(c);
  });
  // daftar perm di layar Pengaturan + tabel lazy (supaya cek integritas tidak menandai HILANG)
  try {
    [['pomon', 'Monitoring PO (lihat)'], ['poimport', 'Monitoring PO: impor Excel PR / PO'], ['poupd', 'Monitoring PO: update status & estimasi']].forEach(function(p){
      if (!PERMS.some(function(x){ return x[0] === p[0]; })) PERMS.push(p);
    });
    Peng.lazy_ = Peng.lazy_ || []; PoMon.TABS.forEach(function(t){ if (!has_(Peng.lazy_, t)) Peng.lazy_.push(t); });
  } catch (e) { Logger.log('PoMon: Pengaturan.gs belum termuat sebelum PoMon.gs (' + e + ')'); }
  // API
  var A = {
    'po.list':     {p: 'pomon',    fn: function(a){ return PoMon.list(a); }},
    'po.detail':   {p: 'pomon',    fn: function(a){ return PoMon.detail(a); }},
    'po.imports':  {p: 'pomon',    fn: function(a){ return PoMon.imports(a); }},
    'po.import':   {w: 1, p: 'poimport', fn: function(a){ return PoMon.import(a); }},
    'po.upd':      {w: 1, p: 'poupd',    fn: function(a){ return PoMon.upd(a); }},
    'po.grSave':   {w: 1, fn: function(a){ return PoMon.grSave(a); }},
    'po.link':     {w: 1, fn: function(a){ return PoMon.link(a); }},
    'po.unlink':   {w: 1, fn: function(a){ return PoMon.unlink(a); }},
    'po.ui':       {fn: function(){ return {html: HtmlService.createHtmlOutputFromFile('PoMonUI').getContent()}; }},
    'po.opts':     {fn: function(a){ return PoMon.opts(a); }},
    'po.whs':      {fn: function(){ return {whs: PoMon.whs_(), wh: WH}; }},
    'po.docPo':    {fn: function(a){ return PoMon.docPo(a); }},
    'po.backfill': {fn: function(a){ return PoMon.backfill(a); }},
    'po.itRcv':    {w: 1, fn: function(a){ return PoMon.itRcv(a); }},
    'po.autoLink': {w: 1, fn: function(a){ return PoMon.autoLink(a); }}
  };
  Object.keys(A).forEach(function(k){ if (!API[k]) API[k] = A[k]; });
  // Barang masuk tanpa No PO (Input GIR, Terima IT): setelah tersimpan, coba sambung otomatis ke PO. Gagal / tidak cocok tidak mengganggu simpan dokumen.
  try {
    var ds = API['doc.save']; if (ds && !ds.fn.__po) { var h0 = ds.fn; ds.fn = function(a){ var res = h0(a); try { if (!PoMon.skipAuto_ && a && a.doc_no && PoMon.MASUK.indexOf(str_(a.type)) >= 0 && PoMon.AUTO_WH.indexOf(WH) >= 0) { var po = PoMon.autoOne_(a.doc_no); if (po && res && typeof res === 'object') res.po_auto = po; } } catch (e) {} return res; }; ds.fn.__po = 1; }
    var ir = API['doc.it.receive']; if (ir && !ir.fn.__po) { var h1 = ir.fn; ir.fn = function(a){ var res = h1(a); try { if (!PoMon.skipAuto_ && a && a.doc_id && PoMon.AUTO_WH.indexOf(WH) >= 0) { var d = Db.get('DOC', a.doc_id); if (d && PoMon.masuk_(d)) { var po = PoMon.autoOne_(d.doc_no); if (po && res && typeof res === 'object') res.po_auto = po; } } } catch (e) {} return res; }; ir.fn.__po = 1; }
  } catch (e) {}
  // Tracking Resi: detail SO / DO ikut membawa PO beli (po_buy); cari resi bisa pakai No PO beli / No PR. Fungsi aslinya tetap dipanggil apa adanya.
  try {
    var rd = API['resi.detail']; if (rd && !rd.fn.__po) { var f0 = rd.fn; rd.fn = function(a){ var d = f0(a); try { if (d && d.head && d.head.so_no) d.po_buy = PoMon.forSo_(d.head.so_no); } catch (e) {} return d; }; rd.fn.__po = 1; }
    var rs = API['resi.search']; if (rs && !rs.fn.__po) { var g0 = rs.fn; rs.fn = function(a){
      var r = g0(a); a = a || {}; var q = PoMon.no_(a.q);
      try { if (r && r.rows && !r.rows.length && /^\d{6,}$/.test(q)) { var so = ''; Db.all('PO_LINE').some(function(l){ if ((l.po_no === q || l.pr_no === q) && l.so_no) { so = PoMon.no_(l.so_no); return true; } return false; }); if (so) { r = g0(Object.assign({}, a, {q: so, by: 'so'})); r.po_buy_q = q; r.po_buy_so = so; } } } catch (e) {}
      return r; }; rs.fn.__po = 1; }
  } catch (e) {}
})();
