/** PoPickup.gs - pick up antar cabang.
 *  Contoh: barang PO Balikpapan (WB11) harus diambil di vendor / lokasi area Banjarbaru, dan yang
 *  mengambil adalah driver Banjarbaru (WBJ21). WB11 membuat permintaan, WBJ21 menugaskan driver lewat
 *  tugas PICKUP yang sudah ada di menu Driver, lalu mengirim barangnya ke WB11.
 *
 *  Alur status (satu baris PO_PICKUP, tabel hub supaya dua gudang melihat data yang sama):
 *    DIMINTA      gudang peminta membuat permintaan
 *    DIJADWALKAN  gudang pelaksana menugaskan driver (tugas PICKUP dibuat di gudang pelaksana)
 *    MENUJU       driver berangkat            \
 *    DI_LOKASI    driver tiba di lokasi        > diambil otomatis dari status tugas driver
 *    DIAMBIL      driver selesai mengambil    /  (atau ditandai manual bila diambil tanpa aplikasi driver)
 *    DIKIRIM      gudang pelaksana mengirim ke gudang peminta (No IT / GI dan / atau resi)
 *    SAMPAI       gudang peminta menerima; otomatis saat IT dengan nomor itu diterima di IT Masuk
 *    BATAL        dibatalkan, alasan wajib
 *  Stok tidak disentuh di sini: barang masuk / keluar gudang tetap lewat IT, GIR, atau Inbound.
 *  Berdiri sendiri: Core.gs / Api.gs / Driver.gs tidak diubah. Letakkan DI BAWAH Driver.gs dan PoMon.gs.
 */
