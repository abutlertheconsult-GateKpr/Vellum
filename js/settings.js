// Settings (save folder, install) and the Save PDF flow.
App.settings = {
  folder: null,
  hasDir: 'showDirectoryPicker' in window,
  hasSaveAs: 'showSaveFilePicker' in window,
  touch: matchMedia('(pointer:coarse)').matches,

  async init() {
    if (this.hasDir) this.folder = (await App.store.get('folder')) || null;
    this.backupLink = (await App.store.get('backupLink')) || ''; this.openAfterPdf = !!(await App.store.get('openAfterPdf'));
    $('backupLink').value = this.backupLink; $('openAfterPdf').checked = this.openAfterPdf;
    this.paint(); this.paintInstall(); this.wire();
  },

  paint() {
    $('folderName').textContent = this.folder ? this.folder.name : 'Not set';
    $('pickFolder').hidden = !this.hasDir;
    $('clearFolder').hidden = !this.folder;
    $('folderNote').textContent = this.hasDir
      ? 'Save PDF will offer this folder, and you can still browse to a different one.'
      : 'This browser can’t remember a folder. Save PDF will open your share or download options, where you pick the folder yourself.';
  },

  paintInstall() {
    const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    $('install').hidden = !this.deferred;
    $('installNote').textContent = installed ? 'Installed. You’re using the app.'
      : this.deferred ? 'Install for its own icon and offline use.'
      : ios ? 'On iPhone or iPad: tap Share, then “Add to Home Screen”.'
      : 'Use your browser menu and choose “Install app” (it only shows once the page is hosted online).';
  },

  wire() {
    $('settingsBtn').onclick = () => $('settings').showModal();
    $('closeSettings').onclick = () => $('settings').close();
    $('pickFolder').onclick = async () => {
      try { this.folder = await showDirectoryPicker({ mode: 'readwrite', id: 'pdfstudio' }); await App.store.put('folder', this.folder); this.paint(); } catch (e) {}
    };
    $('clearFolder').onclick = async () => { this.folder = null; await App.store.put('folder', null); this.paint(); };
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); this.deferred = e; this.paintInstall(); });
    window.addEventListener('appinstalled', () => { this.deferred = null; this.paintInstall(); });
    $('install').onclick = async () => { if (this.deferred) { this.deferred.prompt(); await this.deferred.userChoice; this.deferred = null; this.paintInstall(); } };

    $('modeEdit').onclick = () => { this.mode = 'edit'; this.paintMode(); };
    $('modeLock').onclick = () => { this.mode = 'lock'; this.paintMode(); };
    $('saveCancel').onclick = () => $('saveDlg').close();
    $('saveHere').onclick = () => this.run(async () => {
      if (!(await this.allowed(this.folder))) throw new Error('Permission is needed. Tap again and choose Allow.');
      return this.toFolder(this.folder);
    });
    $('saveBrowse').onclick = () => this.run(async () => {
      const p = this.pending;
      if (this.hasSaveAs) {
        const h = await showSaveFilePicker({ suggestedName: p.name, types: [{ description: p.kind === 'backup' ? 'Vellum backup' : 'PDF', accept: { [p.mime || 'application/pdf']: ['.' + (p.ext || 'pdf')] } }] });
        const w = await h.createWritable(); await w.write(p.bytes); await w.close(); return h.name;
      }
      return this.toFolder(await showDirectoryPicker({ mode: 'readwrite' }));
    });
    $('saveShare').onclick = () => this.run(async () => {
      const p = this.pending, file = new File([p.bytes], p.name, { type: p.mime || 'application/pdf' });
      if (this.touch && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return p.name; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = p.name; a.click(); return p.name;
    });
    $('saveLibrary').onclick = async () => {
      const button = $('saveLibrary');
      button.disabled = true;
      try {
        if (await App.library.saveCurrent()) $('saveDlg').close();
      } finally {
        button.disabled = !!(App.sec.user || App.sec.owner);
      }
    };
  },

  // Opens the Save box. The PDF is built first so the buttons can act right away.
  async save() {
    if (!App.bytes) return;
    this.after = null;
    await App.designer.bake();
    const variants = { edit: await App.exporter.make({ flatten: false }) };
    if (App.hasForms) variants.lock = await App.exporter.make({ flatten: true });
    const self = this;
    this.mode = 'edit';
    this.pending = { variants, name: App.name.replace(/\.pdf$/i, '') + '-edited.pdf', kind: 'document', get bytes() { return variants[self.mode] || variants.edit; } };
    $('formMode').hidden = !App.hasForms;
    this.paintMode();
    $('saveName').textContent = this.pending.name + (App.sec.user || App.sec.owner ? '  ·  password protected' : '');
    $('saveMsg').textContent = '';
    $('saveHere').hidden = !(this.folder && this.hasDir);
    if (this.folder) $('saveHere').textContent = 'Save to “' + this.folder.name + '”';
    $('saveBrowse').hidden = !(this.hasSaveAs || this.hasDir);
    $('saveShare').textContent = this.touch && navigator.canShare ? 'Share or save to Files' : 'Download';
    $('saveLibrary').hidden = !App.pdf;
    $('saveLibrary').disabled = !!(App.sec.user || App.sec.owner);
    $('saveLibraryNote').hidden = !(App.sec.user || App.sec.owner);
    $('saveDlg').showModal();
  },

  paintMode() {
    $('modeEdit').classList.toggle('on', this.mode === 'edit');
    $('modeLock').classList.toggle('on', this.mode === 'lock');
  },

  // Offer a finished file (like a signed copy) with the same save choices.
  offer(bytes, name, opts = {}) {
    this.after = opts.after || null;
    this.pending = { variants: { edit: bytes }, name, mime: opts.mime, ext: opts.ext, kind: opts.kind, get bytes() { return bytes; } };
    this.mode = 'edit'; $('formMode').hidden = true; $('saveName').textContent = name; $('saveMsg').textContent = '';
    $('saveHere').hidden = !(this.folder && this.hasDir); if (this.folder) $('saveHere').textContent = 'Save to “' + this.folder.name + '”';
    $('saveBrowse').hidden = !(this.hasSaveAs || this.hasDir);
    $('saveShare').textContent = this.touch && navigator.canShare ? 'Share or save to Files' : 'Download';
    $('saveLibrary').hidden = true;
    $('saveLibraryNote').hidden = true;
    $('saveDlg').showModal();
  },

  // After a save: run what the caller asked for, or open your link if you chose that for PDFs.
  afterSave() {
    const a = this.after; this.after = null;
    if (a) return a();
    if (this.backupLink && this.openAfterPdf && this.pending && this.pending.kind !== 'backup') this.openLink();
  },
  openLink() {
    if (!this.backupLink) return this.toast('Add a link under Backup in Settings first.');
    if (!window.open(App.nav.normUrl(this.backupLink), '_blank', 'noopener')) this.toast('Tap “Open my link” in Settings to go to your folder.');
  },

  async run(fn) {
    try {
      const pending = this.pending, name = await fn();
      $('saveDlg').close();
      let statusError = '';
      if (pending.kind === 'document') {
        try { await App.store.markSaved(); } catch (e) { statusError = e.message; }
      }
      this.toast(statusError ? `Saved: ${name}. Couldn’t update resume status on this device: ${statusError}` : 'Saved: ' + name);
      this.afterSave();
    }
    catch (e) { if (e.name !== 'AbortError') $('saveMsg').textContent = e.message || 'Could not save. Try another option.'; }
  },

  async allowed(h) {
    let p = await h.queryPermission({ mode: 'readwrite' });
    if (p !== 'granted') p = await h.requestPermission({ mode: 'readwrite' });
    return p === 'granted';
  },

  async toFolder(dir) { // never overwrites: adds (2), (3)... if the name is taken
    let name = this.pending.name, i = 1;
    for (;;) { try { await dir.getFileHandle(name); name = this.pending.name.replace(/(\.[^.]+)?$/, ' (' + (++i) + ')$1'); } catch (e) { break; } }
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(this.pending.bytes); await w.close();
    return name;
  },

  toast(msg) {
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(this.tt); this.tt = setTimeout(() => t.hidden = true, 3000);
  }
};
