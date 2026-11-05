/** FotoItem.gs - foto contoh barang di layar Ledger. Tiga lapis, urut otomatis:
 *   1. WEB    : dicari sendiri di katalog wahanasafety.com berdasarkan kode item.
 *   2. MANUAL : kalau kode tidak ketemu di katalog, tempel link produk / link gambar.
 *   3. UPLOAD : foto sendiri dari kamera atau galeri (disimpan di Drive).
 *  Berdiri sendiri: Config.gs / Core.gs / Api.gs tidak diubah. Letakkan DI BAWAH Core.gs dan Api.gs.
 *  Hasil pencarian disimpan di tabel baru ITEM_FOTO supaya tidak mencari ulang tiap buka layar
 *  (termasuk yang tidak ketemu, src NONE; tekan "Cari ulang" untuk memaksa cari lagi).
 */
var FotoItem = {
  TAB: 'ITEM_FOTO',
  WEB: 'https://www.wahanasafety.com',
  ensure_: function(){ try { God.ensure_([FotoItem.TAB]); } catch (e) {} },

  /** link pencarian katalog untuk satu kode (dipakai tombol "Cari di katalog") */
  cariUrl_: function(code){ return FotoItem.WEB + '/produk?search=' + encodeURIComponent(str_(code)) + '&sort_by=nama&sort_order=asc'; },

  norm_: function(s){ return str_(s).toUpperCase().replace(/[^A-Z0-9]/g, ''); },

  row_: function(code){
    FotoItem.ensure_();
    var c = str_(code).toUpperCase();
    return Db.where(FotoItem.TAB, function(r){ return str_(r.item).toUpperCase() === c; })[0] || null;
  },

  simpan_: function(code, url, nama, src){
    FotoItem.ensure_();
    var c = str_(code).toUpperCase();
    Db.where(FotoItem.TAB, function(r){ return str_(r.item).toUpperCase() === c; }).forEach(function(r){ Db.remove(FotoItem.TAB, r); });
    return Db.insert(FotoItem.TAB, {item: c, url: str_(url), nama: str_(nama).slice(0, 200), src: src || 'NONE', by: who_(), at: nowStr_()});
  },

  /** ambil isi halaman katalog; Inertia menaruh data produk di atribut data-page */
  html_: function(url){
    try {
      var r = UrlFetchApp.fetch(url, {muteHttpExceptions: true, followRedirects: true, validateHttpsCertificates: true});
      if (r.getResponseCode() !== 200) return '';
      return r.getContentText();
    } catch (e) { return ''; }
  },
  json_: function(html){
    var m = /data-page="([^"]*)"/.exec(String(html || ''));
    if (!m) return null;
    var s = m[1].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    try { return JSON.parse(s); } catch (e) { return null; }
  },
  /** daftar {nama, foto, slug} dari satu halaman katalog, apa pun bentuk propsnya */
  produk_: function(html){
    var out = [], j = FotoItem.json_(html);
    function tarik(arr){ (arr || []).forEach(function(p){ if (p && p.foto) out.push({nama: str_(p.nama || p.name), foto: str_(p.foto), slug: str_(p.slug)}); }); }
    if (j && j.props) {
      var pr = j.props.products || j.props.produk || j.props.produks || null;
      if (pr && pr.data) tarik(pr.data); else if (Array.isArray(pr)) tarik(pr);
      if (!out.length && j.props.product && j.props.product.foto) tarik([j.props.product]);
      if (!out.length && j.props.produk && j.props.produk.foto) tarik([j.props.produk]);
    }
    if (!out.length) {                                        /* cadangan: ambil pasangan nama+foto apa adanya */
      var re = /"nama":"([^"]{2,200})"[^{}]{0,400}?"foto":"([^"]{3,200})"/g, m;
      while ((m = re.exec(String(html || ''))) && out.length < 30) out.push({nama: m[1], foto: m[2], slug: ''});
    }
    return out;
  },
  /** foto -> URL gambar penuh */
  imgUrl_: function(foto){
    var f = str_(foto);
    if (!f) return '';
    if (/^https?:\/\//i.test(f)) return f;
    return FotoItem.WEB + '/storage/' + f.replace(/^\/+/, '');
  },

  /** LAPIS 1: cari sendiri di katalog. Hanya diterima bila nama produk memuat kode itemnya,
   *  supaya tidak salah pasang foto (katalog tidak menyimpan kode SAP). */
  cari_: function(code){
    var c = FotoItem.norm_(code);
    if (c.length < 4) return null;
    var list = FotoItem.produk_(FotoItem.html_(FotoItem.cariUrl_(code)));
    for (var i = 0; i < list.length; i++) {
      if (FotoItem.norm_(list[i].nama).indexOf(c) >= 0) return {url: FotoItem.imgUrl_(list[i].foto), nama: list[i].nama};
    }
    return null;
  },

  /** dipakai layar: isi foto satu item (cari otomatis sekali, lalu dari tabel) */
  get: function(a){
    need_('ledger'); a = a || {};
    var code = str_(a.item).toUpperCase(); assert_(code, 'Kode item wajib diisi');
    var r = FotoItem.row_(code), paksa = bool_(a.ulang);
    if (!r || (paksa && str_(r.src) !== 'UPLOAD' && str_(r.src) !== 'MANUAL')) {
      var w = FotoItem.cari_(code);
      r = FotoItem.simpan_(code, w ? w.url : '', w ? w.nama : '', w ? 'WEB' : 'NONE');
    }
    return {item: code, url: str_(r.url), nama: str_(r.nama), src: str_(r.src) || 'NONE', by: str_(r.by), at: str_(r.at), cari: FotoItem.cariUrl_(code)};
  },

  /** LAPIS 2: tempel link - boleh link halaman produk, link gambar, atau nama file foto katalog */
  set: function(a){
    need_('ledger'); a = a || {};
    var code = str_(a.item).toUpperCase(), link = str_(a.link);
    assert_(code, 'Kode item wajib diisi'); assert_(link, 'Link produk atau link gambar wajib diisi');
    var url = '', nama = str_(a.nama);
    if (/\.(jpe?g|png|webp|gif)(\?|$)/i.test(link) || /^produk-fotos\//i.test(link)) url = FotoItem.imgUrl_(link);
    else {
      assert_(/^https?:\/\//i.test(link), 'Link harus diawali http:// atau https://, atau tempel langsung link gambarnya');
      var list = FotoItem.produk_(FotoItem.html_(link));
      assert_(list.length, 'Foto tidak terbaca dari link itu. Buka produknya, klik kanan gambar, "Copy image address", lalu tempel link gambar itu.');
      url = FotoItem.imgUrl_(list[0].foto); if (!nama) nama = list[0].nama;
    }
    var r = FotoItem.simpan_(code, url, nama, 'MANUAL');
    return {item: code, url: str_(r.url), nama: str_(r.nama), src: 'MANUAL', by: r.by, at: r.at, cari: FotoItem.cariUrl_(code)};
  },

  /** LAPIS 3: foto sendiri (kamera / galeri). Gambarnya disimpan langsung di kolom url sebagai data URL,
   *  BUKAN link Google Drive: link Drive (drive.google.com/uc?export=view) sudah tidak bisa dipasang di <img>
   *  sejak Google menutup hotlink, jadi fotonya tidak pernah muncul. Layar sudah mengecilkan fotonya dulu
   *  sebelum dikirim, jadi ukurannya aman untuk satu sel sheet. */
  MAKS: 45000,
  upload: function(a){
    need_('ledger'); a = a || {};
    var code = str_(a.item).toUpperCase(); assert_(code, 'Kode item wajib diisi');
    var d = str_(a.data);
    assert_(/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+\/=]+$/i.test(d), 'Format foto tidak dikenal. Pakai foto JPG atau PNG.');
    assert_(d.length <= FotoItem.MAKS, 'Foto terlalu besar untuk disimpan (' + Math.round(d.length / 1024) + ' KB). Coba foto lain.');
    var r = FotoItem.simpan_(code, d, str_(a.nama), 'UPLOAD');
    return {item: code, url: str_(r.url), nama: str_(r.nama), src: 'UPLOAD', by: r.by, at: r.at, cari: FotoItem.cariUrl_(code)};
  },

  many: function(a){
    need_('ledger'); FotoItem.ensure_();
    var want = {}, out = {};
    (Array.isArray((a || {}).items) ? a.items : []).slice(0, 200).forEach(function(c){ want[str_(c).toUpperCase()] = 1; });
    Db.all(FotoItem.TAB).forEach(function(r){
      var c = str_(r.item).toUpperCase();
      if (want[c] && str_(r.url)) out[c] = {url: str_(r.url), src: str_(r.src), nama: str_(r.nama)};
    });
    return out;
  },

  del: function(a){
    need_('ledger'); FotoItem.ensure_();
    var c = str_((a || {}).item).toUpperCase(); assert_(c, 'Kode item wajib diisi');
    Db.where(FotoItem.TAB, function(r){ return str_(r.item).toUpperCase() === c; }).forEach(function(r){ Db.remove(FotoItem.TAB, r); });
    return {item: c, url: '', nama: '', src: 'NONE', cari: FotoItem.cariUrl_(c)};
  }
};

/** ===== Pendaftaran mandiri ===== */
(function(){
  var NAME = 'ITEM_FOTO', PK = 'foto_id';
  var SPEC = 'foto_id:id, item:text*, url:text, nama:text, src:text, by:text, at:datetime';
  function col_(sp){
    var s = sp.trim(), req = false;
    if (s.charAt(s.length - 1) === '*') { req = true; s = s.slice(0, -1); }
    var i = s.indexOf(':'), c = {name: s.slice(0, i), req: req}, t = s.slice(i + 1), m = t.match(/^enum\((.*)\)$/);
    if (m) { c.type = 'enum'; c.values = m[1].split('|'); } else c.type = t;
    return c;
  }
  try {
    if (!ID_FORMAT[NAME]) ID_FORMAT[NAME] = ['IF', 6];
    if (!TABLE_DEFS.some(function(x){ return x[0] === NAME; })) TABLE_DEFS.push([NAME, PK, SPEC]);
    if (!SCHEMA[NAME]) {
      var cols = SPEC.split(',').map(col_);
      SCHEMA[NAME] = {name: NAME, pk: PK, cols: cols, colNames: cols.map(function(c){ return c.name; }), colMap: cols.reduce(function(a, c){ a[c.name] = c; return a; }, {})};
    }
    try { Peng.lazy_ = Peng.lazy_ || []; if (Peng.lazy_.indexOf(NAME) < 0) Peng.lazy_.push(NAME); } catch (e) {}
  } catch (e) {}

  try {
    if (API) {
      /* w:1 WAJIB untuk fungsi yang menulis: tanpa itu Api.gs tidak memanggil Db.flush(),
         barisnya dibuang di akhir request dan fotonya hilang lagi saat keluar layar. */
      if (!API['item.foto']) API['item.foto'] = {w: 1, p: 'ledger', fn: function(a){ return FotoItem.get(a); }};
      if (!API['item.fotoSet']) API['item.fotoSet'] = {w: 1, p: 'ledger', fn: function(a){ return FotoItem.set(a); }};
      if (!API['item.fotoUpload']) API['item.fotoUpload'] = {w: 1, p: 'ledger', fn: function(a){ return FotoItem.upload(a); }};
      if (!API['item.fotoMany']) API['item.fotoMany'] = {p: 'ledger', fn: function(a){ return FotoItem.many(a); }};
      if (!API['item.fotoDel']) API['item.fotoDel'] = {w: 1, p: 'ledger', fn: function(a){ return FotoItem.del(a); }};
    }
  } catch (e) {}
})();
