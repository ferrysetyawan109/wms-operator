/** Api.gs - pintu masuk: login, rpc (whitelist), doGet. Satu lock untuk tulis; Db.flush bila sukses, Db.discard bila error. */
var API = {
  'report.daily':    {p: 'report', fn: function(a){ return Daily.report(a); }},
  'prod.report':    {p: 'report', fn: function(a){ return Prod.report(a); }},
  'report.trend':    {p: 'report', fn: function(a){ return Daily.trend(a); }},
  'sales.track':     {p: 'salestrack', fn: function(a){ return SalesTrack.list(a); }},
  'resi.search':     {p: 'salestrack', fn: function(a){ return Resi.search(a); }},
  'manual.list':     {p: 'manual', fn: function(a){ return Manual.list(a); }},
  'manual.rekap':    {p: 'manual', fn: function(a){ return Manual.rekap(a); }},
  'manual.bulk':     {w: 1, p: 'manual', fn: function(a){ return Manual.bulk(a); }},
  'manual.link':     {p: 'users', fn: function(a){ return Manual.link(); }},
  'notif.list':      {fn: function(){ return Notif.list(); }},
  'notif.read':      {w: 1, fn: function(a){ return Notif.read(a); }},
  'manual.dash':     {p: 'pakai', fn: function(a){ return Manual.dash(a); }},
  'manual.harian':   {p: 'manual', fn: function(a){ return Manual.harian(a); }},
  'manual.save':     {w: 1, p: 'manual', fn: function(a){ return Manual.save(a); }},
  'manual.void':     {w: 1, p: 'void', fn: function(a){ return Manual.void(a); }},
  'pub.info':        {p: 'config', fn: function(){ return Pub.info(); }},
  'pub.make':        {w: 1, p: 'config', fn: function(){ return Pub.make(); }},
  'pub.off':         {w: 1, p: 'config', fn: function(){ return Pub.off(); }},
  'resi.detail':     {p: 'salestrack', fn: function(a){ return Resi.detail(a); }},
  'photo.data':      {fn: function(a){ return Photo.data(a); }},
  'photo.upload':    {fn: function(a){ return Photo.upload(a); }},
  'doin.data':       {p: 'doin', fn: function(){ return DoInput.data(); }},
  'doin.plan':       {p: 'doin', fn: function(a){ return DoInput.plan(a); }},
  'doin.save':       {w: 1, p: 'doin', fn: function(a){ return DoInput.save(a); }},
  'doc.bulk':        {w: 1, p: 'doc', fn: function(a){ return DocGrid.bulk(a); }},
  'so.itemInfo':     {p: 'so', fn: function(x){ return SoGrid.itemInfo(x); }},
  'so.bulk':         {w: 1, fn: function(a){ return SoGrid.bulk(a); }},
  'so.load':         {fn: function(a){ return SoGrid.load(a); }},
  'change.request':  {w: 1, fn: function(a){ return Change.request(a); }},
  'change.list':     {fn: function(a){ return Change.list(a); }},
  'change.decide':   {w: 1, fn: function(a){ return Change.decide(a); }},
  'change.direct':   {w: 1, fn: function(a){ return God.record_('KOREKSI ' + a.kind, str_(a.ref_no), str_(a.reason), function(){ return Change.direct(a); }); }},
  'label.find':      {p: 'tarif', fn: function(a){ return Label.find(a); }},
  'tarif.list':      {p: 'tarif', fn: function(a){ return Tarif.list(a); }},
  'tarif.upload':    {w: 1, fn: function(a){ return Tarif.upload(a); }},
  'tarif.recommend': {p: 'tarif', fn: function(a){ return Tarif.recommend(a); }},
  'home.summary':    {fn: function(a){ return Home.summary(a); }},
  'kpi.team':        {fn: function(a){ return Kpi.team(a); }},
  'cfg.get':         {fn: function(){ var c = Cfg.all(), o = []; DEFAULT_CONFIG.forEach(function(r){ o.push({key: r[0], value: c[r[0]], note: r[2]}); }); return o; }},
  'cfg.set':         {w: 1, fn: function(a){ need_('config'); assert_(DEFAULT_CONFIG.some(function(r){ return r[0] === a.key; }), 'Key tidak dikenal'); var zr = {CHECK_FOTO_WAJIB: [0, 1, 'Isi 0 atau 1'], FOTO_ITEM_MAX: [0, 2, 'Isi 0, 1 atau 2'], FOTO_PACK_MAX: [0, 5, 'Isi 0 sampai 5']}[a.key]; if (zr) assert_(String(a.value).trim() !== '' && num_(a.value) >= zr[0] && num_(a.value) <= zr[1] && Math.floor(num_(a.value)) === num_(a.value), zr[2]); else assert_(num_(a.value) > 0, 'Isi angka lebih dari 0'); Cfg.set(a.key, num_(a.value)); return true; }},
  'carrier.list':    {fn: function(){ return Carrier.list(); }},
  'carrier.save':    {w: 1, fn: function(a){ return Carrier.save(a); }},
  'me.profile':      {fn: function(){ return Profile.of_(CTX.user.email); }},
  'me.profileSave':  {w: 1, fn: function(a){ return Profile.saveMe(a); }},
  'users.list':      {fn: function(){ return Users.list(); }},
  'users.save':      {w: 1, fn: function(a){ return Users.save(a); }},
  'users.resetPin':  {w: 1, fn: function(a){ return Users.resetPin(a); }},
  'users.resetAll':  {w: 1, fn: function(a){ return Users.resetAll(a); }},
  'user.changePin':  {w: 1, fn: function(a){ var u = CTX.user; assert_(u.pin_hash === Auth.hash(u.email, String(a.old_pin)), 'PIN lama salah'); Auth.setPin(u.email, a.new_pin); return true; }},
  'so.list':         {fn: function(a){ return So.list(a); }},
  'so.detail':       {fn: function(a){ return So.detail(a.so_no); }},
  'so.save':         {w: 1, fn: function(a){ return So.save(a); }},
  'so.paste':        {w: 1, fn: function(a){ return So.paste(a); }},
  'so.validate':     {w: 1, fn: function(a){ return So.validate(a); }},
  'so.validateLines': {w: 1, fn: function(a){ return So.validateLines(a); }},
  'so.hold':         {w: 1, fn: function(a){ return So.hold(a); }},
  'so.tutupsisa':    {w: 1, p: 'doin', fn: function(a){ return SoPartial.tutup(a); }},
  'so.cancel':       {w: 1, fn: function(a){ return So.cancel(a); }},
  'doc.save':        {w: 1, fn: function(a){ return Docs.save(a); }},
  'doc.list':        {fn: function(a){ return Docs.list(a); }},
  'doc.detail':      {fn: function(a){ return Docs.detail(a.doc_id); }},
  'doc.update':      {w: 1, fn: function(a){ return Docs.update(a); }},
  'doc.mark':        {w: 1, fn: function(a){ return Docs.mark(a); }},
  'doc.resi':        {w: 1, fn: function(a){ return Docs.resi(a); }},
  'doc.it.receive':  {w: 1, fn: function(a){ return Docs.receiveIt(a); }},
  'doc.it.masuk':    {fn: function(){ return Docs.itMasuk(); }},
  'doc.void':        {w: 1, fn: function(a){ return Docs.void(a); }},
  'track.list':      {fn: function(a){ return Track.list(a); }},
  'track.detail':    {fn: function(a){ return Track.detail(a.doc_id); }},
  'track.tasks':     {fn: function(a){ return Track.tasks(a); }},
  'track.finish':    {w: 1, fn: function(a){ return Track.finish(a); }},
  'track.add':       {w: 1, fn: function(a){ return Track.add(a); }},
  'mf.eligible':     {fn: function(a){ return Manifest.eligible(a); }},
  'mf.create':       {w: 1, fn: function(a){ return Manifest.create(a); }},
  'mf.list':         {fn: function(a){ return Manifest.list(a); }},
  'mf.get':          {fn: function(a){ return Manifest.get(a.mf_no); }},
  'mf.cancel':       {w: 1, fn: function(a){ return Manifest.cancel(a); }},
  'ledger.search':   {p: 'ledger', fn: function(a){ return Ledger.search(a); }},
  'ledger.item':     {p: 'ledger', fn: function(a){ return Ledger.item(a); }},
  'ledger.moving':   {p: 'ledger', fn: function(a){ return Ledger.moving(a); }},
  'ledger.list':     {p: 'ledger', fn: function(a){ return Ledger.list(a); }},
  'ledger.audit':    {p: 'ledger', fn: function(a){ return Ledger.audit(a); }},
  'stock.preview':   {p: 'stocktoday', fn: function(a){ return StockToday.preview(a); }},
  'stock.apply':     {w: 1, p: 'stocktoday', fn: function(a){ return God.record_('UPLOAD STOCK TODAY', str_(a.sesi), 'Upload ' + str_(a.sesi), function(){ return StockToday.apply(a); }); }},
  'bom.list':        {p: 'read', fn: function(a){ return Bom.list(a); }},
  'bom.save':        {w: 1, p: 'bom', fn: function(a){ return God.record_('ITEM BOM', str_(a.parent), 'Master item BOM', function(){ return Bom.save(a); }); }},
  'god.status':      {p: 'koreksi', fn: function(a){ return God.status(a); }},
  'god.unlock':      {p: 'koreksi', fn: function(a){ return God.unlock(a); }},
  'god.lock':        {p: 'koreksi', fn: function(a){ return God.lock(a); }},
  'god.find':        {p: 'koreksi', fn: function(a){ return God.find(a); }},
  'god.preview':     {p: 'koreksi', fn: function(a){ return God.preview(a); }},
  'god.run':         {w: 1, p: 'koreksi', fn: function(a){ return God.run(a); }},
  'god.log':         {p: 'koreksi', fn: function(a){ return God.log(a); }},
  'patch.menu':      {fn: function(){ return Patch.menu(); }},
  'patch.page':      {fn: function(a){ return Patch.page(a); }},
  'patch.run':       {fn: function(a){ return Patch.run(a); }},
  'patch.form.list': {fn: function(a){ return Patch.formList(a); }},
  'patch.form.save': {w: 1, fn: function(a){ return Patch.formSave(a); }},
  'patch.form.del':  {w: 1, fn: function(a){ return Patch.formDel(a); }},
  'patch.row.act':   {w: 1, fn: function(a){ return Patch.rowAct(a); }},
  'patch.import':    {w: 1, fn: function(a){ return Patch.importRows(a); }},
  'patch.dashboard': {fn: function(a){ return Patch.dashboard(a); }},
  'patch.act':       {w: 1, fn: function(a){ return Patch.act(a); }},
  'god.patch.list':  {p: 'koreksi', fn: function(){ return Patch.list(); }},
  'god.patch.schema': {p: 'koreksi', fn: function(){ return Patch.schema(); }},
  'wh.mine':         {fn: function(){ return Wh.mine(); }},
  'wh.switch':       {fn: function(a){ return Wh.switchTo(a); }},
  'wh.admin':        {p: 'koreksi', fn: function(){ return Wh.admin(); }},
  'onb.status':      {p: 'koreksi', fn: function(a){ return Onboard.status(a); }},
  'onb.inspect':     {p: 'koreksi', fn: function(a){ return Onboard.inspect(a); }},
  'onb.run':         {w: 1, p: 'koreksi', fn: function(a){ return Onboard.run(a); }},
  'onb.ready':       {p: 'koreksi', fn: function(a){ return Onboard.ready(a); }},
  'onb.menu':        {w: 1, p: 'koreksi', fn: function(a){ return Onboard.menu(a); }},
  'onb.auto':        {w: 1, p: 'koreksi', fn: function(a){ return Onboard.auto(a); }},
  'onb.opening':     {w: 1, p: 'koreksi', fn: function(a){ return Onboard.opening(a); }},
  'onb.master':      {w: 1, p: 'koreksi', fn: function(a){ return Onboard.master(a); }},
  'wh.create':       {w: 1, p: 'koreksi', fn: function(a){ return Wh.create(a); }},
  'wh.update':       {w: 1, p: 'koreksi', fn: function(a){ return Wh.update(a); }},
  'god.ai.status':   {p: 'koreksi', fn: function(){ return Ai.status(); }},
  'god.ai.key':      {p: 'koreksi', fn: function(a){ return Ai.setKey(a); }},
  'god.ai.model':    {w: 1, p: 'koreksi', fn: function(a){ return Ai.setModel(a); }},
  'god.ai.patch':    {p: 'koreksi', fn: function(a){ return Ai.patch(a); }},
  'god.patch.get':   {p: 'koreksi', fn: function(a){ return Patch.get(a); }},
  'god.patch.check': {p: 'koreksi', fn: function(a){ return Patch.check(a); }},
  'god.patch.install': {w: 1, p: 'koreksi', fn: function(a){ return Patch.install(a); }},
  'god.patch.toggle': {w: 1, p: 'koreksi', fn: function(a){ return Patch.toggle(a); }},
  'god.patch.remove': {w: 1, p: 'koreksi', fn: function(a){ return Patch.remove(a); }},
  'god.cfg':         {p: 'koreksi', fn: function(a){ return Peng.get(a); }},
  'god.cfg.save':    {w: 1, p: 'koreksi', fn: function(a){ return Peng.save(a); }},
  'god.src.check':   {p: 'koreksi', fn: function(a){ return Peng.srcCheck(a); }},
  'god.src.switch':  {w: 1, p: 'koreksi', fn: function(a){ return Peng.srcSwitch(a); }},
  'god.src.back':    {w: 1, p: 'koreksi', fn: function(a){ return Peng.srcBack(a); }},
  'god.perf':        {p: 'koreksi', fn: function(a){ return Perf.report(a); }},
  'god.perf.reset':  {p: 'koreksi', fn: function(a){ return Perf.reset(a); }},
  'god.perf.set':    {p: 'koreksi', fn: function(a){ return Perf.set(a); }},
  'god.backup':      {p: 'koreksi', fn: function(a){ return Backup.run(a); }},
  'god.backup.status': {p: 'koreksi', fn: function(a){ return Backup.status(a); }},
  'god.backup.schedule': {p: 'koreksi', fn: function(a){ return Backup.schedule(a); }},
  'sample.list':     {fn: function(a){ return Sample.list(a); }},
  'sample.save':     {w: 1, fn: function(a){ return Sample.save(a); }},
  'sample.back':     {w: 1, fn: function(a){ return Sample.back(a); }},
  'sample.cancel':   {w: 1, fn: function(a){ return Sample.cancel(a); }},
  'sample.status':   {p: 'koreksi', fn: function(a){ return Sample.status(a); }},
  'sample.schedule': {w: 1, p: 'koreksi', fn: function(a){ return Sample.schedule(a); }},
  'sample.now':      {w: 1, p: 'koreksi', fn: function(a){ return Sample.now(a); }},
  'god.dmail.status': {p: 'koreksi', fn: function(a){ return DailyMail.status(a); }},
  'god.dmail.schedule': {p: 'koreksi', fn: function(a){ return DailyMail.schedule(a); }},
  'god.dmail.now': {p: 'koreksi', fn: function(a){ return DailyMail.now(a); }},
  'god.wa.status': {p: 'koreksi', fn: function(a){ return Notify.status(a); }},
  'god.wa.save': {p: 'koreksi', fn: function(a){ return Notify.save(a); }},
  'god.wa.retry': {p: 'koreksi', fn: function(a){ return Notify.retryFail(a); }},
  'god.wa.clear': {p: 'koreksi', fn: function(a){ return Notify.clearFail(a); }},
  'god.wa.test': {p: 'koreksi', fn: function(a){ return Notify.test(a); }},
  'god.backup.hook': {p: 'koreksi', fn: function(a){ return Backup.setHook(a); }},
  'god.undo':        {w: 1, p: 'koreksi', fn: function(a){ return God.undo(a); }},
  'stock.ledgerpreview': {p: 'koreksi', fn: function(a){ return StockToday.ledgerPreview(a); }},
  'stock.ledgerapply': {w: 1, p: 'koreksi', fn: function(a){ return God.record_('UPDATE LEDGER', 'Update Ledger', 'Update ledger dari Stock Today', function(){ return StockToday.ledgerApply(a); }); }},
  'stock.toledger':  {w: 1, p: 'koreksi', fn: function(a){ return StockToday.toLedger(a); }},
  'stock.status':    {fn: function(a){ return StockToday.status(a); }},
  'stock.list':      {fn: function(a){ return StockToday.list(a); }},
  'stock.ready':     {fn: function(a){ return StockToday.ready(a); }},
  'driver.drivers':  {fn: function(){ return Driver.drivers(); }},
  'driver.why':      {fn: function(a){ return Driver.why(a); }},
  'driver.candidates': {fn: function(a){ return Driver.candidates(a); }},
  'driver.route':    {w: 1, fn: function(a){ return Route.recalc(a); }},
  'driver.assign':   {w: 1, fn: function(a){ return Driver.assign(a); }},
  'driver.update':   {w: 1, fn: function(a){ return Driver.update(a); }},
  'driver.list':     {fn: function(a){ return Driver.list(a); }},
  'driver.mine':     {fn: function(){ return Driver.mine(); }},
  'driver.stats':    {fn: function(a){ return Driver.stats(a); }},
  'driver.start':    {w: 1, fn: function(a){ return Driver.start(a); }},
  'driver.arrive':   {w: 1, fn: function(a){ return Driver.arrive(a); }},
  'driver.complete': {w: 1, fn: function(a){ return Driver.complete(a); }},
  'driver.finish':   {w: 1, fn: function(a){ return Driver.finish(a); }},
  'titipan.list':    {fn: function(a){ return Titipan.list(a); }},
  'titipan.detail':  {fn: function(a){ return Titipan.detail(a); }},
  'titipan.csv':     {fn: function(a){ return Titipan.csv(a); }},
  'titipan.email':   {fn: function(a){ return Titipan.email(a); }},
  'titipan.save':    {w: 1, fn: function(a){ return Titipan.save(a); }},
  'titipan.antar':   {w: 1, fn: function(a){ return Titipan.antar(a); }},
  'titipan.konfirmasi': {w: 1, fn: function(a){ return Titipan.konfirmasi(a); }},
  'titipan.terima':  {w: 1, fn: function(a){ return Titipan.terima(a); }},
  'titipan.kembali': {w: 1, fn: function(a){ return Titipan.kembali(a); }},
  'titipan.retur':   {w: 1, fn: function(a){ return Titipan.retur(a); }},
  'titipan.cetak':   {w: 1, fn: function(a){ return Titipan.cetak(a); }},
  'titipan.batal':   {w: 1, fn: function(a){ return Titipan.batal(a); }},
  'inbound.list':    {fn: function(a){ return Inbound.list(a); }},
  'inbound.detail':  {fn: function(a){ return Inbound.detail(a); }},
  'inbound.save':    {w: 1, fn: function(a){ return Inbound.save(a); }},
  'inbound.count':   {w: 1, fn: function(a){ return Inbound.count(a); }},
  'inbound.finish':  {w: 1, fn: function(a){ return Inbound.finish(a); }},
  'inbound.approve': {w: 1, fn: function(a){ return Inbound.approve(a); }},
  'inbound.void':    {w: 1, fn: function(a){ return Inbound.void(a); }},
  'inbound.transit': {w: 1, fn: function(a){ return Inbound.transit(a); }},
  'inbound.ed':      {fn: function(a){ return Inbound.edMonitor(a); }},
  'inbound.aging':   {fn: function(a){ return Inbound.aging(a); }},
  'wa.mon':          {p: 'wamon', fn: function(a){ return Notify.mon(a); }},
  'wa.manual':       {w: 1, p: 'wamon', fn: function(a){ return Notify.manual(a); }},
  'wa.resend':       {w: 1, p: 'wamon', fn: function(a){ return Notify.resend(a); }},
  'inbound.jejak':   {fn: function(a){ return Inbound.jejak(a); }},
  'inbound.link':    {w: 1, fn: function(a){ return Inbound.link(a); }},
  'inbound.setKode': {w: 1, fn: function(a){ return Inbound.setKode(a); }},
  'inbound.giSet':   {w: 1, fn: function(a){ return Inbound.giSet(a); }},
  'inbound.tanpaCek': {w: 1, fn: function(a){ return Inbound.tanpaCek(a); }},
  'inbound.girMon':  {fn: function(a){ return Inbound.girMon(a); }},
  'inbound.sales':   {fn: function(a){ return Inbound.salesList(a); }},
  'inbound.upload':  {fn: function(a){ return Inbound.upload(a); }},
  'inbound.baca':    {fn: function(a){ return Inbound.baca(a); }},
  'bin.list':        {fn: function(a){ return Bin.list(a); }},
  'bin.kats':        {fn: function(a){ return Bin.kats(a); }},
  'bin.rec':         {w: 1, fn: function(a){ return Bin.rec(a); }},
  'bin.putaway':     {w: 1, fn: function(a){ return Bin.putaway(a); }},
  'bin.label':       {fn: function(a){ return Bin.label(a); }},
  'bin.setMeta':     {w: 1, fn: function(a){ return Bin.setMeta(a); }},
  'bin.save':        {w: 1, fn: function(a){ return Bin.save(a); }},
  'bin.importBins':  {w: 1, fn: function(a){ return Bin.importBins(a); }},
  'bin.importMeta':  {w: 1, fn: function(a){ return Bin.importMeta(a); }},
  'rilis.status':    {fn: function(a){ return Rilis.status(a); }},
  'rilis.cek':       {fn: function(a){ return Rilis.cek(a); }},
  'rilis.ubahCek':   {fn: function(a){ return Rilis.ubahCek(a); }},
  'rilis.pasang':    {w: 1, fn: function(a){ return Rilis.pasang(a); }},
  'rilis.pasangUbah':{w: 1, fn: function(a){ return Rilis.pasangUbah(a); }},
  'rilis.riwayat':   {fn: function(a){ return Rilis.riwayat(a); }},
  'rilis.pulihkan':  {w: 1, fn: function(a){ return Rilis.pulihkan(a); }},
  'bin.importProject': {w: 1, fn: function(a){ return Bin.importProject(a); }},
  'titipan.opts':    {fn: function(a){ return Titipan.opts(a); }},
  'titipan.pending': {fn: function(a){ return Titipan.pending(a); }},
  'driver.hold':     {w: 1, fn: function(a){ return Driver.hold(a); }},
  'driver.holdresolve': {w: 1, p: 'dispatch', fn: function(a){ return Driver.holdResolve(a); }},
  'driver.ping':     {w: 1, fn: function(a){ return Driver.ping(a); }},
  'driver.live':     {fn: function(a){ return Driver.live(a); }},
  'driver.history':  {fn: function(a){ return Driver.history(a); }},
  'fuel.add':        {w: 1, fn: function(a){ return Fuel.add(a); }},
  'girq.list':       {p: 'girmon', fn: function(a){ return GirRep.list(a); }},
  'girq.vp':         {p: 'girmon', fn: function(a){ return GirRep.vpList(a); }},
  'girq.import':     {w: 1, p: 'girmon', fn: function(a){ return GirRep.import(a); }},
  'girq.line':       {w: 1, p: 'girmon', fn: function(a){ return GirRep.line(a); }},
  'girq.tutup':      {w: 1, p: 'girmon', fn: function(a){ return GirRep.tutup(a); }},
  'girq.vpEdit':     {w: 1, p: 'girmon', fn: function(a){ return GirRep.vpEdit(a); }},
  'girq.wh':         {w: 1, p: 'koreksi', fn: function(a){ return GirRep.setWh(a); }},
  'girq.alertStatus':   {p: 'koreksi', fn: function(a){ return GirRep.status(a); }},
  'girq.alertSchedule': {w: 1, p: 'koreksi', fn: function(a){ return GirRep.schedule(a); }},
  'girq.alertNow':      {w: 1, p: 'koreksi', fn: function(a){ return GirRep.now(a); }},
  'girq.hapus':      {w: 1, p: 'koreksi', fn: function(a){ return GirRep.hapus(a); }},
  'veh.list':        {p: 'read', fn: function(a){ return Vehicle.list(a); }},
  'veh.save':        {w: 1, p: 'dispatch', fn: function(a){ return Vehicle.save(a); }},
  'veh.km':          {w: 1, p: 'read', fn: function(a){ return Vehicle.km(a); }},
  'veh.service':     {w: 1, fn: function(a){ return Vehicle.service(a); }},
  'veh.history':     {p: 'read', fn: function(a){ return Vehicle.history(a); }},
  'fuel.report':     {fn: function(a){ return Fuel.report(a); }},
  'count.create':    {w: 1, fn: function(a){ return Count.create(a); }},
  'count.list':      {fn: function(){ return Count.list(); }},
  'count.start':     {w: 1, fn: function(a){ return Count.start(a.id); }},
  'count.tasks':     {fn: function(){ return Count.tasks(); }},
  'count.submit':    {w: 1, fn: function(a){ return Count.submit(a); }},
  'count.review':    {fn: function(a){ return Count.review(a.id); }},
  'count.recount':   {w: 1, fn: function(a){ return Count.recount(a.id); }},
  'count.submitApproval': {w: 1, fn: function(a){ return Count.submitApproval(a.id); }},
  'count.approve':   {w: 1, fn: function(a){ return Count.approve(a.id); }},
  'count.reject':    {w: 1, fn: function(a){ return Count.reject(a); }},
  'count.cancel':    {w: 1, fn: function(a){ return Count.cancel(a.id); }}
};

