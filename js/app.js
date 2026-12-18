// Connects the buttons to everything else.

App.setTool = t => {
  App.tool = t;
  document.body.dataset.tool = t;
 document.querySelectorAll('button[data-tool]').forEach(b => b.onclick = async () => {
  if (b.dataset.tool === 'fill') { await App.designer.bake(); App.setEditing(false); } else App.setEditing(true); // picking an editing tool turns editing on
  App.setTool(b.dataset.tool);
});
  $('shapesTab').classList.toggle('on', ['rect', 'ellipse', 'arrow'].includes(t));
  ['shapes', 'img', 'link', 'field', 'more'].forEach(x => document.body.classList.remove('tray-' + x));
  $('linkTab').classList.toggle('on', ['link', 'iconbtn'].includes(t));
  $('fieldTab').classList.toggle('on', t.startsWith('f-'));
  $('signTab').classList.toggle('on', t.startsWith('sig-'));
  $('moreTab').classList.toggle('on', ['note', 'rect', 'ellipse', 'arrow', 'link', 'iconbtn'].includes(t) || t.startsWith('f-'));
};

document.querySelectorAll('button[data-tool]').forEach(b => b.onclick = async () => {
  if (b.dataset.tool === 'fill') { await App.designer.bake(); App.setEditing(false); } else App.setEditing(true); // picking an editing tool turns editing on
  App.setTool(b.dataset.tool);
});
$('open').onclick = () => $('file').click();
$('file').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const bytes = new Uint8Array(await f.arrayBuffer());
  const prev = { pw: App.openPassword, sec: App.sec, annots: App.annots, fields: App.fields };
  App.resetSec(); App.annots = {}; App.fields = {};
  try { await App.viewer.load(bytes); }
  catch (err) { Object.assign(App, { openPassword: prev.pw, sec: prev.sec, annots: prev.annots, fields: prev.fields }); App.settings.toast('That file wasn’t opened.'); return; }
  App.name = f.name; App.selected = null;
  if (App.openPassword) App.sec.user = App.openPassword; // a protected file stays protected when saved, until you remove it
  App.counter(); App.store.saveSoon();
};
$('color').oninput = e => { App.color = e.target.value; App.tools.setColor(App.color); };
$('del').onclick = () => App.tools.remove();
$('zin').onclick = () => zoom(.2);
$('zout').onclick = () => zoom(-.2);
function zoom(d) { App.viewer.zoomTo(App.scale * (d > 0 ? 1.25 : .8)); }
if ($('open2')) $('open2').onclick = () => $('file').click();

$('save').onclick = () => App.settings.save();

document.addEventListener('keydown', e => {
  if ((e.key === 'Delete' || e.key === 'Backspace') && !e.target.isContentEditable) App.tools.remove();
});

// Bring back the last document when the app opens.
App.lastDocPromise = App.store.get('doc').then(async d => {
  if (!d || !d.bytes) return false;
  App.name = d.name; App.annots = d.annots || {}; App.fields = d.fields || {};
  await App.viewer.load(d.bytes);
  return true;
}).catch(e => {
  App.settings.toast('Couldn’t restore the last document: ' + e.message);
  return false;
});

App.settings.init();

// Top-right menu and the Shapes tray.
const tray = name => {
  const c = 'tray-' + name, was = document.body.classList.contains(c);
  const wasSign = document.body.classList.contains('tray-sign');
  ['shapes', 'img', 'link', 'field', 'more', 'sign'].forEach(x => document.body.classList.remove('tray-' + x));
  document.body.classList.toggle(c, !was);
  if (name === 'sign' && !was) App.sign.showDock();
  else if (wasSign) App.sign.hideDock();
};
$('shapesTab').onclick = () => tray('shapes');
$('imgTab').onclick = () => tray('img');
$('linkTab').onclick = () => tray('link');
$('fieldTab').onclick = () => tray('field');
$('signTab').onclick = () => tray('sign');
$('moreTab').onclick = () => tray('more');
$('pagesTab').addEventListener('click', () => document.body.classList.remove('tray-more'));
document.querySelectorAll('[data-close-tray]').forEach(b => b.onclick = () => {
  const name = b.dataset.closeTray;
  document.body.classList.remove('tray-' + name);
  if (name === 'sign' && window.vellumResetSignDockPosition) window.vellumResetSignDockPosition();
});
$('menuClose').onclick = () => { $('menu').hidden = true; };
$('fontbarClose').onclick = $('ctxClose').onclick = () => { App.tools.select(null); App.setTool('select'); };
App.newBlank = async () => {
  const doc = await PDFLib.PDFDocument.create(); doc.addPage([612, 792]);
  Object.assign(App, { name: 'Untitled.pdf', annots: {}, fields: {}, selected: null });
  App.resetSec();
  await App.viewer.load(await doc.save());
  App.setTool('text'); App.store.saveSoon();
};
$('newBlank').onclick = () => App.newBlank();
$('newBlankBtn').onclick = () => { $('menu').hidden = true; App.newBlank(); };
$('moreBtn').onclick = e => { e.stopPropagation(); $('menu').hidden = !$('menu').hidden; };
document.addEventListener('click', e => { if (!e.target.closest('#menu')) $('menu').hidden = true; });
const updatePopupSafeArea = () => {
  const top = $('top').getBoundingClientRect().height;
  const bottom = $('dock').getBoundingClientRect().height;
  document.documentElement.style.setProperty('--popup-top', Math.ceil(top + 8) + 'px');
  document.documentElement.style.setProperty('--popup-bottom', Math.ceil(bottom + 8) + 'px');
};
updatePopupSafeArea();
addEventListener('resize', updatePopupSafeArea);

