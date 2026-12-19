// Builds a new PDF with your marks drawn onto it (uses pdf-lib).
App.exporter = {
  async make(opts = {}) {
    const { PDFDocument, rgb, StandardFonts } = PDFLib;
    const doc = await App.pdfLoad(App.bytes);
    const cache = {};
    const getFont = async a => {
      const nm = App.fonts[a.font || 'sans'].pdf[(a.bold ? 1 : 0) + (a.italic ? 2 : 0)];
      return cache[nm] || (cache[nm] = await doc.embedFont(StandardFonts[nm]));
    };
    const pages = doc.getPages();
    // Typed answers go into the PDF's own form fields (they stay editable unless locked in).
    if (App.hasForms) {
      const form = doc.getForm();
      for (const [name, val] of Object.entries(App.fields)) {
        try {
          const f = form.getField(name);
          if (f instanceof PDFLib.PDFTextField) f.setText(String(val));
          else if (f instanceof PDFLib.PDFCheckBox) val ? f.check() : f.uncheck();
          else if (f instanceof PDFLib.PDFRadioGroup) { if (val) f.select(val); }
          else if (val && (f instanceof PDFLib.PDFDropdown || f instanceof PDFLib.PDFOptionList)) f.select(val);
        } catch (e) {}
      }
      if (opts.flatten) form.flatten();
    }
    const col = h => { const v = parseInt(h.slice(1), 16); return rgb((v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255); };
    const wrapText = (text, font, size, maxWidth) => {
      const lines = [];
      const splitWord = word => {
        const parts = []; let part = '';
        for (const char of word) {
          if (part && font.widthOfTextAtSize(part + char, size) > maxWidth) { parts.push(part); part = char; }
          else part += char;
        }
        if (part) parts.push(part);
        return parts;
      };
      for (const paragraph of text.split(/\r?\n/)) {
        if (!paragraph) { lines.push(''); continue; }
        let line = '';
        for (const word of paragraph.split(/\s+/)) {
          if (!word) continue;
          if (line && font.widthOfTextAtSize(`${line} ${word}`, size) > maxWidth) {
            lines.push(line);
            line = '';
          }
          const parts = splitWord(word);
          if (line && font.widthOfTextAtSize(`${line} ${parts[0]}`, size) <= maxWidth) line += ' ';
          else if (line) { lines.push(line); line = ''; }
          lines.push(...parts.slice(0, -1));
          line += parts[parts.length - 1] || '';
        }
        lines.push(line);
      }
      return lines;
    };
    const ctx = doc.context, { PDFName, PDFString } = PDFLib;
    const addLink = (pg, x, y, w, h, a) => { // makes the tappable link inside the saved PDF
      let act;
      if (a.kind === 'page') { const t = pages[(a.page || 1) - 1]; if (!t) return; act = ctx.obj({ S: 'GoTo', D: [t.ref, 'Fit'] }); }
      else if (a.url) act = ctx.obj({ S: 'URI', URI: PDFString.of(App.nav.normUrl(a.url)) });
      else return;
      const ref = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x, y, x + w, y + h], Border: [0, 0, 0], A: act }));
      const arr = pg.node.Annots();
      arr ? arr.push(ref) : pg.node.set(PDFName.of('Annots'), ctx.obj([ref]));
    };
    for (const [n, list] of Object.entries(App.annots)) {
      const pg = pages[n - 1]; if (!pg) continue;
      const { width: W, height: H } = pg.getSize();
      for (const a of list) {
        const c = col(a.color), X = a.x * W, Y = H - a.y * H, w = a.w * W, h = a.h * H;
        if (a.type === 'sig') { // signatures you signed yourself
          if (a.img) { try { const im = await doc.embedPng(a.img), r = Math.min(w / im.width, h / im.height); pg.drawImage(im, { x: X + (w - im.width * r) / 2, y: Y - h + (h - im.height * r) / 2, width: im.width * r, height: im.height * r }); } catch (e) {} }
          else if (a.kind === 'date' && a.text) pg.drawText(a.text, { x: X + 2, y: Y - h + h * .3, size: Math.min(12, h * .6), font: await getFont({}), color: rgb(.07, .08, .18) });
          continue;
        }
        if (a.type === 'image') {
          try { const im = a.src.startsWith('data:image/png') ? await doc.embedPng(a.src) : await doc.embedJpg(a.src); pg.drawImage(im, { x: X, y: Y - h, width: w, height: h }); } catch (e) {}
          continue;
        }
        if (a.type === 'iconbtn' || a.type === 'link') {
          if (a.type === 'iconbtn') {
            pg.drawEllipse({ x: X + w / 2, y: Y - h / 2, xScale: w / 2, yScale: h / 2, color: rgb(.07, .07, .08), borderColor: c, borderWidth: 1.5 });
            const s = Math.min(w, h) * .62 / 24;
            pg.drawSvgPath(App.icons[a.icon || 'home'], { x: X + w / 2 - 12 * s, y: Y - h / 2 + 12 * s, scale: s, borderColor: c, borderWidth: 1.7 });
          }
          addLink(pg, X, Y - h, w, h, a);
          continue;
        }
        if (a.type === 'highlight') pg.drawRectangle({ x: X, y: Y - h, width: w, height: h, color: c, opacity: .38 });
        else if (a.type === 'rect') pg.drawRectangle({ x: X, y: Y - h, width: w, height: h, borderColor: c, borderWidth: a.strokeWidth || 2 });
        else if (a.type === 'ellipse') pg.drawEllipse({ x: X + w / 2, y: Y - h / 2, xScale: w / 2, yScale: h / 2, borderColor: c, borderWidth: a.strokeWidth || 2 });
        else if (a.type === 'arrow') {
          const s = { x: X, y: Y }, e = { x: a.x2 * W, y: H - a.y2 * H }, ang = Math.atan2(e.y - s.y, e.x - s.x);
          const thickness = a.strokeWidth || 2;
          pg.drawLine({ start: s, end: e, thickness, color: c });
          [.5, -.5].forEach(d => pg.drawLine({ start: e, end: { x: e.x - 12 * Math.cos(ang + d), y: e.y - 12 * Math.sin(ang + d) }, thickness, color: c }));
        } else if (a.type === 'text') {
          if (a.outline) pg.drawRectangle({ x: X, y: Y - h, width: w, height: h, borderColor: c, borderWidth: 1 });
          if (!a.text) continue;
          const size = a.fs * W, font = await getFont(a), maxWidth = Math.max(1, w - 4), lineHeight = size * 1.2;
          const text = a.text.replace(/[^\x00-\xFF]/g, '?');
          const lines = wrapText(text, font, size, maxWidth);
          lines.forEach((line, i) => {
            const lineWidth = font.widthOfTextAtSize(line, size);
            const extra = Math.max(0, maxWidth - lineWidth);
            const offset = a.align === 'center' ? extra / 2 : a.align === 'right' ? extra : 0;
            pg.drawText(line, { x: X + 2 + offset, y: Y - size - 1 - i * lineHeight, size, font, color: c });
          });
        }
      }
    }
    App.clean(doc); // drop any old lock first
    if (App.sec.user || App.sec.owner) { // password protection
      const p = App.sec;
      const ownerPassword = p.owner || (typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''));
      doc.encrypt({
        userPassword: p.user || '', ownerPassword,
        permissions: { printing: p.print ? 'highResolution' : false, modifying: p.edit, annotating: p.edit, fillingForms: p.edit, documentAssembly: p.edit, copying: p.copy, contentAccessibility: true }
      });
    }
    return doc.save();
  }
};