function resetState_(){ Db.discard(); Cfg.reset(); }

var FIN_API = ['titipan.list', 'titipan.detail', 'titipan.csv', 'titipan.email', 'titipan.opts', 'titipan.save', 'titipan.antar', 'titipan.konfirmasi', 'titipan.terima', 'titipan.kembali', 'titipan.retur', 'manual.dash', 'wh.mine', 'wh.switch', 'me.profile', 'me.profileSave'];   // satu-satunya fungsi untuk peran FINANCE
var INV_API = ['manual.list', 'manual.save', 'manual.harian', 'manual.bulk', 'manual.rekap', 'wh.mine', 'wh.switch', 'me.profile', 'me.profileSave'];   // satu-satunya fungsi untuk peran INVENTORY
var REP_WH_API = ['report.daily', 'report.trend', 'prod.report'];
function rpc(token, name, args){
  var lock = null;
  try {
    var def = API[name]; if (!def) return {ok: false, code: 'NOFN', error: 'Fungsi tidak dikenal: ' + name};
    var t0 = Date.now(), ok0 = true; Db.perfTake(); resetState_(); var user = Auth.resolve(token);
    if (!user) return {ok: false, code: 'AUTH', error: 'Belum login atau sesi berakhir'};
    CTX.user = user; CTX.token = token; Wh.enter_(user);
    if (user.role === 'FINANCE' && FIN_API.indexOf(name) < 0) return {ok: false, code: 'FORBID', error: 'Akun finance hanya untuk Monitor titipan.'};
    if (user.role === 'INVENTORY' && INV_API.indexOf(name) < 0) return {ok: false, code: 'FORBID', error: 'Akun inventory hanya untuk menu Stok Manual.'};
    if (def.p) need_(def.p);
    if (def.w) {
      if (args && args.__wh && String(args.__wh).toUpperCase() !== WH) return {ok: false, code: 'ERR', error: 'Fungsi tulis tidak mendukung pilihan gudang'};
      lock = LockService.getScriptLock(); if (!lock.tryLock(25000)) return {ok: false, code: 'BUSY', error: 'Server sibuk, coba lagi sebentar'};
      resetState_(); var res = def.fn(args || {}); Db.flush(); if (name.indexOf('god.perf') !== 0) Perf.record_(name, Date.now() - t0, Db.perfTake(), true); return {ok: true, data: res === undefined ? null : res};
    }
    var ov = args && args.__wh ? String(args.__wh).toUpperCase() : '', d;
    if (ov && ov !== WH) {   // laporan Manager: baca data gudang lain tanpa pindah gudang sesi (hanya fungsi baca di REP_WH_API, hanya gudang yang boleh diakses user)
      if (REP_WH_API.indexOf(name) < 0) return {ok: false, code: 'ERR', error: 'Fungsi ini tidak mendukung pilihan gudang'};
      if (!Wh.allowed(user).some(function(w){ return w.code === ov; })) return {ok: false, code: 'FORBID', error: 'Tidak punya akses ke gudang ' + ov};
      d = Wh.with(ov, function(){ return def.fn(args || {}); });
    } else d = def.fn(args || {});
    if (name.indexOf('god.perf') !== 0) Perf.record_(name, Date.now() - t0, Db.perfTake(), true); return {ok: true, data: d === undefined ? null : d};
  } catch (e) { Db.discard(); try { Perf.record_(name, Date.now() - t0, Db.perfTake(), false); } catch (x) {} return {ok: false, code: 'ERR', error: String(e && e.message ? e.message : e)}; }
  finally { if (lock) { try { lock.releaseLock(); } catch (x) {} } }
}

