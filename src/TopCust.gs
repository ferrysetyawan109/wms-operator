/** TopCust.gs - 10 besar customer pada Laporan Harian (rentang tanggal yang sama dengan laporan).
 *  Mengambil angka dari Daily.report (DO customer saja, IT keluar tidak dihitung; sama dengan pesan WhatsApp harian), jadi angkanya selalu sama dengan laporan.
 *  Mendaftarkan API 'report.top' sendiri, jadi Api.gs tidak perlu diubah. Letakkan di BAWAH Api.gs dan Report.gs. */
var TopCust = {
  /** a: {from, to, limit}. limit bawaan 10 (maks 500, dipakai layar 'Semua gudang' untuk menggabungkan). Urut qty keluar terbesar, lalu jumlah DO. */
  top: function(a){
    need_('report'); a = a || {}; var lim = Math.min(Math.max(Math.round(num_(a.limit)) || 10, 1), 500);
    var r = Daily.report({from: a.from, to: a.to, type: 'DO'}), by = {}, tq = 0, tn = 0;
    r.rows.forEach(function(x){
      if (x.kind !== 'DO') return;
      var o = by[x.customer] || (by[x.customer] = {customer: x.customer, do_count: 0, qty: 0});
      o.do_count += x.do_count; o.qty = round_(o.qty + num_(x.qty)); tq += num_(x.qty); tn += x.do_count;
    });
    var all = Object.keys(by).map(function(k){ return by[k]; }).sort(function(x, y){ return y.qty - x.qty || y.do_count - x.do_count; });
    var rows = all.slice(0, lim).map(function(o, i){ o.rank = i + 1; o.pct = tq > 0 ? Math.round(o.qty / tq * 1000) / 10 : 0; return o; });
    return {from: r.from, to: r.to, rows: rows, n_customer: all.length, total_qty: round_(tq), total_do: tn, top_qty: round_(rows.reduce(function(s, o){ return s + o.qty; }, 0)), truncated: r.total_rows > r.rows.length};
  }
};
(function(){
  if (typeof API !== 'undefined' && !API['report.top']) API['report.top'] = {p: 'report', fn: function(a){ return TopCust.top(a); }};
  try { if (REP_WH_API.indexOf('report.top') < 0) REP_WH_API.push('report.top'); } catch (e) {}
})();
