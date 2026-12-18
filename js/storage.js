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
  saveSoon() {
    App.history && App.history.touch();
    clearTimeout(this.t);
    if (App.sec && (App.sec.user || App.sec.owner)) return; // protected files are not kept on this device
    this.t = setTimeout(() => this.put('doc', { name: App.name, bytes: App.bytes, annots: App.annots, fields: App.fields })
      .catch(e => App.settings.toast('Couldn’t save this document on this device: ' + e.message)), 400);
  }
};