var PoPickup = {
  TAB: 'PO_PICKUP',
  ST: {DIMINTA: 'Diminta', DIJADWALKAN: 'Driver dijadwalkan', MENUJU: 'Driver menuju lokasi', DI_LOKASI: 'Driver di lokasi',
       DIAMBIL: 'Sudah diambil', DIKIRIM: 'Dikirim ke gudang peminta', SAMPAI: 'Sampai di gudang peminta', BATAL: 'Dibatalkan'},
  URUT: ['DIMINTA', 'DIJADWALKAN', 'MENUJU', 'DI_LOKASI', 'DIAMBIL', 'DIKIRIM', 'SAMPAI'],
  AKTIF: ['DIMINTA', 'DIJADWALKAN', 'MENUJU', 'DI_LOKASI', 'DIAMBIL', 'DIKIRIM'],
  /** status tugas driver -> status pick up */
  DRV: {ASSIGNED: 'DIJADWALKAN', STARTED: 'MENUJU', ARRIVED: 'DI_LOKASI', HOLD: 'DI_LOKASI', COMPLETED: 'DIAMBIL'},

  ensure_: function(){ try { God.ensure_([PoPickup.TAB]); } catch (e) {} },
  get_: function(id){ PoPickup.ensure_(); var r = Db.get(PoPickup.TAB, str_(id)); assert_(r, 'Permintaan pick up ' + id + ' tidak ditemukan'); return r; },
  wh_: function(){ return String(WH).toUpperCase(); },
  bolehMinta_: function(){ return can_('poupd') || can_('dispatch') || can_('koreksi'); },
  stamp_: function(r, patch){
    patch.upd_by = who_(); patch.upd_at = nowStr_();
    Db.update(PoPickup.TAB, r, patch);
    return r;
  },
  pub_: function(r){
    var w = PoPickup.wh_(), st = str_(r.status);
    return {pu_id: r.pu_id, po_no: str_(r.po_no), so_no: str_(r.so_no), wh_minta: str_(r.wh_minta), wh_laksana: str_(r.wh_laksana),
      lokasi: str_(r.lokasi), alamat: str_(r.alamat), kontak: str_(r.kontak), barang: str_(r.barang), koli: num_(r.koli),
      target: normDate_(r.target), status: st, label: PoPickup.ST[st] || st, step: PoPickup.URUT.indexOf(st),
      task_id: str_(r.task_id), driver: str_(r.driver), it_no: str_(r.it_no), resi: str_(r.resi), alasan: str_(r.alasan), note: str_(r.note),
      by: str_(r.by), at: str_(r.at), upd_by: str_(r.upd_by), upd_at: str_(r.upd_at),
      jadwal_at: str_(r.jadwal_at), ambil_at: str_(r.ambil_at), kirim_at: str_(r.kirim_at), sampai_at: str_(r.sampai_at),
      sisi: r.wh_laksana === w ? 'LAKSANA' : r.wh_minta === w ? 'MINTA' : 'LAIN',
      telat: PoPickup.AKTIF.indexOf(st) >= 0 && !!normDate_(r.target) && todayStr_() > normDate_(r.target),
      umur: r.at ? Math.max(daysBetween_(String(r.at).slice(0, 10), todayStr_()), 0) : 0};
  },

  /* ---------- notifikasi WA (memakai antrean Notify yang sama dengan PoNotif) ---------- */
  wa_: function(wh, pesan, info){
    try {
      if (typeof PoNotif === 'undefined' || !PoNotif.on_()) return 0;
      var to = [];
      var ambil = function(){ return PoNotif.mgrWh_().concat(PoNotif.nums_('WA_PICKUP')); };
      to = (String(wh).toUpperCase() === PoPickup.wh_()) ? ambil() : Wh.with(wh, ambil);
      return PoNotif.kirim_(to, pesan, {kind: 'PICKUP', doc: str_(info && info.pu_id)});
    } catch (e) { return 0; }
  },
  ringkas_: function(r){
    return 'Pick up ' + r.pu_id + (r.po_no ? ' · PO ' + r.po_no : '') + '\n' + str_(r.wh_minta) + ' minta, ' + str_(r.wh_laksana) + ' ambil' +
      '\nLokasi: ' + str_(r.lokasi) + (r.alamat ? ' · ' + str_(r.alamat) : '') + '\nBarang: ' + str_(r.barang) + (num_(r.koli) ? ' · ' + num_(r.koli) + ' koli' : '');
  },

  /* ---------- baca ---------- */
  /** a: {mode: 'masuk' (dikerjakan gudang ini) | 'keluar' (diminta gudang ini) | 'semua', status: 'AKTIF'|'SELESAI'|kode, q, po_no} */
  list: function(a){
    need_('pomon'); PoPickup.ensure_(); a = a || {};
    var w = PoPickup.wh_(), mode = str_(a.mode) || 'semua', st = str_(a.status).toUpperCase() || 'AKTIF', q = str_(a.q).toLowerCase(), po = str_(a.po_no);
    var all = Db.all(PoPickup.TAB).map(PoPickup.pub_);
    var mine = all.filter(function(r){ return r.wh_minta === w || r.wh_laksana === w; });
    var hit = {masuk: 0, keluar: 0, telat: 0};
    mine.forEach(function(r){ if (PoPickup.AKTIF.indexOf(r.status) < 0) return; if (r.wh_laksana === w) hit.masuk++; if (r.wh_minta === w) hit.keluar++; if (r.telat) hit.telat++; });
    var rows = (can_('koreksi') && mode === 'semua' ? all : mine).filter(function(r){
      if (mode === 'masuk' && r.wh_laksana !== w) return false;
      if (mode === 'keluar' && r.wh_minta !== w) return false;
      if (po && r.po_no !== po) return false;
      if (st === 'AKTIF' && PoPickup.AKTIF.indexOf(r.status) < 0) return false;
      if (st === 'SELESAI' && r.status !== 'SAMPAI' && r.status !== 'BATAL') return false;
      if (st !== 'AKTIF' && st !== 'SELESAI' && st !== 'SEMUA' && r.status !== st) return false;
      if (q && [r.pu_id, r.po_no, r.so_no, r.lokasi, r.barang, r.driver, r.it_no, r.wh_minta, r.wh_laksana].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function(x, y){ return (y.telat ? 1 : 0) - (x.telat ? 1 : 0) || (String(y.at) < String(x.at) ? -1 : 1); });
    return {rows: rows.slice(0, 300), total: rows.length, ringkas: hit, wh: w, st: PoPickup.ST, urut: PoPickup.URUT,
      whs: (typeof PoMon !== 'undefined') ? PoMon.whs_() : [], can_minta: PoPickup.bolehMinta_(), can_dispatch: can_('dispatch'),
      can_terima: can_('receive') || can_('gr') || can_('inbound')};
  },
  /** riwayat pick up satu PO (dipakai rincian PO dan Lacak PO, tanpa batasan gudang) */
  forPo_: function(poNo){
    PoPickup.ensure_(); poNo = str_(poNo); if (!poNo) return [];
    return Db.where(PoPickup.TAB, function(r){ return str_(r.po_no) === poNo; }).map(PoPickup.pub_)
      .sort(function(x, y){ return String(x.at) < String(y.at) ? -1 : 1; });
  },

  /* ---------- tulis ---------- */
  /** gudang peminta membuat permintaan. a: {po_no?, wh_laksana, lokasi, alamat?, kontak?, barang, koli?, target?, note?} */
  minta: function(a){
    need_('pomon'); assert_(PoPickup.bolehMinta_(), 'Tidak boleh membuat permintaan pick up (butuh izin update PO atau dispatch driver)');
    PoPickup.ensure_(); a = a || {};
    var w = PoPickup.wh_(), lak = str_(a.wh_laksana).toUpperCase();
    assert_(lak, 'Pilih gudang yang mengambil');
    assert_(lak !== w, 'Gudang pelaksana harus gudang lain. Untuk pick up oleh driver gudang sendiri, pakai menu Assignment Driver.');
    assert_(PoMon.whs_().some(function(x){ return x.code === lak; }), 'Gudang ' + lak + ' tidak dikenal');
    var lokasi = str_(a.lokasi), barang = str_(a.barang);
    assert_(lokasi, 'Isi lokasi / nama vendor tempat barang diambil');
    assert_(barang, 'Isi barang yang diambil');
    var po = a.po_no ? PoMon.noPo_(a.po_no) : '', so = '';
    if (po) {
      var l0 = Db.where('PO_LINE', function(l){ return l.po_no === po; })[0];
      assert_(l0, 'PO ' + po + ' tidak ditemukan di Monitoring PO');
      so = str_(l0.so_no);
    }
    var tg = normDate_(a.target);
    if (tg) assert_(tg >= todayStr_(), 'Target tanggal tidak boleh sudah lewat');
    var r = Db.insert(PoPickup.TAB, {po_no: po, so_no: so, wh_minta: w, wh_laksana: lak, lokasi: lokasi.slice(0, 120), alamat: str_(a.alamat).slice(0, 240),
      kontak: str_(a.kontak).slice(0, 80), barang: barang.slice(0, 300), koli: round_(num_(a.koli)), target: tg, status: 'DIMINTA',
      task_id: '', driver: '', it_no: '', resi: '', alasan: '', note: str_(a.note).slice(0, 300), by: who_(), at: nowStr_(), upd_by: '', upd_at: '',
      jadwal_at: '', ambil_at: '', kirim_at: '', sampai_at: ''});
    PoPickup.wa_(lak, 'Permintaan pick up baru dari ' + w + '\n' + PoPickup.ringkas_(r) + (tg ? '\nTarget: ' + PoNotif.tgl_(tg) : '') +
      '\nMohon dijadwalkan driver ' + lak + ' (Monitoring PO > Pick up antar cabang).', {pu_id: r.pu_id});
    return PoPickup.pub_(r);
  },
  /** gudang pelaksana menugaskan driver: membuat tugas PICKUP di menu Driver (gudang ini).
   *  a: {pu_id, driver_email, task_date?, priority?, notes?} */
  assign: function(a){
    need_('dispatch'); a = a || {};
    var r = PoPickup.get_(a.pu_id), w = PoPickup.wh_();
    assert_(r.wh_laksana === w, 'Pick up ini dikerjakan gudang ' + r.wh_laksana + ', bukan ' + w + '. Pindah ke gudang ' + r.wh_laksana + ' dulu.');
    assert_(r.status === 'DIMINTA', 'Pick up ini sudah ' + (PoPickup.ST[r.status] || r.status).toLowerCase());
    var desc = str_(r.barang) + ' · untuk ' + r.wh_minta + (r.po_no ? ' · PO ' + r.po_no : '');
    var t = Driver.assign({task_type: 'PICKUP', driver_email: a.driver_email, task_date: a.task_date || r.target, priority: a.priority,
      party: r.lokasi, address: r.alamat, description: desc.slice(0, 300), ref_no: r.po_no || r.pu_id,
      notes: ('Pick up antar cabang ' + r.pu_id + (r.kontak ? ' · kontak ' + r.kontak : '') + (a.notes ? ' · ' + str_(a.notes) : '')).slice(0, 300), qty: num_(r.koli)});
    PoPickup.stamp_(r, {status: 'DIJADWALKAN', task_id: str_(t.task_id), driver: str_(t.driver_name), jadwal_at: nowStr_()});
    return PoPickup.pub_(r);
  },
  /** sudah diambil tanpa aplikasi driver (staf ambil sendiri, ojek, dll). a: {pu_id, note} */
  ambil: function(a){
    a = a || {}; var r = PoPickup.get_(a.pu_id), w = PoPickup.wh_();
    assert_(can_('dispatch') || can_('doc') || can_('receive'), 'Tidak boleh menandai pick up');
    assert_(r.wh_laksana === w, 'Hanya gudang ' + r.wh_laksana + ' yang menandai barang sudah diambil');
    assert_(['DIMINTA', 'DIJADWALKAN', 'MENUJU', 'DI_LOKASI'].indexOf(r.status) >= 0, 'Pick up ini sudah ' + (PoPickup.ST[r.status] || r.status).toLowerCase());
    assert_(!r.task_id || str_(a.note), 'Sudah ada tugas driver ' + r.task_id + '. Isi catatan kenapa ditandai manual (tugas driver tetap perlu diselesaikan / dibatalkan di menu Driver).');
    PoPickup.stamp_(r, {status: 'DIAMBIL', ambil_at: nowStr_(), note: (str_(r.note) + (a.note ? ' | Diambil manual: ' + str_(a.note) : ' | Diambil manual')).slice(0, 300)});
    PoPickup.wa_(r.wh_minta, 'Barang pick up sudah diambil ' + r.wh_laksana + '\n' + PoPickup.ringkas_(r) + '\nTinggal dikirim ke ' + r.wh_minta + '.', {pu_id: r.pu_id});
    return PoPickup.pub_(r);
  },
  /** gudang pelaksana mengirim ke gudang peminta. a: {pu_id, it_no?, resi?, koli?, note?} */
  kirim: function(a){
    a = a || {}; var r = PoPickup.get_(a.pu_id), w = PoPickup.wh_();
    assert_(can_('dispatch') || can_('doc') || can_('manifest'), 'Tidak boleh mengirim pick up');
    assert_(r.wh_laksana === w, 'Hanya gudang ' + r.wh_laksana + ' yang mengirim pick up ini');
    assert_(r.status === 'DIAMBIL', r.status === 'DIKIRIM' ? 'Sudah dikirim' : 'Barang belum diambil (status ' + (PoPickup.ST[r.status] || r.status).toLowerCase() + ')');
    var it = PoMon.no_(a.it_no), resi = str_(a.resi);
    assert_(it || resi, 'Isi No IT / GI (bila dikirim lewat IT) atau No resi / nama pembawa');
    if (it) {
      var d = Db.where('DOC', function(x){ return x.doc_no === it && x.type === 'IT' && x.status !== 'VOID'; })[0];
      assert_(d, 'IT ' + it + ' tidak ditemukan di gudang ' + w + '. Simpan dulu GI / IT keluarnya, atau kosongkan dan isi No resi.');
      assert_(str_(d.to_wh).toUpperCase() === str_(r.wh_minta).toUpperCase(), 'IT ' + it + ' tujuannya ' + d.to_wh + ', bukan ' + r.wh_minta);
    }
    PoPickup.stamp_(r, {status: 'DIKIRIM', it_no: it, resi: resi.slice(0, 60), koli: num_(a.koli) ? round_(num_(a.koli)) : num_(r.koli), kirim_at: nowStr_(),
      note: (str_(r.note) + (a.note ? ' | ' + str_(a.note) : '')).slice(0, 300)});
    PoPickup.wa_(r.wh_minta, 'Barang pick up dikirim dari ' + r.wh_laksana + ' ke ' + r.wh_minta + '\n' + PoPickup.ringkas_(r) +
      (it ? '\nIT ' + it + ' · terima di menu IT Masuk' : '') + (resi ? '\nResi / pembawa: ' + resi : ''), {pu_id: r.pu_id});
    return PoPickup.pub_(r);
  },
  /** gudang peminta menerima. a: {pu_id, note?} */
  sampai: function(a){
    a = a || {}; var r = PoPickup.get_(a.pu_id), w = PoPickup.wh_();
    assert_(can_('receive') || can_('gr') || can_('inbound') || can_('koreksi'), 'Tidak boleh menerima pick up');
    assert_(r.wh_minta === w, 'Hanya gudang ' + r.wh_minta + ' yang menandai barang sampai');
    assert_(r.status === 'DIKIRIM' || r.status === 'DIAMBIL', 'Pick up ini ' + (PoPickup.ST[r.status] || r.status).toLowerCase());
    PoPickup.stamp_(r, {status: 'SAMPAI', sampai_at: nowStr_(), note: (str_(r.note) + (a.note ? ' | ' + str_(a.note) : '')).slice(0, 300)});
    return PoPickup.pub_(r);
  },
  /** batal oleh peminta, pelaksana, atau manager. a: {pu_id, alasan} */
  batal: function(a){
    a = a || {}; var r = PoPickup.get_(a.pu_id), w = PoPickup.wh_();
    assert_(r.wh_minta === w || r.wh_laksana === w || can_('koreksi'), 'Pick up ini bukan milik gudang ' + w);
    assert_(PoPickup.bolehMinta_() || can_('dispatch'), 'Tidak boleh membatalkan pick up');
    assert_(PoPickup.AKTIF.indexOf(r.status) >= 0 && r.status !== 'DIKIRIM', 'Pick up yang sudah ' + (PoPickup.ST[r.status] || r.status).toLowerCase() + ' tidak bisa dibatalkan');
    var al = str_(a.alasan); assert_(al, 'Isi alasan dibatalkan');
    if (r.task_id && r.wh_laksana === w) { try { Driver.update({id: r.task_id, cancel: true, reason: 'Pick up antar cabang ' + r.pu_id + ' dibatalkan: ' + al}); } catch (e) {} }
    PoPickup.stamp_(r, {status: 'BATAL', alasan: al.slice(0, 160)});
    var lawan = r.wh_minta === w ? r.wh_laksana : r.wh_minta;
    PoPickup.wa_(lawan, 'Pick up ' + r.pu_id + ' DIBATALKAN oleh ' + w + '\nAlasan: ' + al + '\n' + PoPickup.ringkas_(r), {pu_id: r.pu_id});
    return PoPickup.pub_(r);
  },

  /* ---------- sinkron otomatis ---------- */
  /** dipanggil setelah status tugas driver berubah (di gudang pelaksana) */
  syncTask_: function(taskId){
    try {
      taskId = str_(taskId); if (!taskId) return;
      PoPickup.ensure_();
      var rs = Db.where(PoPickup.TAB, function(r){ return str_(r.task_id) === taskId && ['DIJADWALKAN', 'MENUJU', 'DI_LOKASI'].indexOf(str_(r.status)) >= 0; });
      if (!rs.length) return;
      var t = Db.get('DRIVER_TASK', taskId); if (!t) return;
      rs.forEach(function(r){
        if (t.status === 'CANCELLED') { PoPickup.stamp_(r, {status: 'DIMINTA', task_id: '', driver: '', note: (str_(r.note) + ' | Tugas driver ' + taskId + ' dibatalkan, perlu dijadwalkan ulang').slice(0, 300)}); return; }
        var ns = PoPickup.DRV[t.status]; if (!ns || ns === r.status) return;
        var p = {status: ns, driver: str_(t.driver_name) || r.driver};
        if (ns === 'DIAMBIL') {
          p.ambil_at = str_(t.completed_at) || nowStr_();
          PoPickup.stamp_(r, p);
          PoPickup.wa_(r.wh_minta, 'Barang pick up sudah diambil driver ' + (t.driver_name || '') + '\n' + PoPickup.ringkas_(r) + '\nTinggal dikirim ke ' + r.wh_minta + '.', {pu_id: r.pu_id});
          return;
        }
        PoPickup.stamp_(r, p);
      });
    } catch (e) {}
  },
  /** dipanggil setelah IT diterima di gudang peminta: pick up dengan No IT itu otomatis SAMPAI */
  syncIt_: function(docId){
    try {
      var d = Db.get('DOC', str_(docId)); if (!d || d.type !== 'IT' || d.status !== 'DITERIMA') return;
      PoPickup.ensure_();
      Db.where(PoPickup.TAB, function(r){ return str_(r.it_no) === str_(d.doc_no) && str_(r.wh_minta).toUpperCase() === PoPickup.wh_() && r.status === 'DIKIRIM'; })
        .forEach(function(r){ PoPickup.stamp_(r, {status: 'SAMPAI', sampai_at: nowStr_(), note: (str_(r.note) + ' | Diterima lewat IT Masuk ' + d.doc_no).slice(0, 300)}); });
    } catch (e) {}
  }
};

/** ===== Pendaftaran mandiri ===== */
(function(){
  var NAME = 'PO_PICKUP', PK = 'pu_id';
  var SPEC = 'pu_id:id, po_no:text, so_no:text, wh_minta:text*, wh_laksana:text*, lokasi:text*, alamat:text, kontak:text, barang:text*, koli:num, target:date, status:text*, ' +
             'task_id:text, driver:text, it_no:text, resi:text, alasan:text, note:text, by:text, at:datetime, upd_by:text, upd_at:datetime, ' +
             'jadwal_at:datetime, ambil_at:datetime, kirim_at:datetime, sampai_at:datetime';
  function col_(sp){
    var s = sp.trim(), req = false;
    if (s.charAt(s.length - 1) === '*') { req = true; s = s.slice(0, -1); }
    var i = s.indexOf(':'), c = {name: s.slice(0, i), req: req}, t = s.slice(i + 1), m = t.match(/^enum\((.*)\)$/);
    if (m) { c.type = 'enum'; c.values = m[1].split('|'); } else c.type = t;
    return c;
  }
  try {
    if (HUB_TABLES.indexOf(NAME) < 0) HUB_TABLES.push(NAME);             /* dua gudang harus melihat baris yang sama */
    if (!ID_FORMAT[NAME]) ID_FORMAT[NAME] = ['PU', 5];
    if (!TABLE_DEFS.some(function(x){ return x[0] === NAME; })) TABLE_DEFS.push([NAME, PK, SPEC]);
    if (!SCHEMA[NAME]) {
      var cols = SPEC.split(',').map(col_);
      SCHEMA[NAME] = {name: NAME, pk: PK, cols: cols, colNames: cols.map(function(c){ return c.name; }), colMap: cols.reduce(function(a, c){ a[c.name] = c; return a; }, {})};
    }
    try { Peng.lazy_ = Peng.lazy_ || []; if (Peng.lazy_.indexOf(NAME) < 0) Peng.lazy_.push(NAME); } catch (e) {}
  } catch (e) {}

  try {
    if (typeof EXTRA_CONFIG !== 'undefined' && EXTRA_CONFIG && !EXTRA_CONFIG.some(function(x){ return x[0] === 'WA_PICKUP'; }))
      EXTRA_CONFIG.push(['WA_PICKUP', '', 'Pick up antar cabang: nomor WA tambahan yang dikabari (pisah koma). Bisa per gudang: WA_PICKUP@WB11']);
  } catch (e) {}

  /* status tugas driver -> status pick up */
  ['driver.start', 'driver.arrive', 'driver.complete', 'driver.finish', 'driver.update', 'driver.hold', 'driver.holdresolve'].forEach(function(name){
    try {
      var x = API && API[name]; if (!x || x.fn.__pu) return;
      var f0 = x.fn;
      x.fn = function(a){
        var res = f0(a);
        try { var id = (a && (a.id || a.task_id)) || (res && res.task_id); if (id) PoPickup.syncTask_(id); } catch (e) {}
        return res;
      };
      x.fn.__pu = 1;
    } catch (e) {}
  });

  /* IT diterima di gudang peminta -> pick up otomatis SAMPAI */
  /* po.itRcv (Terima IT + No PO) memanggil doc.it.receive di dalamnya, jadi cukup satu pembungkus ini */
  ['doc.it.receive'].forEach(function(name){
    try {
      var x = API && API[name]; if (!x || x.fn.__pu) return;
      var f0 = x.fn;
      x.fn = function(a){
        var res = f0(a);
        try { if (a && a.doc_id) PoPickup.syncIt_(a.doc_id); } catch (e) {}
        return res;
      };
      x.fn.__pu = 1;
    } catch (e) {}
  });

  try {
    if (API) {
      var add = function(k, v){ if (!API[k]) API[k] = v; };
      add('pu.list',   {p: 'pomon', fn: function(a){ return PoPickup.list(a); }});
      add('pu.minta',  {w: 1, p: 'pomon', fn: function(a){ return PoPickup.minta(a); }});
      add('pu.assign', {w: 1, p: 'dispatch', fn: function(a){ return PoPickup.assign(a); }});
      add('pu.ambil',  {w: 1, fn: function(a){ return PoPickup.ambil(a); }});
      add('pu.kirim',  {w: 1, fn: function(a){ return PoPickup.kirim(a); }});
      add('pu.sampai', {w: 1, fn: function(a){ return PoPickup.sampai(a); }});
      add('pu.batal',  {w: 1, fn: function(a){ return PoPickup.batal(a); }});
    }
  } catch (e) {}
})();
