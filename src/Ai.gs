/** Ai.gs - Minta AI (Claude / ChatGPT) membuatkan patch. Hanya untuk Mode Manager+.
 *  Yang dikirim ke penyedia AI: permintaan kamu, format patch, dan NAMA tabel + kolom (bukan isi data).
 *  Hasil AI tidak pernah langsung berlaku: masuk editor Patch, lalu harus Cek, Pratinjau, dan Pasang oleh Manager.
 *  Kunci API disimpan di Script Properties (tidak di sheet, tidak pernah dikirim ke layar). */
var AI_PROVIDERS = {
  claude: {label: 'Claude', prop: 'ANTHROPIC_API_KEY', cfg: 'AI_MODEL_CLAUDE', def: 'claude-sonnet-5-5'},
  openai: {label: 'ChatGPT', prop: 'OPENAI_API_KEY', cfg: 'AI_MODEL_OPENAI', def: 'gpt-4o'}
};

var Ai = {
  prov_: function(id){ var p = AI_PROVIDERS[str_(id)]; assert_(p, 'Penyedia AI tidak dikenal (claude / openai)'); return p; },
  key_: function(p){ return PropertiesService.getScriptProperties().getProperty(p.prop) || ''; },
  model_: function(p){ return Cfg.get(p.cfg) || p.def; },
  status: function(){
    return {max_per_jam: Cfg.num('AI_MAX_PER_JAM') || 20, providers: Object.keys(AI_PROVIDERS).map(function(id){ var p = AI_PROVIDERS[id], k = Ai.key_(p); return {id: id, label: p.label, has_key: !!k, hint: k ? '••••' + k.slice(-4) : '', model: Ai.model_(p), default_model: p.def}; })};
  },
  setKey: function(a){
    God.gate_(); var p = Ai.prov_(a.provider), k = str_(a.key), P = PropertiesService.getScriptProperties();
    if (!k) { P.deleteProperty(p.prop); return {ok: true, removed: true}; }
    assert_(k.length >= 20 && k.length <= 300 && /^[A-Za-z0-9_\-\.]+$/.test(k), 'Format kunci API tidak dikenal. Salin utuh dari konsol penyedia, tanpa spasi.');
    P.setProperty(p.prop, k); return {ok: true, hint: '••••' + k.slice(-4)};
  },
  setModel: function(a){
    God.gate_(); var p = Ai.prov_(a.provider), m = str_(a.model);
    assert_(/^[A-Za-z0-9._:\-]{3,60}$/.test(m), 'Nama model tidak valid');
    var r = Peng.put_('Model AI ' + p.label + ' diubah ke ' + m, (function(){ var o = {}; o[p.cfg] = m; return o; })()); return {ok: true, changed: r.changed};
  },
  system_: function(){
    return 'Kamu membantu membuat "patch" untuk aplikasi gudang WMS FIX42 (Google Apps Script). Patch adalah SATU objek JSON dengan format di bawah.\n\n' + Patch.helpText_() +
      '\n\nATURAN: balas HANYA dengan JSON patch yang valid (tanpa penjelasan, tanpa markdown). Pakai hanya tabel dan kolom pada daftar. Jangan menambah fitur di luar format. Isi "id" dengan huruf kecil dan tanda hubung. Gunakan bahasa Indonesia untuk label. Untuk aksi yang mengubah stok, pakai halaman "action" dengan op doc.save (jalur resmi), jangan akal-akalan lain. Bila permintaan tidak bisa dipenuhi dengan format ini, balas JSON patch bertipe info yang menjelaskan batasnya di "body".';
  },
  fetch_: function(p, system, msgs){
    var key = Ai.key_(p); assert_(key, 'Kunci API ' + p.label + ' belum dipasang (Pengaturan AI di tab Patch).');
    var model = Ai.model_(p), url, headers, body;
    if (p === AI_PROVIDERS.claude) { url = 'https://api.anthropic.com/v1/messages'; headers = {'x-api-key': key, 'anthropic-version': '2023-06-01'}; body = {model: model, max_tokens: 4096, system: system, messages: msgs}; }
    else { url = 'https://api.openai.com/v1/chat/completions'; headers = {Authorization: 'Bearer ' + key}; body = {model: model, messages: [{role: 'system', content: system}].concat(msgs)}; }
    var res = UrlFetchApp.fetch(url, {method: 'post', contentType: 'application/json', headers: headers, payload: JSON.stringify(body), muteHttpExceptions: true}), code = res.getResponseCode(), txt = res.getContentText(), js = null;
    try { js = JSON.parse(txt); } catch (e) {}
    if (code < 200 || code >= 300) { var em = js && js.error && (js.error.message || js.error.type) || txt.slice(0, 160); throw new Error(p.label + ' menolak permintaan (' + code + '): ' + String(em).replace(key, '***').slice(0, 220)); }
    var out, u;
    if (p === AI_PROVIDERS.claude) { out = (js.content || []).filter(function(c){ return c.type === 'text'; }).map(function(c){ return c.text; }).join(''); u = {in: (js.usage || {}).input_tokens || 0, out: (js.usage || {}).output_tokens || 0}; }
    else { out = (((js.choices || [])[0] || {}).message || {}).content || ''; u = {in: (js.usage || {}).prompt_tokens || 0, out: (js.usage || {}).completion_tokens || 0}; }
    assert_(out, p.label + ' tidak mengembalikan jawaban');
    return {text: out, usage: u, model: model};
  },
  extract_: function(t){
    t = String(t || '').replace(/```(?:json)?/gi, '');
    var i = t.indexOf('{'), j = t.lastIndexOf('}'); if (i < 0 || j <= i) return null;
    try { return JSON.parse(t.slice(i, j + 1)); } catch (e) { return null; }
  },
  limit_: function(){
    var max = Cfg.num('AI_MAX_PER_JAM') || 20, c = CacheService.getScriptCache(), k = 'AI:' + String(who_()).toLowerCase() + ':' + nowStr_().slice(0, 13), n = num_(c.get(k));
    assert_(n < max, 'Batas ' + max + ' permintaan AI per jam tercapai. Coba lagi nanti (atau naikkan AI_MAX_PER_JAM di config).');
    c.put(k, String(n + 1), 3700);
  },
  /** a: {provider, prompt, current?} -> {spec, check, provider, model, attempts, usage} */
  patch: function(a){
    God.gate_(); var p = Ai.prov_(a.provider), prompt = str_(a.prompt);
    assert_(prompt.length >= 8 && prompt.length <= 3000, 'Tulis kebutuhan dengan jelas (8 sampai 3000 karakter)');
    assert_(Ai.key_(p), 'Kunci API ' + p.label + ' belum dipasang (Pengaturan AI di tab Patch).');
    Ai.limit_();
    var cur = str_(a.current).slice(0, 15000), sys = Ai.system_(), msgs = [{role: 'user', content: (cur ? 'PATCH SAAT INI (ubah sesuai permintaan, pertahankan "id" bila hanya revisi):\n' + cur + '\n\nPERMINTAAN:\n' : 'PERMINTAAN:\n') + prompt}], tok = {in: 0, out: 0}, last = null, chk = null, spec = null, model = '';
    for (var n = 1; n <= 2; n++) {
      last = Ai.fetch_(p, sys, msgs); tok.in += last.usage.in; tok.out += last.usage.out; model = last.model;
      spec = Ai.extract_(last.text);
      if (!spec) { chk = {ok: false, errors: ['Jawaban AI bukan JSON yang bisa dibaca'], warns: [], summary: null}; }
      else { chk = Patch.check({spec: JSON.stringify(spec)}); if (chk.ok) break; }
      if (n < 2) { msgs.push({role: 'assistant', content: last.text}); msgs.push({role: 'user', content: 'Patch belum valid:\n- ' + chk.errors.slice(0, 8).join('\n- ') + '\n\nPerbaiki dan balas HANYA JSON patch yang valid.'}); }
    }
    return {provider: a.provider, label: p.label, model: model, attempts: n > 2 ? 2 : n, usage: tok, spec: spec ? JSON.stringify(spec, null, 2) : last.text, check: chk};
  }
};
