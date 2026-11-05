/** Setup.gs - satu langkah: Menu WMS > Setup. Membuat semua sheet, pengguna Manager pertama, dan (opsional) memuat ledger lama. */
function onOpen(){
  try { SpreadsheetApp.getUi().createMenu('WMS').addItem('Setup (sekali saja)', 'setupFromMenu').addItem('Impor SO & DO dari sheet lama', 'importSoDoFromMenu').addItem('Validasi urgent (tab VALIDASI_URGENT)', 'svFromMenu').addItem('Segarkan info stok di tab VALIDASI_URGENT', 'svFillFromMenu').addSeparator().addItem('Cek integritas data', 'guardCheckFromMenu').addItem('Samakan ledger ke dokumen', 'guardSyncFromMenu').addItem('Pasang pengaman edit sheet', 'guardInstallFromMenu').addToUi(); } catch (e) {}
}
function setupFromMenu(){
  var ui = SpreadsheetApp.getUi(), me = '';
  try { me = Session.getActiveUser().getEmail() || ''; } catch (e) {}
  var r1 = ui.prompt('Setup WMS', 'Email Manager pertama' + (me ? ' (kosongkan = ' + me + ')' : '') + ':', ui.ButtonSet.OK_CANCEL); if (r1.getSelectedButton() !== ui.Button.OK) return;
  var email = r1.getResponseText().trim() || me; if (!email) { ui.alert('Email wajib'); return; }
  var r2 = ui.prompt('Setup WMS', 'PIN untuk ' + email + ' (4-8 angka):', ui.ButtonSet.OK_CANCEL); if (r2.getSelectedButton() !== ui.Button.OK) return;
  var r3 = ui.prompt('Setup WMS', 'ID / link spreadsheet Dashboard untuk memuat ledger lama (tab WMS_Stock_Ledger). Kosongkan bila mulai dari nol:', ui.ButtonSet.OK_CANCEL); if (r3.getSelectedButton() !== ui.Button.OK) return;
  var src = r3.getResponseText().trim(), ctl = '';
  if (src) { var r4 = ui.prompt('Setup WMS', 'ID / link sheet kontrol lama (tab MONITORING_DO) untuk info DO. Kosongkan = pakai sheet kontrol lama; isi tanda - untuk melewati:', ui.ButtonSet.OK_CANCEL); if (r4.getSelectedButton() !== ui.Button.OK) return; ctl = r4.getResponseText().trim(); }
  var res = setup(email, r2.getResponseText().trim(), src, ctl);
  ui.alert('Setup selesai', JSON.stringify(res, null, 1), ui.ButtonSet.OK);
}

function ensureSheets_(book, onlyWh){
  var ss = book || Db.ss(), created = [];
  var mk = function(name, headers, enumCols){
    var sh = ss.getSheetByName(name); if (!sh) { sh = ss.insertSheet(name); created.push(name); }
    var cur = sh.getLastColumn() ? sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), headers.length)).getValues()[0].map(String) : [];
    var same = headers.every(function(h, i){ return cur[i] === h; });
    if (!same) { var ct = cur.slice(); while (ct.length && ct[ct.length - 1] === '') ct.pop(); if (ct.length && ct.length < headers.length && ct.every(function(h, i){ return h === headers[i]; })) same = 'extend'; }
    if (same === 'extend') { sh.getRange(1, 1, 1, headers.length).setValues([headers]); same = true; }
    if (!same) { assert_(sh.getLastRow() <= 1, 'Header sheet ' + name + ' tidak cocok dan sheet berisi data'); sh.getRange(1, 1, 1, headers.length).setValues([headers]); }
    try { sh.getRange(1, 1, Math.max(sh.getMaxRows(), 2), headers.length).setNumberFormat('@'); } catch (e) {}
    try { sh.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#141414').setFontColor('#ffffff'); sh.setFrozenRows(1); } catch (e) {}
  };
  TABLE_DEFS.forEach(function(d){ if (onlyWh && HUB_TABLES.indexOf(d[0]) >= 0) return; mk(d[0], SCHEMA[d[0]].colNames); });
  SYSTEM_SHEETS.forEach(function(s){ if (onlyWh && HUB_TABLES.indexOf(s[0]) >= 0) return; mk(s[0], s[1]); });
  return created;
}

