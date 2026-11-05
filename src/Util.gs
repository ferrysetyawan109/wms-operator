/** Util.gs - fungsi bantu kecil. */
function tz_(){ try { return Session.getScriptTimeZone() || 'Asia/Makassar'; } catch(e){ return 'Asia/Makassar'; } }
function nowStr_(){ return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm:ss'); }
function todayStr_(){ return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'); }
function fmtDate_(d){ return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd'); }
function fmtDateTime_(d){ return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd HH:mm:ss'); }
function ymd_(){ return Utilities.formatDate(new Date(), tz_(), 'yyMM'); }
function parseDay_(s){ s = String(s||'').slice(0,10); var p = s.split('-'); return Date.UTC(+p[0], (+p[1])-1, +p[2]); }
function daysBetween_(a, b){ return Math.round((parseDay_(b) - parseDay_(a)) / 86400000); }
function addDays_(s, n){ var t = parseDay_(s) + n*86400000; var d = new Date(t); return d.getUTCFullYear() + '-' + ('0'+(d.getUTCMonth()+1)).slice(-2) + '-' + ('0'+d.getUTCDate()).slice(-2); }
function hoursBetween_(a, b){ // 'yyyy-MM-dd HH:mm:ss'
  function p(s){ s = String(s).replace(' ','T'); return new Date(s + (s.length<=10?'T00:00:00':'')).getTime(); }
  return (p(b) - p(a)) / 3600000;
}
function num_(v){ if (v === '' || v === null || v === undefined) return 0; var n = typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g,'')); return isNaN(n) ? 0 : n; }
function round_(v, d){ var f = Math.pow(10, d==null?4:d); return Math.round((v + 1e-12) * f) / f; }
function str_(v){ return (v === null || v === undefined) ? '' : String(v).trim(); }
/** kode barang saja: bila tempelan berisi "KODE<TAB>nama", ambil kodenya */
function code_(v){ return str_(v).split(/[\t\r\n]/)[0].trim(); }
function bool_(v){ return v === true || v === 'Y' || v === 'y' || v === 'TRUE' || v === 'true' || v === 1 || v === '1'; }
function assert_(cond, msg){ if (!cond) throw new Error(msg); }
function uniq_(arr){ var s = {}, o = []; arr.forEach(function(x){ if (!s[x]) { s[x] = 1; o.push(x); } }); return o; }
function sumBy_(arr, f){ return arr.reduce(function(a, x){ return a + num_(f(x)); }, 0); }
function groupBy_(arr, f){ var o = {}; arr.forEach(function(x){ var k = f(x); (o[k] = o[k] || []).push(x); }); return o; }
function jsonParse_(s, d){ try { return s ? JSON.parse(s) : d; } catch(e){ return d; } }
function hashStr_(s){
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8);
  return d.map(function(b){ var v = (b < 0 ? b + 256 : b).toString(16); return v.length === 1 ? '0' + v : v; }).join('');
}
function newToken_(){ return Utilities.getUuid().replace(/-/g,'') + Utilities.getUuid().replace(/-/g,''); }
function r0_(n){ return Math.round(n); }
function r1_(n){ return Math.round(n * 10) / 10; }
/** 'dd/mm/yyyy' | 'yyyy-mm-dd' | Date -> 'yyyy-mm-dd' ('' bila tak terbaca) */
function normDate_(v){
  if (v instanceof Date) return fmtDate_(v);
  var s = String(v === null || v === undefined ? '' : v).trim(); if (!s) return '';
  var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s); if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  m = /^(\d{1,2})[\/. -]([A-Za-z]{3})[A-Za-z]*[\/. -](\d{2,4})/.exec(s);   // 09-Okt-2026
  if (m) { var MON = {jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12}, mo = MON[m[2].toLowerCase()]; if (mo) return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + ('0' + mo).slice(-2) + '-' + ('0' + m[1]).slice(-2); }
  m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/.exec(s);
  if (m) { var y = m[3].length === 2 ? '20' + m[3] : m[3]; return y + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2); }
  return '';
}
/** angka gaya Indonesia ('12.000,00') atau biasa ('12000.5') */
function numId_(v){
  if (typeof v === 'number') return v; var s = String(v === null || v === undefined ? '' : v).trim(); if (!s) return 0;
  if (/,\d{1,2}$/.test(s) && /\./.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  else if (/,/.test(s) && !/\./.test(s)) s = /,\d{1,2}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
  else s = s.replace(/,/g, '');
  var n = parseFloat(s); return isNaN(n) ? 0 : n;
}
