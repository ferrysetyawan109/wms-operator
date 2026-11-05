/** Halaman tracking umum (tanpa login): hanya baca, dibuka lewat link berkode acak. Tanpa qty, harga, dan nama operator. Penerima ditampilkan untuk DO diterima; foto bukti terima hanya muncul bila yang dicari nomor PO/SO/DO persis (bukan pencarian nama sales/customer). */
var Pub = {
  KEY: 'PUBLIC_TRACK_KEY',
  key_: function(){ return str_(Cfg.get(Pub.KEY)); },
  ok_: function(k){ var s = Pub.key_(); k = str_(k); if (!s || k.length !== s.length) return false; var d = 0; for (var i = 0; i < s.length; i++) d |= s.charCodeAt(i) ^ k.charCodeAt(i); return d === 0; },
  url_: function(){ var k = Pub.key_(); if (!k) return ''; var base = ''; try { base = ScriptApp.getService().getUrl(); } catch (e) {} return (base || '(alamat web app)') + '?t=' + k; },
  info: function(){ need_('config'); return {on: !!Pub.key_(), url: Pub.url_()}; },
  make: function(){ need_('config'); Cfg.set(Pub.KEY, Utilities.getUuid().replace(/-/g, '').slice(0, 20)); return {on: true, url: Pub.url_()}; },
  off: function(){ need_('config'); Cfg.set(Pub.KEY, ''); return {on: false, url: ''}; },
  /** penerima + foto bukti terima (hanya URL foto Drive milik WMS) */
  proof_: function(docId){
    var d = Db.get('DOC', docId); if (!d) return {by: '', photo: ''};
    var t = Db.where('DRIVER_TASK', function(k){ return k.doc_id === docId && k.status !== 'CANCELLED'; }).sort(function(a, b){ return a.created_at < b.created_at ? 1 : -1; })[0];
    var u = str_(d.pod_url || (t && t.pod_url) || ''), m = /drive\.google\.com\/(?:uc\?[^ ]*?id=|file\/d\/|thumbnail\?id=)([A-Za-z0-9_-]{10,})/.exec(u);
    return {by: str_(d.received_by || (t && t.received_by) || ''), photo: m ? m[1] : ''};
  },
  /** 6 tahap yang mudah dibaca: 0 order masuk .. 5 diterima */
  stage_: function(pos){ return pos <= 0 ? 0 : pos === 1 ? 1 : pos <= 4 ? 2 : pos === 5 ? 3 : pos === 6 ? 4 : 5; },
  search: function(key, q, flt){
    if (!Pub.ok_(key)) return {error: 'Link tidak berlaku. Minta link terbaru ke Admin.'};
    q = str_(q); flt = '';
    if (q.length < 3) return {rows: [], total: 0, q: q, now: nowStr_(), short: true};
    var held = {}; Db.where('DRIVER_TASK', function(t){ return t.status === 'HOLD' && t.doc_id; }).forEach(function(t){ held[t.doc_id] = 1; });
    var r = Resi.search({q: q, limit: 400, all: true}), out = [], ql = q.toLowerCase(), exact = function(x){ return [x.doc_no, x.so_no, x.po].some(function(v){ return v && String(v).toLowerCase() === ql; }); };
    r.rows.forEach(function(x){
      var st = Pub.stage_(x.pos), sel = st === 5, kirim = st === 4;
      if (flt === 'PROSES' && (st >= 4)) return;
      if (flt === 'KIRIM' && !kirim) return;
      if (flt === 'SELESAI' && !sel) return;
      var row = {kind: x.kind, so_no: x.so_no, doc_no: x.doc_no, po: x.po, customer: x.customer, sales: x.sales, stage: st, label: x.label, at: x.at || '', date: x.date || '', carrier: x.carrier || '', hold: !!(x.doc_id && held[x.doc_id] && !sel)};
      if (sel && x.doc_id) { var pr = Pub.proof_(x.doc_id); row.received_by = pr.by; if (exact(x)) row.photo = pr.photo; }
      out.push(row);
    });
    var total = out.length; return {rows: out.slice(0, 30), total: total, q: q, now: nowStr_()};
  }
};
/** dipanggil dari halaman umum lewat google.script.run */
function publicTrack(key, q, flt){ try { return Pub.search(key, q, flt); } catch (e) { return {error: 'Gagal memuat: ' + String(e && e.message || e).slice(0, 120)}; } }