// Move and snap the Fill & Sign dock to a side or the bottom.
(() => {
  const float = $('float'), handle = $('traySignDrag'), layoutButton = $('signLayout');
  const key = 'vellum-sign-dock-v3';
  const body = document.body;
  let drag = null, saved = null;
  try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) {}

  const enabled = () => body.classList.contains('tray-sign');
  const currentEdge = () => ['left', 'right', 'bottom'].find(edge => body.classList.contains('sign-dock-' + edge)) || 'right';
  const setLayout = layout => {
    body.classList.remove('sign-layout-horizontal', 'sign-layout-vertical');
    body.classList.add('sign-layout-' + layout);
    const next = layout === 'horizontal' ? 'vertical' : 'horizontal';
    layoutButton.setAttribute('aria-label', 'Switch to ' + next + ' layout');
    layoutButton.title = 'Switch to ' + next + ' layout';
    $('signLayoutLabel').textContent = next;
  };
  const clearInlinePosition = () => {
    float.style.left = '';
    float.style.top = '';
    float.style.right = 'auto';
    float.style.bottom = 'auto';
  };
  const resetPosition = () => {
    float.style.left = '';
    float.style.top = '';
    float.style.right = '';
    float.style.bottom = '';
  };
  const edgeClass = edge => {
    body.classList.remove('sign-dock-left', 'sign-dock-right', 'sign-dock-bottom');
    body.classList.add('sign-dock-' + edge);
  };
  const bounds = () => {
    const r = float.getBoundingClientRect();
    const header = $('top').getBoundingClientRect().height + 8;
    const dock = $('dock').getBoundingClientRect().height + 8;
    return {
      r,
      minY: header,
      maxY: Math.max(header, innerHeight - dock - r.height),
      maxX: Math.max(8, innerWidth - r.width - 8)
    };
  };
  const place = (edge, ratio, initial, layout) => {
    edgeClass(edge);
    setLayout(layout || 'vertical');
    clearInlinePosition();
    const b = bounds();
    const x = edge === 'left' ? 8 :
      edge === 'right' ? innerWidth - b.r.width - 8 :
        Math.min(b.maxX, Math.max(8, ratio * b.maxX));
    const y = edge === 'bottom' ? b.maxY :
      initial ? b.minY + (b.maxY - b.minY) / 2 :
        b.minY + ratio * (b.maxY - b.minY);
    float.style.left = Math.max(8, x) + 'px';
    float.style.top = y + 'px';
    return { x: Math.max(8, x), y };
  };
  const save = (edge, x, y) => {
    const b = bounds();
    const ratio = edge === 'bottom'
      ? (b.maxX ? Math.max(0, Math.min(1, x / b.maxX)) : .5)
      : (b.maxY > b.minY ? Math.max(0, Math.min(1, (y - b.minY) / (b.maxY - b.minY))) : .5);
    saved = { edge, ratio, layout: body.classList.contains('sign-layout-horizontal') ? 'horizontal' : 'vertical' };
    try { localStorage.setItem(key, JSON.stringify(saved)); } catch (e) {}
  };
  const restore = () => {
    if (!enabled()) return;
    const edge = ['left', 'right', 'bottom'].includes(saved && saved.edge) ? saved.edge : 'bottom';
    const layout = ['horizontal', 'vertical'].includes(saved && saved.layout)
      ? saved.layout : 'vertical';
    const ratio = Number.isFinite(saved && saved.ratio) ? saved.ratio : 1;
    place(edge, ratio, !saved, layout);
  };
  const clamp = () => {
    if (enabled()) restore();
  };
  const snap = e => {
    const dx = e.clientX, dy = e.clientY;
    const distances = [
      { edge: 'left', distance: dx },
      { edge: 'right', distance: innerWidth - dx },
      { edge: 'bottom', distance: innerHeight - dy }
    ];
    distances.sort((a, b) => a.distance - b.distance);
    const edge = distances[0].edge;
    edgeClass(edge);
    clearInlinePosition();
    const b = bounds();
    const x = edge === 'left' ? 8 :
      edge === 'right' ? innerWidth - b.r.width - 8 :
        Math.max(8, Math.min(b.maxX, dx - drag.dx));
    const y = edge === 'bottom' ? b.maxY :
      Math.max(b.minY, Math.min(b.maxY, dy - drag.dy));
    float.style.left = x + 'px';
    float.style.top = y + 'px';
    save(edge, x, y);
  };
  layoutButton.onclick = () => {
    if (!enabled()) return;
    const edge = currentEdge(), next = body.classList.contains('sign-layout-horizontal') ? 'vertical' : 'horizontal';
    const ratio = Number.isFinite(saved && saved.ratio) ? saved.ratio : .5;
    const position = place(edge, ratio, false, next);
    save(edge, position.x, position.y);
  };

  handle.onpointerdown = e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const r = float.getBoundingClientRect();
    drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
    float.style.left = r.left + 'px';
    float.style.top = r.top + 'px';
    handle.setPointerCapture(e.pointerId);
  };
  handle.onpointermove = e => {
    if (!drag || drag.id !== e.pointerId) return;
    e.preventDefault();
    const b = bounds();
    const left = Math.max(8, Math.min(b.maxX, e.clientX - drag.dx));
    const top = Math.max(b.minY, Math.min(b.maxY, e.clientY - drag.dy));
    float.style.left = left + 'px';
    float.style.top = top + 'px';
  };
  handle.onpointerup = e => {
    if (!drag || drag.id !== e.pointerId) return;
    snap(e);
    drag = null;
  };
  handle.onpointercancel = () => { drag = null; };
  addEventListener('resize', clamp);
  window.vellumRestoreSignDock = restore;
  window.vellumResetSignDockPosition = resetPosition;
})();