function setup(adminEmail, adminPin, srcLedger, srcCtl){
  Db.reset(); Cfg.reset(); var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var created = ensureSheets_(); Db.discard(); Cfg.reset();
    var cur = Db.cfgAll(), have = {}; var sh = Db.sheet('CONFIG'), last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach(function(r){ have[String(r[0])] = 1; });
    DEFAULT_CONFIG.forEach(function(r){ if (!have[r[0]]) sh.appendRow([r[0], r[1], r[2]]); });
    Db.discard(); Cfg.reset();
    var out = {sheet_baru: created.length};
    if (!Db.get('CARRIER', 'Kurir WH')) Db.insert('CARRIER', {name: 'Kurir WH', kind: 'INTERNAL', active: true});
    adminEmail = str_(adminEmail).toLowerCase();
    if (adminEmail) {
      var u = Auth.byEmail(adminEmail);
      if (!u) u = Db.insert('USER', {email: adminEmail, name: adminEmail.split('@')[0], role: 'MANAGER', active: true});
      if (adminPin) Auth.setPin(adminEmail, adminPin);
      out.manager = adminEmail;
    }
    if (srcLedger && !Cfg.get('LEDGER_IMPOR')) out.impor = importLedger_(srcLedger);
    if (srcLedger && srcCtl !== undefined) out.impor_so_do = importSoDo_(srcLedger, srcCtl);
    Db.flush();
    return out;
  } catch (e) { Db.discard(); throw e; } finally { try { lock.releaseLock(); } catch (x) {} }
}

/** jenis pergerakan ledger lama -> jenis dokumen (null = bukan dokumen: saldo awal, koreksi, rak) */
function typeFromJenis_(j){
  j = String(j || '').toUpperCase();
  if (/^OPENING/.test(j)) return null;
  if (/^DN\b/.test(j)) return null;   // DN = koreksi posting SAP (bukan DO): tetap menggerakkan ledger sebagai 'LAIN', tidak dihitung DO
  if (/RETURN/.test(j)) return 'RETURN'; if (/TRANSFER/.test(j)) return 'IT';
  if (/^GR\b|GR POSTED/.test(j)) return 'GR'; if (/STOCK OUT/.test(j) && !/CORRECTION/.test(j)) return 'DO';
  return null;
}
/** muat ledger lama (tab WMS_Stock_Ledger; hanya baris WBJ21) menjadi LEDGER + dokumen. Jika tab 'IT' (export SAP) ada di file yang sama,
 *  nomor yang terbukti IT (nomor + arah WBJ21 + qty cocok) dicatat sebagai IT, bukan DO/GR. Satu kali. */
