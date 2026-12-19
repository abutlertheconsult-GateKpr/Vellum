// Keeps your PDF and edits on this device so they are still there next time.
App.store = {
  db() {
    return new Promise((ok, no) => {
      const r = indexedDB.open('pdfstudio', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  },
  async put(k, v) {
    const d = await this.db();
    return new Promise(ok => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = ok; });
  },
  async putMany(entries) {
    const d = await this.db();
    return new Promise((ok, no) => {
      const t = d.transaction('kv', 'readwrite'), store = t.objectStore('kv');
      entries.forEach(([k, v]) => store.put(v, k));
      t.oncomplete = () => { d.close(); ok(); };
      t.onerror = t.onabort = () => { d.close(); no(t.error || new Error('Local storage transaction failed.')); };
    });
  },
  async get(k) {
    const d = await this.db();
    return new Promise(ok => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => ok(q.result); });
  },
  saveSoon({ markDirty = true } = {}) {
    if (markDirty) { App.hasUnsavedWork = true; App.editRevision++; }
    App.history && App.history.touch();
    clearTimeout(this.t);
    if (App.sec && (App.sec.user || App.sec.owner)) {
      this.put('doc', null).catch(e => App.settings.toast('Couldn’t clear this password-protected document from this device: ' + e.message));
      return;
    }
    this.t = setTimeout(() => this.put('doc', { name: App.name, bytes: App.bytes, annots: App.annots, fields: App.fields, hasUnsavedWork: App.hasUnsavedWork })
      .catch(e => App.settings.toast('Couldn’t save this document on this device: ' + e.message)), 400);
  },
  async markSaved() {
    clearTimeout(this.t);
    App.hasUnsavedWork = false;
    const doc = App.sec && (App.sec.user || App.sec.owner) ? null : {
      name: App.name, bytes: App.bytes, annots: App.annots, fields: App.fields, hasUnsavedWork: false
    };
    await this.put('doc', doc);
  }
};
