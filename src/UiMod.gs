/** UiMod.gs - menu yang jarang dibuka dimuat saat diklik, bukan saat aplikasi dibuka.
 *  Index.html jadi sekitar 40% lebih kecil. Kode menu dipindah ke file HTML terpisah (Mod_*.html) dan
 *  diambil sekali per sesi lewat API ui.mod, sama seperti Monitoring PO (PoMonUI.html).
 *  Login, menu, data, dan izin tidak berubah.
 *
 *  File yang harus ada di project (Tambah > HTML, nama persis):
 *   Mod_titipan, Mod_kendaraan, Mod_manual, Mod_inbound, Mod_manager, Mod_drvmap, Mod_aset
 */
var UiMod = {
  NAMA: ['titipan', 'kendaraan', 'manual', 'inbound', 'manager', 'drvmap', 'aset'],
  ambil: function(a){
    var n = str_(a && a.name).toLowerCase();
    assert_(UiMod.NAMA.indexOf(n) >= 0, 'Modul tidak dikenal: ' + n);
    var html = '';
    try { html = HtmlService.createHtmlOutputFromFile('Mod_' + n).getContent(); }
    catch (e) { throw new Error('File Mod_' + n + ' belum ditambahkan ke project Apps Script'); }
    return {name: n, html: html};
  }
};
(function(){
  try { if (API && !API['ui.mod']) API['ui.mod'] = {fn: function(a){ return UiMod.ambil(a); }}; } catch (e) {}
  /* akun FINANCE (titipan) dan INVENTORY (stok manual) hanya boleh memanggil daftar fungsi tertentu */
  try { if (typeof FIN_API !== 'undefined' && FIN_API.indexOf('ui.mod') < 0) FIN_API.push('ui.mod'); } catch (e) {}
  try { if (typeof INV_API !== 'undefined' && INV_API.indexOf('ui.mod') < 0) INV_API.push('ui.mod'); } catch (e) {}
})();
