// Everything that talks to Firebase: sign-in, creating signing links, the requests list, and building the signed PDF.
App.cloud = {
  cfg: window.VELLUM_FIREBASE || {},
  CHUNK: 700000,
  esc: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),

  // Says in plain words what is wrong with the Firebase setup, or null if it looks fine.
  problem() {
    const c = this.cfg || {};
    if (!window.firebase) return 'Vellum couldn’t load Firebase. Check your connection, or turn off an ad blocker, then reload.';
    if (!c.apiKey) return 'Vellum can’t find your Firebase settings. Open js/firebase-config.js. It must still start with “window.VELLUM_FIREBASE = {” and have your values inside it. If you replaced the whole file with Firebase’s own code, put the original wrapper back and paste only the values.';
    if (/^PASTE/.test(c.apiKey) || /^PASTE/.test(c.projectId || '')) return 'js/firebase-config.js still has the PASTE_ placeholders. Replace each one with your value, upload the file, then reload.';
    if (!c.projectId || !c.appId) return 'js/firebase-config.js is missing the projectId or appId.';
    return null;
  },
  init() {
    if (this.db) return true;
    if (this.problem()) return false;
    try { if (!firebase.apps.length) firebase.initializeApp(this.cfg); this.auth = firebase.auth(); this.db = firebase.firestore(); }
    catch (e) { this.initError = e.message; return false; }
    return true;
  },
  user() { return new Promise(ok => { const off = this.auth.onAuthStateChanged(u => { off(); ok(u); }); }); },
  async requireUser() {
    if (!this.init()) throw new Error((this.problem() || this.initError || 'Firebase couldn’t start.') + ' (See SETUP.md.)');
    return (await this.user()) || this.askLogin();
  },
  askLogin() {
    return new Promise((ok, no) => {
      const d = $('authDlg'), msg = t => $('auMsg').textContent = t;
      const go = async make => {
        try { msg('One moment…'); const e = $('auEmail').value.trim(), p = $('auPass').value; const r = make ? await this.auth.createUserWithEmailAndPassword(e, p) : await this.auth.signInWithEmailAndPassword(e, p); d.close(); ok(r.user); }
        catch (e) { msg(e.message.replace(/^Firebase: /, '').replace(/ \(auth.*\)\.?$/, '')); }
      };
      $('auIn').onclick = () => go(false); $('auNew').onclick = () => go(true);
      $('auCancel').onclick = () => { d.close(); no(new Error('cancelled')); };
      d.oncancel = e => { e.preventDefault(); $('auCancel').onclick(); };
      msg(''); d.showModal();
    });
  },

  token() { const a = new Uint8Array(24); crypto.getRandomValues(a); return [...a].map(b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join(''); },
  toB64(u) { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); },
  fromB64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; },
  linkUrl(t) { const u = new URL('sign.html', location.href); u.search = ''; u.hash = ''; u.searchParams.set('t', t); return u.href; },
  validExpiryDays(value) {
    const days = Number(value), expiresAt = Date.now() + days * 864e5, date = new Date(expiresAt);
    return Number.isSafeInteger(days) && days > 0 && !Number.isNaN(date.getTime()) && date.getUTCFullYear() <= 9999;
  },

  async createRequest({ name, signers, boxes, copyAllowed, expiryDays = 14 }) {
    if (!this.validExpiryDays(expiryDays)) throw new Error('Enter a whole number of days (at least 1) within the supported date range.');
    expiryDays = Number(expiryDays);
    if (!Array.isArray(signers) || !signers.length || signers.some(s => s.password && !CodeLock.valid(s.password))) throw new Error('A signer password must be 4–32 letters or numbers.');
    const u = await this.requireUser();
    await App.designer.bake();
    const bytes = await App.exporter.make({ flatten: false });
    if (bytes.length > 6e6) throw new Error('This file is too large to send (limit about 6 MB).');
    const parts = []; const b64 = this.toB64(bytes);
    for (let i = 0; i < b64.length; i += this.CHUNK) parts.push(b64.slice(i, i + this.CHUNK));
    const db = this.db, ts = firebase.firestore.FieldValue.serverTimestamp(), reqId = this.token().slice(0, 16);
    await db.collection('requests').doc(reqId).set({ ownerUid: u.uid, name, chunks: parts.length, createdAt: ts });
    await Promise.all(parts.map((p, i) => db.collection('requests').doc(reqId).collection('chunks').doc(String(i)).set({ i, data: p })));
    const out = [];
    for (const s of signers) {
      const tok = this.token();
      const password = s.password || '', locked = !!password;
      const secured = locked ? await CodeLock.encrypt(bytes, password) : { bytes, meta: null };
      const securedB64 = this.toB64(secured.bytes), linkParts = [];
      for (let i = 0; i < securedB64.length; i += this.CHUNK) linkParts.push(securedB64.slice(i, i + this.CHUNK));
      const mine = boxes.filter(([, a]) => (a.signer || 1) === s.no).map(([n, a]) => ({ id: a.id, page: n, x: a.x, y: a.y, w: a.w, h: a.h, kind: a.kind }));
      await db.collection('links').doc(tok).set({ ownerUid: u.uid, ownerEmail: u.email, reqId, docName: name, signerNo: s.no, signerName: s.name, signerEmail: s.email,
        boxes: mine, chunks: linkParts.length, locked, enc: secured.meta, copyAllowed: !!copyAllowed, used: false, createdAt: ts, expiryDays, expiresAt: firebase.firestore.Timestamp.fromMillis(Date.now() + expiryDays * 864e5) });
      await Promise.all(linkParts.map((p, i) => db.collection('links').doc(tok).collection('chunks').doc(String(i)).set({ i, data: p })));
      out.push({ ...s, token: tok, url: this.linkUrl(tok), docName: name, ownerEmail: u.email, expiryDays, reqId, chunks: linkParts.length, requestChunks: parts.length });
    }
    return out;
  },

  async retireGeneratedLinks(links) {
    if (!Array.isArray(links) || !links.length) return;
    const requests = new Map();
    for (const link of links) {
      if (!link.token || !link.reqId || !Number.isInteger(link.chunks) || !Number.isInteger(link.requestChunks)) {
        throw new Error('The previous links cannot be retired safely. They may still work.');
      }
      const count = requests.get(link.reqId);
      if (count !== undefined && count !== link.requestChunks) throw new Error('The previous request data is inconsistent.');
      requests.set(link.reqId, link.requestChunks);
    }

    const batch = this.db.batch();
    for (const link of links) {
      const ref = this.db.collection('links').doc(link.token);
      for (let i = 0; i < link.chunks; i++) batch.delete(ref.collection('chunks').doc(String(i)));
      batch.delete(ref);
    }
    for (const [reqId, chunks] of requests) {
      const ref = this.db.collection('requests').doc(reqId);
      for (let i = 0; i < chunks; i++) batch.delete(ref.collection('chunks').doc(String(i)));
      batch.delete(ref);
    }
    await batch.commit();
  },

  // ----- Email, sent from inside Vellum through EmailJS (your Gmail) -----
  emailReady() {
    const E = window.VELLUM_EMAIL || {}, v = [E.publicKey, E.serviceId, E.templateId];
    return v.every(x => x && !/^PASTE/.test(x));
  },
  async emailjs({ to, name, subject, html }) {
    const E = window.VELLUM_EMAIL || {}, u = this.auth && this.auth.currentUser;
    const r = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ service_id: E.serviceId, template_id: E.templateId, user_id: E.publicKey,
        template_params: { to_email: to, to_name: name || '', subject, message_html: html, reply_to: (u && u.email) || '', from_name: (u && u.email) || 'Vellum' } })
    });
    if (!r.ok) throw new Error(await r.text());
  },
  mailHtml(text, url, label) { // your words, with [link] turned into short text that opens the real link
    const E = this.esc, a = `<a href="${E(url)}" style="color:#7a5a1f;font-weight:600">${E(label)}</a>`, h = E(text).replace(/\n/g, '<br>');
    return h.includes('[link]') ? h.replace('[link]', a) : h + '<br><br>' + a;
  },
  shortLabel(path, id) { return `${location.host}/${path}/${id.slice(0, 6)}`; },
  copyUrl(code) { const u = new URL('copy.html', location.href); u.search = ''; u.hash = ''; u.searchParams.set('d', code); return u.href; },

  composeEmail(l) {
    this.mail = l; const first = (l.name || '').split(' ')[0] || 'there';
    this.mailLinkSent = false;
    $('mTo').value = l.email || ''; $('mTo').readOnly = false; $('mSubj').value = `Please sign: ${l.docName}`;
    const days = l.expiryDays || 14;
    $('mBody').value = `Hi ${first},\n\nPlease review and sign “${l.docName}”.\n\n[link]\n\nThe link works once and expires in ${days} ${days === 1 ? 'day' : 'days'}.\n\nThank you,\n${l.ownerEmail || ''}`;
    $('mMsg').textContent = this.emailReady() ? '' : 'Email isn’t set up yet (see EMAIL-SETUP.md). You can still use your email app; protected requests need two separate drafts.';
    $('mSend').disabled = false; $('mailDlg').showModal();
  },
  async sendMail() {
    const l = this.mail, to = $('mTo').value.trim();
    if (!this.emailReady()) return ($('mMsg').textContent = 'Email isn’t set up yet (see EMAIL-SETUP.md). Use “Use my email app” instead.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return ($('mMsg').textContent = 'Please enter a valid email address.');
    $('mSend').disabled = true; $('mMsg').textContent = 'Sending…';
    try {
      if (!this.mailLinkSent) {
        await this.emailjs({ to, name: l.name, subject: $('mSubj').value, html: this.mailHtml($('mBody').value, l.url, this.shortLabel('sign', l.token)) });
        this.mailLinkSent = true;
        $('mTo').readOnly = true;
      }
      if (l.password) {
        const first = (l.name || '').split(' ')[0] || 'there';
        const text = `Hi ${first},\n\nYour temporary signing password for “${l.docName}” is:\n\n${l.password}\n\nIt works only while the signing link is available and expires when the link expires.`;
        await this.emailjs({ to, name: l.name, subject: `Temporary signing password: ${l.docName}`, html: this.esc(text).replace(/\n/g, '<br>') });
      }
      $('mailDlg').close(); App.settings.toast(l.password ? 'Two emails sent.' : 'Email sent.');
    } catch (e) {
      $('mSend').disabled = false;
      $('mMsg').textContent = this.mailLinkSent && l.password
        ? 'The link email was sent, but the password email failed: ' + e.message + ' Send again to retry the password email.'
        : 'The email service said: ' + e.message;
    }
  },
  mailApp() { // plain email in your own email app, with the full link
    const l = this.mail, to = $('mTo').value.trim(), openDraft = (subject, body) => {
      const a = document.createElement('a');
      a.href = `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`; a.click();
    };
    openDraft($('mSubj').value, $('mBody').value.replace('[link]', l.url));
    if (l.password) {
      const first = (l.name || '').split(' ')[0] || 'there';
      openDraft(`Temporary signing password: ${l.docName}`, `Hi ${first},\n\nYour temporary signing password for “${l.docName}” is:\n\n${l.password}\n\nIt works only while the signing link is available and expires when the link expires.`);
    }
  },
  linkInfo(l) { return { name: l.signerName, email: l.signerEmail, url: this.linkUrl(l.token), docName: l.docName, token: l.token, ownerEmail: l.ownerEmail, expiryDays: l.expiryDays || 14, locked: !!l.locked }; },

  async regenerateLink(l, password = '') {
    if (l.used) throw new Error('This signer has already signed; their link can’t be regenerated.');
    if (l.locked && !CodeLock.valid(password)) throw new Error('Enter a password with 4–32 letters or numbers to regenerate this protected link.');
    const u = await this.requireUser();
    if (u.uid !== l.ownerUid) throw new Error('You can only regenerate links for your own requests.');
    if (!l.reqId) throw new Error('The original request data is unavailable, so this link can’t be regenerated.');

    const req = await this.db.collection('requests').doc(l.reqId).collection('chunks').get();
    const parts = req.docs.map(d => d.data()).sort((a, b) => a.i - b.i).map(c => c.data);
    if (!parts.length) throw new Error('The original document is unavailable, so this link can’t be regenerated.');
    const bytes = this.fromB64(parts.join(''));
    if (bytes.length > 6e6) throw new Error('This file is too large to send (limit about 6 MB).');

    const expiryDays = this.validExpiryDays(l.expiryDays) ? Number(l.expiryDays) : 14;
    const secured = password ? await CodeLock.encrypt(bytes, password) : { bytes, meta: null };
    const b64 = this.toB64(secured.bytes), linkParts = [];
    for (let i = 0; i < b64.length; i += this.CHUNK) linkParts.push(b64.slice(i, i + this.CHUNK));
    const token = this.token(), db = this.db, oldRef = db.collection('links').doc(l.token), newRef = db.collection('links').doc(token);
    const now = Date.now(), createdAt = firebase.firestore.Timestamp.fromMillis(now);
    const expiresAt = firebase.firestore.Timestamp.fromMillis(now + expiryDays * 864e5);
    const renewed = {
      ownerUid: u.uid, ownerEmail: l.ownerEmail || u.email, reqId: l.reqId, docName: l.docName,
      signerNo: l.signerNo, signerName: l.signerName, signerEmail: l.signerEmail,
      boxes: l.boxes || [], chunks: linkParts.length, locked: !!password, enc: secured.meta,
      copyAllowed: !!l.copyAllowed, used: false, createdAt,
      expiryDays, expiresAt
    };

    await newRef.set(renewed);
    try {
      await Promise.all(linkParts.map((data, i) => newRef.collection('chunks').doc(String(i)).set({ i, data })));
    } catch (error) {
      try {
        const cleanup = db.batch();
        linkParts.forEach((_, i) => cleanup.delete(newRef.collection('chunks').doc(String(i))));
        cleanup.delete(newRef);
        await cleanup.commit();
      } catch (cleanupError) {
        throw new Error(`The new link could not be completed (${error.message}); cleanup also failed (${cleanupError.message}).`);
      }
      throw error;
    }

    try {
      const cleanup = db.batch();
      for (let i = 0; i < (l.chunks || 0); i++) cleanup.delete(oldRef.collection('chunks').doc(String(i)));
      cleanup.delete(oldRef);
      await cleanup.commit();
    } catch (error) {
      try {
        const rollback = db.batch();
        linkParts.forEach((_, i) => rollback.delete(newRef.collection('chunks').doc(String(i))));
        rollback.delete(newRef);
        await rollback.commit();
      } catch (rollbackError) {
        throw new Error(`Could not retire the old link (${error.message}); the replacement may still be active (${rollbackError.message}).`);
      }
      throw new Error(`Could not retire the old link: ${error.message}`);
    }

    return { ...renewed, name: l.signerName, email: l.signerEmail, token, url: this.linkUrl(token), password };
  },

  // The requests list
  async list() {
    const u = await this.requireUser();
    return (await this.db.collection('links').where('ownerUid', '==', u.uid).get()).docs.map(d => ({ token: d.id, ...d.data() }));
  },
  async openDashboard() {
    $('sendPanel').hidden = false; document.body.classList.add('noscroll');
    const body = $('spBody'); body.innerHTML = '<p class="spmsg">Loading…</p>';
    try { this.render(await this.list()); }
    catch (e) { body.innerHTML = `<p class="spmsg">${this.esc(e.message === 'cancelled' ? 'Sign in to see your signature requests.' : e.message)}</p><button class="pbtn gold" id="spRetry">Try again</button>`; $('spRetry').onclick = () => this.openDashboard(); }
  },
  render(all) {
    const by = {}; all.forEach(l => (by[l.reqId] = by[l.reqId] || []).push(l));
    const ms = l => (l.createdAt && l.createdAt.toMillis ? l.createdAt.toMillis() : 0);
    const reqs = Object.values(by).map(ls => ls.sort((a, b) => a.signerNo - b.signerNo)).sort((a, b) => ms(b[0]) - ms(a[0]));
    const E = this.esc, expired = l => l.expiresAt && typeof l.expiresAt.toMillis === 'function' && l.expiresAt.toMillis() < Date.now();
    const tot = (ls, k, used) => ls.filter(l => !used || l.used).reduce((n, l) => n + l.boxes.filter(b => b.kind === k).length, 0);
    this.reqs = by;
    $('spBody').innerHTML = (reqs.length ? reqs.map(ls => {
      const nd = ls.filter(l => l.used).length, every = nd === ls.length, wants = ls.filter(l => l.result && l.result.wantsCopy).length, sent = ls.some(l => l.copySentAt);
      const copyLine = !ls[0].copyAllowed ? '' : sent ? 'Signed copies sent ✓' : wants ? `${wants} asked for a signed copy` : 'Signed copies allowed · nobody has asked yet';
      const date = v => v && typeof v.toDate === 'function' ? v.toDate().toLocaleString() : '—';
      return `<div class="rq" data-req="${ls[0].reqId}"><div class="rqh"><b>${E(ls[0].docName)}</b><span>${nd} of ${ls.length} signed</span></div>
        <div class="rqs">Sent ${E(date(ls[0].createdAt))}</div>
        <div class="rqs">${tot(ls, 'signature', 1)}/${tot(ls, 'signature')} signatures · ${tot(ls, 'initials', 1)}/${tot(ls, 'initials')} initials${copyLine ? '<br>' + copyLine : ''}</div>
        ${ls.map(l => `<div class="rqrow"><span><b>${E(l.signerName || 'Signer ' + l.signerNo)}</b><small class="rqaudit">Sent ${E(date(l.createdAt))} · Expires ${E(date(l.expiresAt))}${l.openedAt ? ' · Opened ' + E(date(l.openedAt)) : ''}</small></span><em class="${l.used ? 'ok' : ''}">${l.used && l.signedAt ? 'Signed ' + E(date(l.signedAt)) : expired(l) ? 'Expired' : l.openedAt ? 'Opened · waiting' : 'Waiting'}</em>${l.used ? '' : `<button class="pbtn" data-act="copy" data-t="${l.token}">Copy link</button><button class="pbtn" data-act="regenerate" data-t="${l.token}">Regenerate</button>`}</div>`).join('')}
        <div class="rqf"><button class="pbtn gold" data-act="open" ${nd ? '' : 'disabled'}>Open${every ? '' : ' (partial)'}</button><button class="pbtn" data-act="dl" ${nd ? '' : 'disabled'}>Download PDF + record</button>${ls[0].copyAllowed && every && wants && !sent ? '<button class="pbtn gold" data-act="copies">Send signed copies</button>' : ''}<button class="pbtn del" data-act="rm">Delete</button></div></div>`;
    }).join('') : '<p class="spmsg">No requests yet. Tap “New request”.</p>') +
      `<p class="spmsg">Signed in as ${E(this.auth.currentUser.email)} · <button class="linkbtn" id="spOut">Sign out</button></p>`;
  },

  openInEditor: async function (bytes, name) { // look at a signed PDF right here in Vellum
    App.resetSec(); App.annots = {}; App.fields = {}; App.selected = null;
    await App.viewer.load(bytes);
    App.name = name; App.hasUnsavedWork = false; App.counter(); App.store.saveSoon({ markDirty: false });
    $('sendPanel').hidden = true; document.body.classList.remove('noscroll'); App.home.hide(); App.setTool('select');
  },

  // One tap: email every signer who asked for a signed copy a link to download it (works for 30 days)
  async sendCopies(reqId, ls) {
    const want = ls.filter(l => l.used && l.result && l.result.wantsCopy && l.result.copyEmail);
    if (!want.length) return App.settings.toast('Nobody has asked for a copy.');
    if (!confirm('Email a signed copy link to:\n\n' + want.map(l => `${l.signerName} <${l.result.copyEmail}>`).join('\n'))) return;
    App.settings.toast('Building the signed PDF…');
    const bytes = await this.compose(reqId, ls);
    if (bytes.length > 7e6) throw new Error('The signed file is too large to share this way (limit about 7 MB).');
    const u = await this.requireUser(), db = this.db, code = this.token(), b64 = this.toB64(bytes), parts = [];
    for (let i = 0; i < b64.length; i += this.CHUNK) parts.push(b64.slice(i, i + this.CHUNK));
    const ts = firebase.firestore.FieldValue.serverTimestamp(), name = ls[0].docName;
    await db.collection('deliveries').doc(code).set({ ownerUid: u.uid, docName: name, chunks: parts.length, createdAt: ts, expiresAt: firebase.firestore.Timestamp.fromMillis(Date.now() + 30 * 864e5) });
    await Promise.all(parts.map((p, i) => db.collection('deliveries').doc(code).collection('chunks').doc(String(i)).set({ i, data: p })));
    const url = this.copyUrl(code);
    await Promise.all(ls.map(l => db.collection('links').doc(l.token).update({ deliveryCode: code, deliveryChunks: parts.length, copySentAt: ts })));
    let sent = 0;
    if (this.emailReady()) {
      for (const l of want) {
        const first = (l.signerName || '').split(' ')[0] || 'there';
        try { await this.emailjs({ to: l.result.copyEmail, name: l.signerName, subject: `Signed copy: ${name}`, html: this.mailHtml(`Hi ${first},\n\nEveryone has signed “${name}”. Here is your signed copy:\n\n[link]\n\nThis link works for 30 days.`, url, this.shortLabel('copy', code)) }); sent++; } catch (e) {}
      }
    }
    if (sent === want.length) App.settings.toast(`Signed copy sent to ${sent} ${sent === 1 ? 'person' : 'people'}.`);
    else prompt('Email isn’t set up or some emails failed. Share this signed-copy link yourself (works for 30 days):', url);
    this.openDashboard();
  },

  async compose(reqId, ls) { // the original file + everyone's signatures + a signing record page
    const snap = await this.db.collection('requests').doc(reqId).collection('chunks').get();
    const bytes = this.fromB64(snap.docs.map(d => d.data()).sort((a, b) => a.i - b.i).map(c => c.data).join(''));
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
    const { PDFDocument, StandardFonts, rgb } = PDFLib, doc = await PDFDocument.load(bytes), pages = doc.getPages(), font = await doc.embedFont(StandardFonts.Helvetica);
    const clean = s => String(s).replace(/[^\x00-\xFF]/g, '?');
    for (const L of ls.filter(l => l.used && l.result)) {
      const sig = L.result.sig && await doc.embedPng(L.result.sig), ini = L.result.initials && await doc.embedPng(L.result.initials), when = L.signedAt.toDate();
      for (const b of L.boxes) {
        const pg = pages[b.page - 1]; if (!pg) continue;
        const W = pg.getWidth(), H = pg.getHeight(), x = b.x * W, w = b.w * W, h = b.h * H, y = H - (b.y + b.h) * H, img = b.kind === 'signature' ? sig : b.kind === 'initials' ? ini : null;
        if (img) { const r = Math.min(w / img.width, h / img.height); pg.drawImage(img, { x: x + (w - img.width * r) / 2, y: y + (h - img.height * r) / 2, width: img.width * r, height: img.height * r }); }
        else if (b.kind === 'date') pg.drawText(when.toLocaleDateString(), { x: x + 2, y: y + h * .3, size: Math.min(12, h * .6), font, color: rgb(.07, .08, .18) });
      }
    }
    const rec = doc.addPage([612, 792]); let y = 740;
    const line = (t, size = 10, gap = 16) => { rec.drawText(clean(t), { x: 50, y, size, font }); y -= gap; };
    const date = v => v && typeof v.toDate === 'function' ? v.toDate().toLocaleString() : '—';
    const complete = ls.every(l => l.used && l.signedAt);
    line('Signing record', 20, 30); line(ls[0].docName, 11, 24);
    line('Status: ' + (complete ? 'Complete' : 'In progress'), 10, 16);
    line('Sent: ' + date(ls[0].createdAt), 9, 13);
    line('Expires: ' + date(ls[0].expiresAt), 9, 18);
    line('Fingerprint of the original file (SHA-256):', 9, 13); line(hash.slice(0, 32), 9, 13); line(hash.slice(32), 9, 24); line('Request ' + ls[0].reqId, 9, 28);
    for (const l of ls) {
      line(`${l.signerName || 'Signer ' + l.signerNo}${l.signerEmail ? ' <' + l.signerEmail + '>' : ''}`, 11, 15);
      if (l.openedAt) line('First opened: ' + date(l.openedAt), 9, 13);
      if (l.used) { line('Signed: ' + date(l.signedAt), 9, 13); line('Agreed to use electronic records and signatures.', 9, 13); line('Device: ' + (l.ua || '').slice(0, 80), 8, 22); }
      else line('Has not signed yet.', 9, 22);
    }
    return doc.save();
  },
  async deleteRequest(reqId, ls) {
    const dl = ls.find(l => l.deliveryCode);
    if (dl) { for (let i = 0; i < (dl.deliveryChunks || 0); i++) await this.db.collection('deliveries').doc(dl.deliveryCode).collection('chunks').doc(String(i)).delete(); await this.db.collection('deliveries').doc(dl.deliveryCode).delete(); }
    for (const l of ls) { for (let i = 0; i < l.chunks; i++) await this.db.collection('links').doc(l.token).collection('chunks').doc(String(i)).delete(); await this.db.collection('links').doc(l.token).delete(); }
    const n = ls[0].chunks; for (let i = 0; i < n; i++) await this.db.collection('requests').doc(reqId).collection('chunks').doc(String(i)).delete();
    await this.db.collection('requests').doc(reqId).delete();
  }
};

