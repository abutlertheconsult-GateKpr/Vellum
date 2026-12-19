App.library = {
  async list() { return (await App.store.get('library:index')) || []; },

  async saveCurrent() {
    if (!App.pdf) { App.settings.toast('Open a PDF first.'); return false; }
    if (App.sec.user || App.sec.owner) { App.settings.toast('Remove the password before saving this document to your library.'); return false; }
    try {
      await App.designer.bake();
      const id = App.tools.uid() + Date.now().toString(36), items = await this.list();
      const item = { id, name: App.name, savedAt: Date.now(), size: App.bytes.byteLength };
      await App.store.putMany([
        ['library:' + id, { name: item.name, bytes: App.bytes, annots: JSON.parse(JSON.stringify(App.annots)), fields: JSON.parse(JSON.stringify(App.fields)) }],
        ['library:index', [item, ...items]]
      ]);
      let statusError = '';
      try { await App.store.markSaved(); } catch (e) { statusError = e.message; }
      await this.paint();
      App.settings.toast(statusError ? 'Saved to your library, but couldn’t update resume status: ' + statusError : 'Saved to your library on this device.');
      return true;
    } catch (e) { App.settings.toast('Couldn’t save to your library: ' + e.message); return false; }
  },

  async open(id) {
    try {
      const rec = await App.store.get('library:' + id);
      if (!rec || !rec.bytes) return App.settings.toast('That saved document is missing.');
      const previous = { openPassword: App.openPassword, sec: App.sec, annots: App.annots, fields: App.fields };
      App.resetSec(); App.annots = rec.annots || {}; App.fields = rec.fields || {};
      try { await App.viewer.load(rec.bytes); }
      catch (e) {
        Object.assign(App, previous);
        App.settings.toast('Couldn’t open that saved document: ' + e.message);
        return;
      }
      App.name = rec.name; App.selected = null; App.hasUnsavedWork = false; App.counter();
      if ($('editDlg').open) $('editDlg').close();
      App.store.saveSoon({ markDirty: false }); App.home.hide(); App.setTool('select');
      $('sendPanel').hidden = true; document.body.classList.remove('noscroll');
    } catch (e) { App.settings.toast('Couldn’t open that saved document: ' + e.message); }
  },

  async remove(id) {
    try {
      const items = await this.list(), item = items.find(x => x.id === id);
      if (!item || !confirm(`Remove “${item.name}” from your library?`)) return;
      await App.store.putMany([
        ['library:' + id, null],
        ['library:index', items.filter(x => x.id !== id)]
      ]);
      await this.paint();
      App.settings.toast('Removed from your library.');
    } catch (e) { App.settings.toast('Couldn’t remove that document: ' + e.message); }
  },

  async paint() {
    const E = App.cloud.esc, query = $('librarySearch').value.trim().toLocaleLowerCase();
    try {
      const items = await this.list(), matches = items.filter(x => x.name.toLocaleLowerCase().includes(query));
      $('libraryList').innerHTML = matches.length ? matches.map(x => {
        const size = x.size >= 1048576 ? (x.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(x.size / 1024)) + ' KB';
        return `<div class="librow"><button class="libopen" data-open="${E(x.id)}"><b>${E(x.name)}</b><small>Saved ${E(new Date(x.savedAt).toLocaleDateString())} · ${size}</small></button><button class="x" data-del="${E(x.id)}" aria-label="Remove ${E(x.name)}">×</button></div>`;
      }).join('') : `<p class="library-note">${items.length ? 'No saved documents match your search.' : 'Saved documents will appear here.'}</p>`;
    } catch (e) { $('libraryList').innerHTML = `<p class="library-note">Couldn’t load your library: ${E(e.message)}</p>`; }
  }
};

$('librarySearch').oninput = () => App.library.paint();
$('libraryList').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.open) App.library.open(b.dataset.open);
  else if (b.dataset.del) App.library.remove(b.dataset.del);
};
$('librarySaveBtn').onclick = () => { $('menu').hidden = true; App.library.saveCurrent(); };
App.library.paint();