// Close the current document so you can open the right one.
const emptyEl = $('empty');
App.closeDoc = async () => {
  clearTimeout(App.store.t);
  if (App.pdf) await App.pdf.destroy();
  Object.assign(App, { pdf: null, bytes: null, annots: {}, fields: {}, selected: null, hasForms: false, name: 'document.pdf' });
  document.body.classList.remove('has-sel', 'has-text');
  document.body.classList.add('no-document');
  App.resetSec();
  App.history.reset();
  $('pages').innerHTML = ''; $('pages').appendChild(emptyEl);
  $('docname').textContent = 'Vellum'; $('file').value = '';
  App.setTool('select'); scrollTo(0, 0);
  await App.store.put('doc', null);
};
$('closeDocBtn').onclick = () => { $('menu').hidden = true; if (App.pdf) $('closeDlg').showModal(); };
$('closeNo').onclick = () => $('closeDlg').close();
$('closeYes').onclick = async () => { $('closeDlg').close(); await App.closeDoc(); };

// Edit mode: marks stay locked until you turn editing on (or pick an editing tool).
App.editing = false;
App.setEditing = on => {
  App.editing = on;
  document.body.classList.toggle('editing', on);
  $('editBtn').classList.toggle('on', on);
  if (!on) { App.tools.select(null); App.setTool(App.hasForms ? 'fill' : 'select'); }
};
$('editBtn').onclick = () => App.setEditing(!App.editing);

// Duplicate the selected mark (button, or Ctrl+D / Cmd+D on a computer)
$('dupBtn').onclick = () => App.tools.duplicate();
addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && App.selected && !e.target.isContentEditable && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) { e.preventDefault(); App.tools.duplicate(); }
});

// Edit text: put the cursor into the selected text box or note
$('editTextBtn').onclick = () => { if (App.selected) App.tools.edit(App.selected.n, App.selected.id); };