$('spBody').onclick = async e => {
  const b = e.target.closest('button'); if (!b) return;
  const C = App.cloud;
  if (b.id === 'spOut') { await C.auth.signOut(); return C.openDashboard(); }
  const card = b.closest('.rq'), reqId = card && card.dataset.req, ls = reqId && C.reqs[reqId], act = b.dataset.act;
  try {
    if (act === 'copy') { const url = C.linkUrl(b.dataset.t); try { await navigator.clipboard.writeText(url); App.settings.toast('Link copied.'); } catch (x) { prompt('Copy this link:', url); } }
    else if (act === 'regenerate') {
      const old = ls.find(l => l.token === b.dataset.t);
      if (!old) throw new Error('This link is no longer available. Refresh the request list and try again.');
      let password = '';
      if (old.locked) {
        const remembered = (App.sign.links || []).find(l => l.token === old.token);
        password = prompt('This link is password-protected. Enter a new 4–32 character password, or re-enter the previous password to keep it. The signer will receive it in a separate email.', remembered && remembered.password || '');
        if (password === null) return;
        if (!CodeLock.valid(password)) return App.settings.toast('Use 4–32 letters or numbers. Spaces and dashes are ignored.');
      }
      const replacement = await C.regenerateLink(old, password);
      const all = Object.values(C.reqs).flat().map(l => l.token === old.token ? replacement : l);
      C.render(all);
      App.sign.links = (App.sign.links || []).filter(l => l.token !== old.token).concat(replacement);
      C.composeEmail(replacement);
    }
    else if (act === 'mail') C.composeEmail(C.linkInfo(ls.find(l => l.token === b.dataset.t)));
    else if (act === 'open') { App.settings.toast('Building the signed PDF…'); await C.openInEditor(await C.compose(reqId, ls), ls[0].docName.replace(/\.pdf$/i, '') + '-signed.pdf'); }
    else if (act === 'dl') { App.settings.toast('Building the signed PDF…'); App.settings.offer(await C.compose(reqId, ls), ls[0].docName.replace(/\.pdf$/i, '') + '-signed.pdf'); }
    else if (act === 'copies') await C.sendCopies(reqId, ls);
    else if (act === 'rm' && confirm('Delete this request? Unused links and any shared signed copy will stop working.')) { await C.deleteRequest(reqId, ls); C.openDashboard(); }
  } catch (x) { App.settings.toast('Something went wrong: ' + x.message); }
};
$('mSend').onclick = () => App.cloud.sendMail();
$('mCancel').onclick = () => $('mailDlg').close();
$('mApp').onclick = () => App.cloud.mailApp();
$('spNew').onclick = () => {
  $('sendPanel').hidden = true; document.body.classList.remove('noscroll');
  if (!App.pdf) $('file').click();
  App.sign.showDock();
  App.settings.toast('Place signature boxes, then tap Send.');
};