function importLedger_(src){
  var m = /\/d\/([A-Za-z0-9_-]+)/.exec(src), id = m ? m[1] : src, book = (id && id !== 'SAMA') ? SpreadsheetApp.openById(id) : Db.ss();
  var sh = book.getSheetByName('WMS_Stock_Ledger'); assert_(sh, 'Tab WMS_Stock_Ledger tidak ditemukan');
  var data = sh.getDataRange().getValues(), hn = function(x){ return String(x).toLowerCase().replace(/[^a-z]/g, ''); }, h = data[0].map(hn);
  var col = function(hh, re){ for (var i = 0; i < hh.length; i++) if (re.test(hh[i])) return i; return -1; };
  var c = {date: col(h, /^tanggal/), item: col(h, /^kodebarang|^itemcode/), name: col(h, /^namabarang/), loc: col(h, /^lokasi/), jenis: col(h, /^jenispergerakan/), qin: col(h, /^qtymasuk/), qout: col(h, /^qtykeluar/), ref: col(h, /^nomorreferensi|^noref/)};
  assert_(c.item >= 0 && c.qin >= 0 && c.qout >= 0, 'Kolom ledger tidak lengkap (perlu Kode Barang, Qty Masuk, Qty Keluar)');
  // daftar IT dari SAP
  var itdocs = {}, nIt = 0, ish = book.getSheetByName('IT');
  if (ish && ish.getLastRow() > 1) {
    var idata = ish.getDataRange().getValues(), ih = idata[0].map(hn), ic = {doc: col(ih, /^documentnumber/), qty: col(ih, /^quantity/), frm: col(ih, /^fromwarehouse/), to: col(ih, /^warehousecode/)};
    if (ic.doc >= 0 && ic.qty >= 0 && ic.frm >= 0 && ic.to >= 0) for (var k = 1; k < idata.length; k++) { var d = str_(idata[k][ic.doc]); if (!d) continue; (itdocs[d] = itdocs[d] || []).push({frm: str_(idata[k][ic.frm]), to: str_(idata[k][ic.to]), qty: numId_(idata[k][ic.qty])}); nIt++; }
  }
  var rows = [], maxDate = '';
  for (var i = 1; i < data.length; i++) {
    var r = data[i], code = str_(r[c.item]); if (!code) continue;
    if (c.loc >= 0 && String(r[c.loc]).toUpperCase().indexOf(WH) !== 0) continue;
    var qi = numId_(r[c.qin]), qo = numId_(r[c.qout]); if (!qi && !qo) continue;
    var dt = normDate_(r[c.date]); if (dt > maxDate) maxDate = dt;
    rows.push({date: dt, item: code, name: c.name >= 0 ? str_(r[c.name]) : '', jenis: str_(r[c.jenis]), qi: qi, qo: qo, ref: str_(r[c.ref])});
  }
  var undated = rows.filter(function(r){ return !r.date; }).length;   // baris tanpa tanggal di sheet lama: ditaruh sehari setelah transaksi terakhir (bukan dikarang ke hari lain), dilaporkan di hasil impor
  if (undated) { var ud = addDays_(maxDate || todayStr_(), 1); rows.forEach(function(r){ if (!r.date) r.date = ud; }); }
  var groups = {};   // ref|arah|tipe-dasar -> {qty, rows}
  rows.forEach(function(r){
    r.base = typeFromJenis_(r.jenis); r.arah = r.qi > 0 && r.qo === 0 ? 'IN' : (r.qo > 0 && r.qi === 0 ? 'OUT' : '');
    if (!r.base || !r.ref || !r.arah) return;
    var k = r.ref + '|' + r.arah + '|' + r.base, g = groups[k] || (groups[k] = {ref: r.ref, arah: r.arah, base: r.base, qty: 0, rows: []}); g.qty += r.qi + r.qo; g.rows.push(r);
  });
  var itOf = function(g){   // IT bila nomor ada di sheet IT SAP dengan WBJ21 sebagai asal (keluar) / tujuan (masuk) dan qty cocok
    if (g.base === 'IT') return {frm: g.arah === 'OUT' ? WH : '?', to: g.arah === 'OUT' ? '?' : WH};
    if (g.base !== 'DO' && g.base !== 'GR') return null;
    var side = (itdocs[g.ref] || []).filter(function(x){ return g.arah === 'OUT' ? x.frm === WH : x.to === WH; }); if (!side.length) return null;
    var sq = sumBy_(side, function(x){ return x.qty; }); if (Math.abs(g.qty - sq) > Math.max(10, 0.02 * sq)) { g.cek = true; return null; }
    return {frm: side[0].frm, to: side[0].to};
  };
  var cmap = custMap_(book);   // nama customer per nomor DO (tab Detail DO Harian)
  var docs = {}, items = {}, rep = {baris: 0, item: 0, dok: {DO: 0, GR: 0, IT: 0, RETURN: 0}, saldo_awal_dan_lain: 0, cek: []};
  Object.keys(groups).forEach(function(k){
    var g = groups[k], it = itOf(g), type = it ? 'IT' : g.base;
    if (g.cek) rep.cek.push(g.ref);
    var did = type + '-' + g.ref, dd = g.rows.map(function(r){ return r.date; }).filter(Boolean).sort()[0] || maxDate || todayStr_();
    var doc = Db.get('DOC', did);
    if (!doc) { doc = Db.insert('DOC', {doc_id: did, doc_no: g.ref, type: type, doc_date: dd, party: type === 'DO' ? (cmap[g.ref] || '') : '', from_wh: it ? it.frm : '', to_wh: it ? it.to : '', status: 'POSTED', total_qty: 0, note: 'impor ledger lama', created_by: 'impor', created_at: nowStr_()}, {noValidate: true}); rep.dok[type]++; }
    g.rows.forEach(function(r){ r.docId = did; r.type = type; });
    Db.update('DOC', doc, {total_qty: doc.total_qty + g.qty});
  });
  rows.forEach(function(r){
    if (!items[r.item]) { items[r.item] = 1; rep.item++; if (!Db.get('ITEM', r.item)) Db.insert('ITEM', {code: r.item, name: r.name, uom: ''}); }
    if (r.docId) Db.insert('DOC_LINE', {doc_id: r.docId, item: r.item, qty: r.qi + r.qo}, {noValidate: true}); else rep.saldo_awal_dan_lain++;
    Db.insert('LEDGER', {led_date: r.date || maxDate, doc_id: r.docId || '', doc_no: r.ref, type: r.type || (/^OPENING/i.test(r.jenis) ? 'SALDO AWAL' : 'LAIN'), item: r.item, qty_in: r.qi, qty_out: r.qo, ref: r.ref, note: 'impor: ' + r.jenis, by: 'impor', at: nowStr_()}, {noValidate: true});
    rep.baris++;
  });
  Cfg.set('LEDGER_IMPOR', nowStr_() + ' ' + rep.baris + ' baris');
  rep.baris_it_sap = nIt; rep.tanpa_tanggal = undated; rep.cek = rep.cek.slice(0, 15);
  return rep;
}