function whoami(){
  resetState_();
  try {
    var email = ''; try { email = Session.getActiveUser().getEmail(); } catch (e) {}
    var u = Auth.byEmail(email);
    return {ok: true, data: {google_email: email || '', recognized: !!(u && u.active), user: u && u.active ? Auth.pub(u) : null, version: APP_VERSION, ready: true}};
  } catch (e) { return {ok: false, error: e.message}; }
}
function loginPin(email, pin){
  var lock = LockService.getScriptLock();
  try { lock.waitLock(15000); resetState_(); var r = Auth.login(email, pin); Db.flush(); return {ok: true, data: r}; }
  catch (e) { Db.discard(); return {ok: false, error: e.message}; }
  finally { try { lock.releaseLock(); } catch (x) {} }
}
function logout(token){ try { Auth.logout(token); } catch (e) {} return {ok: true}; }

/** Pintu untuk front-end yang di-host di luar Apps Script (Vercel/Netlify/GitHub Pages, PWA, APK).
 *  Body JSON {fn, args[]}. Hanya 4 fungsi yang sama dengan google.script.run di halaman utama. */
function doPost(e){
  var out = function(o){ return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); };
  try {
    var b = JSON.parse((e && e.postData && e.postData.contents) || '{}'), a = Array.isArray(b.args) ? b.args : [];
    if (b.fn === 'rpc') return out(rpc(a[0], a[1], a[2]));
    if (b.fn === 'loginPin') return out(loginPin(a[0], a[1]));
    if (b.fn === 'logout') return out(logout(a[0]));
    if (b.fn === 'whoami') return out(whoami());
    return out({ok: false, error: 'Fungsi tidak dikenal'});
  } catch (err) { return out({ok: false, error: String(err && err.message ? err.message : err)}); }
}

function doGet(e){
  var k = e && e.parameter && e.parameter.t;
  if (k !== undefined) {
    if (!Pub.ok_(k)) return HtmlService.createHtmlOutput('<meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:16px sans-serif;padding:32px;text-align:center">Link tracking tidak berlaku.<br>Minta link terbaru ke Admin gudang.</body>').setTitle('Tracking WSI');
    var tp; try { tp = HtmlService.createTemplateFromFile('PublicPage'); } catch (e1) { tp = HtmlService.createTemplateFromFile('Publicpage'); } tp.key = k; return tp.evaluate().setTitle('Tracking Pesanan · Wahana Safety Indonesia').addMetaTag('viewport', 'width=device-width, initial-scale=1').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  }
  var t = HtmlService.createTemplateFromFile('Index');
  var am = e && e.parameter && e.parameter.app; t.mode = /^[a-z]{1,10}$/.test(String(am || '')) ? String(am) : '';
  return t.evaluate().setTitle('WMS WBJ21').addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}