// Getting a document ready for signing: signature/initial/date boxes, finding "Signature ____" lines,
// the "left to complete" counter, and the Send box.
App.sign = {
  currentSigner: 1, myName: '', generating: false, pending: null, links: [],
  signerColors: ['#d4b483', '#7cc4ff', '#9be38f', '#f29ec7'],

  all() { return Object.entries(App.annots).flatMap(([n, l]) => l.filter(a => a.type === 'sig').map(a => [+n, a])); },
  passwordProblem(value) {
    const password = String(value || '').replace(/[\s-]/g, '');
    if (!password) return '';
    if (password.length < 4) return `Too short: ${password.length} characters after spaces and dashes are ignored; use at least 4.`;
    if (password.length > 32) return `Too long: ${password.length} characters after spaces and dashes are ignored; use 32 or fewer.`;
    if (!CodeLock.valid(password)) return 'Use letters and numbers only; spaces and dashes are ignored.';
    return '';
  },
  expiryProblem() {
    return App.cloud.validExpiryDays($('sendExpiry').value) ? '' : 'Enter a whole number of days (at least 1) within the supported date range.';
  },
  validatePasswords() {
    const inputs = [...$('sendRows').querySelectorAll('[data-f=password]')];
    const invalid = inputs.map(input => ({
      input,
      name: document.querySelector(`[data-no="${input.dataset.no}"][data-f=name]`).value.trim() || `Signer ${input.dataset.no}`,
      problem: this.passwordProblem(input.value)
    })).find(item => item.problem);
    const expiryProblem = this.expiryProblem();
    const message = $('sendMsg'), sendGo = $('sendGo');
    if (invalid || expiryProblem) {
      message.textContent = invalid ? `${invalid.name}: ${invalid.problem}` : expiryProblem;
      message.classList.add('error');
      message.dataset.validationError = 'true';
      sendGo.disabled = true;
      return false;
    }
    if (message.dataset.validationError === 'true') {
      message.textContent = this.pending && this.pending.dirty
        ? 'Document, signer details or link settings changed. Regenerate the links before sending or copying them.'
        : '';
      message.classList.remove('error');
      delete message.dataset.validationError;
    }
    sendGo.disabled = this.generating || sendGo.hidden;
    return true;
  },
  renderLinks(links, disabled = false) {
    this.links = App.sign.links = links;
    $('sendOut').innerHTML = links.map((l, i) => `<div class="lrow"><span>${App.cloud.esc(l.name)}${l.password ? `<small class="rqaudit">Password: ${App.cloud.esc(l.password)}</small>` : '<small class="rqaudit">No password</small>'}</span><div>
      <button class="pbtn" data-i="${i}" data-a="copy">Copy link</button>${l.password ? `<button class="pbtn" data-i="${i}" data-a="copy-password">Copy password</button>` : ''}${navigator.share ? `<button class="pbtn" data-i="${i}" data-a="share">Share</button>` : ''}<button class="pbtn" data-i="${i}" data-a="mail">Email</button></div></div>`).join('');
    if (disabled) $('sendOut').querySelectorAll('button').forEach(button => { button.disabled = true; });
  },
  markLinksDirty() {
    if (!this.pending) return;
    this.pending.dirty = true;
    $('sendOut').querySelectorAll('button').forEach(button => { button.disabled = true; });
    if ($('sendMsg').dataset.validationError !== 'true') $('sendMsg').textContent = 'Document, signer details or link settings changed. Regenerate the links before sending or copying them.';
    this.validatePasswords();
  },
  moveInlineTools(docked) {
    const context = $('ctx'), fontbar = $('fontbar');
    const target = $(docked ? 'signContextSegment' : 'float');
    if (docked) {
      target.appendChild(context);
      target.appendChild(fontbar);
    } else {
      target.appendChild(fontbar);
      target.appendChild(context);
    }
  },
  showDock() {
    if (!document.body.classList.contains('tray-sign') &&
        document.body.classList.contains('dock-active') && window.vellumCloseToolDock) {
      window.vellumCloseToolDock();
    }
    const panel = $('traySign');
    panel.insertBefore($('signContextSegment'), panel.children[1] || null);
    panel.appendChild($('trayActions'));
    document.body.classList.add('tray-sign', 'dock-active');
    this.moveInlineTools(true);
    if (window.vellumRestoreToolDock) window.vellumRestoreToolDock();
    if (window.vellumUpdateDockTabs) window.vellumUpdateDockTabs();
  },
  hideDock() {
    const float = $('float');
    float.appendChild($('signContextSegment'));
    float.appendChild($('trayActions'));
    document.body.classList.remove('tray-sign', 'dock-active');
    this.moveInlineTools(false);
    if (window.vellumResetToolDockPosition) window.vellumResetToolDockPosition();
    if (window.vellumUpdateDockTabs) window.vellumUpdateDockTabs();
  },

  count() { // "3 signatures · 2 initials to complete"
    const el = $('sigCount'); if (!el) return;
    const b = this.all().map(x => x[1]), s = b.filter(a => a.kind === 'signature'), i = b.filter(a => a.kind === 'initials');
    const ls = s.filter(a => !a.img).length, li = i.filter(a => !a.img).length;
    el.hidden = !(s.length + i.length);
    el.textContent = ls + li === 0 ? 'All signed ✓' :
      [ls && `${ls} ${ls === 1 ? 'signature' : 'signatures'}`, li && `${li} ${li === 1 ? 'initial' : 'initials'}`].filter(Boolean).join(' · ') + ' to complete';
  },

  async tap(n, a) { // sign one of your own boxes right here
    if (a.kind === 'date') { a.text = new Date().toLocaleDateString(); return this.refresh(); }
    const r = await SigPad.open({ kind: a.kind, name: this.myName, askAll: true });
    if (!r) return;
    if (r.text) this.myName = r.text;
    for (const [, b] of this.all()) if (b.kind === a.kind && (b === a || r.all)) b.img = r.img;
    this.refresh();
  },
  refresh() { App.nav.redraw(); App.store.saveSoon(); },

  // Look for labels like "Signature:" and put a box on the line to the right of each.
  async detect() {
    if (!App.pdf) return App.settings.toast('Open a PDF first.');
    let found = 0;
    for (let n = 1; n <= App.pdf.numPages; n++) {
      const page = await App.pdf.getPage(n), [x0, y0, x1, y1] = page.view, W = x1 - x0, H = y1 - y0;
      const items = (await page.getTextContent()).items.filter(t => t.str && t.str.trim());
      for (const t of items) {
        if (t.str.length > 40) continue; // skip sentences
        const kind = /\binitials?\b/i.test(t.str) ? 'initials' : /\bsignature\b|\bsign here\b/i.test(t.str) ? 'signature' : null;
        if (!kind) continue;
        const e = t.transform[4], f = t.transform[5], right = e + t.width, m = t.str.match(/_{3,}/);
        let sx, ex;
        if (m) { sx = e + t.width * m.index / t.str.length; ex = e + t.width * (m.index + m[0].length) / t.str.length; }
        else {
          const next = items.filter(o => o !== t && Math.abs(o.transform[5] - f) < 4 && o.transform[4] >= right - 2).sort((a, b) => a.transform[4] - b.transform[4])[0];
          sx = right + 6;
          if (next && /^[\s_\-–—.]{3,}$/.test(next.str)) { sx = next.transform[4]; ex = sx + next.width; }
          else ex = next ? next.transform[4] - 6 : Math.min(x1 - 36, sx + 240);
        }
        if (ex - sx < 50) ex = sx + 200;
        const bw = Math.min(ex - sx, kind === 'initials' ? 90 : 260), bh = kind === 'initials' ? 28 : 32, top = f - 3 + bh;
        const a = { id: App.tools.uid(), type: 'sig', kind, x: (sx - x0) / W, y: (y1 - top) / H, w: bw / W, h: bh / H, signer: this.currentSigner, img: null, text: '', color: '#d4b483' };
        const list = App.tools.list(n);
        if (list.some(b => b.type === 'sig' && Math.abs(b.x - a.x) < .05 && Math.abs(b.y - a.y) < .03)) continue;
        list.push(a); found++;
      }
    }
    this.refresh();
    App.settings.toast(found ? `Found ${found} ${found === 1 ? 'spot' : 'spots'}. Check them and delete any that are wrong.` : 'No “Signature” or “Initials” labels found. Use the Signature tool to place boxes.');
  },

  // Send for signatures
  async send() {
    if (App.sec.user || App.sec.owner) return App.settings.toast('Remove the password first. Signers open the file without one.');
    const boxes = this.all().filter(([, a]) => !a.img);
    if (!boxes.length) return App.settings.toast('Add signature or initial boxes first.');
    const nos = [...new Set(boxes.map(([, a]) => a.signer || 1))].sort();
    const previous = this.pending, esc = App.cloud.esc;
    if (previous && (previous.documentName !== App.name || previous.documentBytes !== App.bytes || previous.revision !== App.editRevision)) previous.dirty = true;
    $('sendRows').innerHTML = nos.map(no => {
      const saved = previous && previous.signers.find(s => s.no === no);
      return `<section class="signer-card">
      <div class="signer-heading"><span class="signer-dot" style="background:${this.signerColors[no - 1]}"></span><b>Signer ${no}</b></div>
      <div class="signer-fields">
        <label>Name<input type="text" data-no="${no}" data-f="name" value="${esc(saved ? saved.name : '')}" placeholder="Full name" autocomplete="off"></label>
        <label>Email <span>(optional)</span><input type="email" data-no="${no}" data-f="email" value="${esc(saved ? saved.email : '')}" placeholder="name@example.com" autocomplete="off"></label>
        <label class="signer-password">Signing password <span>optional</span><span class="signer-password-control"><input type="text" data-no="${no}" data-f="password" value="${esc(saved ? saved.password : '')}" placeholder="Leave empty for no password" autocomplete="new-password" autocapitalize="characters" spellcheck="false"><button type="button" class="pbtn" data-generate="${no}">Generate</button></span><small>Use 4–32 letters or numbers; spaces and dashes are ignored. A password is never needed to open the signed document.</small></label>
      </div>
    </section>`;
    }).join('');
    this.generating = false;
    $('sendMsg').textContent = ''; $('sendMsg').classList.remove('error'); delete $('sendMsg').dataset.validationError;
    $('sendCopyOk').checked = previous ? previous.copyAllowed : false;
    $('sendExpiry').value = String(previous ? previous.expiryDays : 14);
    $('sendCopyRow').hidden = false; $('sendGo').hidden = false; $('sendGo').disabled = false;
    $('sendGo').textContent = previous ? 'Regenerate links' : 'Create links';
    if (previous) {
      this.renderLinks(previous.links, previous.dirty);
      $('sendMsg').textContent = previous.dirty
        ? 'Document, signer details or link settings changed. Regenerate the links before sending or copying them.'
        : 'Links are ready. If you change the document, signer details or link settings before emailing, regenerate links first.';
    } else {
      this.links = [];
      $('sendOut').innerHTML = '';
    }
    $('sendDlg').showModal();
    this.validatePasswords();
  },
  async go() {
    const replacing = this.pending;
    if (replacing && !confirm('Regenerating will invalidate the links you already created. If you have emailed any of them, you will need to send the replacements. Continue?')) return;
    if (!this.validatePasswords()) {
      const input = [...$('sendRows').querySelectorAll('[data-f=password]')].find(field => this.passwordProblem(field.value));
      if (input) input.focus();
      else $('sendExpiry').focus();
      return;
    }
    const nos = [...new Set(this.all().filter(([, a]) => !a.img).map(([, a]) => a.signer || 1))].sort();
    const signers = nos.map(no => ({ no, name: document.querySelector(`[data-no="${no}"][data-f=name]`).value.trim() || 'Signer ' + no, email: document.querySelector(`[data-no="${no}"][data-f=email]`).value.trim(), password: CodeLock.norm(document.querySelector(`[data-no="${no}"][data-f=password]`).value) }));
    const expiryDays = Number($('sendExpiry').value), copyAllowed = $('sendCopyOk').checked;
    this.generating = true;
    $('sendGo').disabled = true; $('sendMsg').classList.remove('error'); delete $('sendMsg').dataset.validationError; $('sendMsg').textContent = 'Creating links…';
    try {
      const links = await App.cloud.createRequest({ name: App.name, signers, boxes: this.all().filter(([, a]) => !a.img), copyAllowed, expiryDays });
      const next = { links, signers, expiryDays, copyAllowed, documentName: App.name, documentBytes: App.bytes, revision: App.editRevision, dirty: false, unretired: [] };
      const oldLinks = replacing ? [...(replacing.unretired || []), ...replacing.links] : [];
      if (oldLinks.length) {
        try { await App.cloud.retireGeneratedLinks(oldLinks); }
        catch (e) {
          next.unretired = oldLinks;
          this.pending = next;
          this.renderLinks(links);
          $('sendGo').textContent = 'Regenerate links';
          $('sendGo').hidden = false;
          $('sendGo').disabled = false;
          $('sendMsg').textContent = 'New links were created, but the previous links may still work: ' + e.message;
          return;
        }
      }
      this.pending = next;
      this.renderLinks(links);
      const days = links[0].expiryDays;
      $('sendMsg').textContent = `Links are ready. They expire in ${days} ${days === 1 ? 'day' : 'days'}. If you change the document, signer details or link settings before emailing, regenerate links first.`;
      $('sendGo').textContent = 'Regenerate links';
      $('sendGo').hidden = false;
      $('sendCopyRow').hidden = false;
    } catch (e) { $('sendMsg').textContent = e.message === 'cancelled' ? 'Sign in to send.' : e.message; $('sendMsg').classList.add('error'); $('sendGo').disabled = false; }
    finally { this.generating = false; this.validatePasswords(); }
  }
};
$('sigFind').onclick = () => App.sign.detect();
$('sigSend').onclick = () => App.sign.send();
$('signClose').onclick = () => {
  App.sign.hideDock();
};
$('sendGo').onclick = () => App.sign.go();
$('sendClose').onclick = () => $('sendDlg').close();
$('sendRows').onclick = e => {
  const b = e.target.closest('[data-generate]'); if (!b) return;
  document.querySelector(`[data-no="${b.dataset.generate}"][data-f=password]`).value = CodeLock.makeCode();
  App.sign.validatePasswords();
};
$('sendRows').addEventListener('input', e => {
  if (e.target.matches('[data-f=password]')) App.sign.validatePasswords();
  if (e.target.matches('[data-f=name],[data-f=email],[data-f=password]')) App.sign.markLinksDirty();
});
$('sendExpiry').oninput = () => { App.sign.markLinksDirty(); App.sign.validatePasswords(); };
$('sendCopyOk').onchange = () => App.sign.markLinksDirty();
$('sendOut').onclick = async e => {
  const b = e.target.closest('button'); if (!b) return;
  const l = App.sign.links[+b.dataset.i], text = `Please sign ${App.name}:`;
  if (b.dataset.a === 'copy') { try { await navigator.clipboard.writeText(l.url); App.settings.toast('Link copied.'); } catch (x) { prompt('Copy this link:', l.url); } }
  else if (b.dataset.a === 'copy-password') { try { await navigator.clipboard.writeText(l.password); App.settings.toast('Password copied.'); } catch (x) { prompt('Copy this password:', l.password); } }
  else if (b.dataset.a === 'share') { try { await navigator.share({ title: 'Please sign', text, url: l.url }); } catch (x) {} }
  else App.cloud.composeEmail(l);
};
$('sigSigner').onchange = e => {
  const v = +e.target.value;
  App.sign.currentSigner = v;
  if (!App.selected) return;
  const a = App.tools.find(App.selected.n, App.selected.id);
  if (!a || a.type !== 'sig') return;
  a.signer = v; App.sign.refresh();
};
