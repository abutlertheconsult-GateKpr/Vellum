// Search embedded PDF text and locally OCR image-only pages.
App.finder = {
  doc: null,
  pageText: new Map(),
  pageItems: new Map(),
  ocrText: new Map(),
  ocrWords: new Map(),
  worker: null,
  workerPromise: null,
  generation: 0,
  highlightTimer: null,

  open() {
    if (!App.pdf) return App.settings.toast('Open a PDF first.');
    this.clearHighlights();
    $('searchInput').value = '';
    $('searchStatus').textContent = '';
    $('searchResults').replaceChildren();
    $('searchGo').disabled = false;
    $('searchDlg').showModal();
    $('searchInput').focus();
  },

  close() {
    this.generation++;
    $('searchGo').disabled = false;
    $('searchDlg').close();
    this.clearHighlights();
  },

  async getPageText(n, page) {
    if (this.pageText.has(n)) return this.pageText.get(n);
    const content = await page.getTextContent();
    const items = content.items.filter(item => typeof item.str === 'string' && item.str.length);
    const text = items.map(item => item.str).join(' ');
    this.pageItems.set(n, items);
    this.pageText.set(n, text);
    return text;
  },

  textHitRects(n, query, index, page) {
    const items = this.pageItems.get(n) || [], chars = [];
    const addSpace = () => {
      if (chars.length && chars[chars.length - 1].char !== ' ') chars.push({ char: ' ', itemIndex: null });
    };
    items.forEach((item, itemIndex) => {
      for (let charIndex = 0; charIndex < item.str.length; charIndex++) {
        const char = item.str[charIndex];
        if (/\s/.test(char)) addSpace();
        else chars.push({ char, itemIndex, charIndex });
      }
      addSpace();
    });
    while (chars.length && chars[chars.length - 1].char === ' ') chars.pop();
    const normalized = chars.map(item => item.char).join('');
    const needle = query.replace(/\s+/g, ' ').trim().toLocaleLowerCase();
    const start = index == null ? normalized.toLocaleLowerCase().indexOf(needle) : index;
    if (start < 0) return [];

    const ranges = new Map();
    chars.slice(start, start + needle.length).forEach(item => {
      if (item.itemIndex == null) return;
      const range = ranges.get(item.itemIndex) || { start: item.charIndex, end: item.charIndex + 1 };
      range.start = Math.min(range.start, item.charIndex);
      range.end = Math.max(range.end, item.charIndex + 1);
      ranges.set(item.itemIndex, range);
    });

    const viewport = page.getViewport({ scale: App.scale });
    return [...ranges].flatMap(([itemIndex, range]) => {
      const item = items[itemIndex], transform = item.transform;
      if (!transform || !item.str.length || !Number.isFinite(item.width)) return [];
      const height = Math.hypot(transform[2], transform[3]);
      const left = transform[4] + item.width * range.start / item.str.length;
      const right = transform[4] + item.width * range.end / item.str.length;
      const rect = viewport.convertToViewportRectangle([left, transform[5], right, transform[5] + height]);
      const x = Math.min(rect[0], rect[2]), y = Math.min(rect[1], rect[3]);
      return [{ x, y, width: Math.max(2, Math.abs(rect[2] - rect[0])), height: Math.max(3, Math.abs(rect[3] - rect[1])) }];
    });
  },

  ocrHitRects(n, query, page) {
    const words = this.ocrWords.get(n) || [];
    const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean).map(term => term.replace(/[^a-z0-9]/g, ''));
    if (!terms.length) return [];
    const text = words.map(word => String(word.text || '').toLocaleLowerCase().replace(/[^a-z0-9]/g, ''));
    let first = -1;
    for (let i = 0; i <= text.length - terms.length; i++) {
      if (text.slice(i, i + terms.length).join(' ') === terms.join(' ')) { first = i; break; }
    }
    if (first < 0 && terms.length === 1) first = text.findIndex(word => word.includes(terms[0]));
    if (first < 0) return [];
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2, 1800 / Math.max(base.width, base.height));
    const factor = App.scale / scale;
    return words.slice(first, first + terms.length).flatMap(word => {
      const box = word.bbox;
      if (!box || !Number.isFinite(box.x0) || !Number.isFinite(box.y0)) return [];
      return [{ x: box.x0 * factor, y: box.y0 * factor, width: (box.x1 - box.x0) * factor, height: (box.y1 - box.y0) * factor }];
    });
  },

  clearHighlights() {
    clearTimeout(this.highlightTimer);
    document.querySelectorAll('.search-marks').forEach(element => element.remove());
    this.highlightTimer = null;
  },

  showHighlights(pageNo, rects) {
    this.clearHighlights();
    const page = document.querySelectorAll('.page')[pageNo - 1];
    if (!page || !rects.length) return;
    const marks = document.createElement('div');
    marks.className = 'search-marks';
    rects.forEach(rect => {
      const hit = document.createElement('span');
      hit.className = 'search-hit';
      Object.assign(hit.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
      marks.appendChild(hit);
    });
    page.appendChild(marks);
    this.highlightTimer = setTimeout(() => {
      marks.classList.add('fade');
      setTimeout(() => marks.remove(), 500);
    }, 3500);
  },

  async getWorker() {
    if (this.worker) return this.worker;
    if (!this.workerPromise) {
      if (!window.Tesseract) throw new Error('The OCR engine could not load. Connect to the internet and reload to try again.');
      this.workerPromise = window.Tesseract.createWorker('eng', 1, {
        workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
        corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1',
        langPath: 'https://tessdata.projectnaptha.com/4.0.0',
        logger: message => {
          if (message.status === 'recognizing text' && this.activeGeneration === this.generation) {
            const percent = Math.round((message.progress || 0) * 100);
            $('searchStatus').textContent = `Reading scanned pages… ${percent}%`;
          }
        }
      });
    }
    try {
      this.worker = await this.workerPromise;
      return this.worker;
    } catch (error) {
      this.workerPromise = null;
      throw error;
    }
  },

  async getOcrText(n, page) {
    if (this.ocrText.has(n)) return this.ocrText.get(n);
    const viewport = page.getViewport({ scale: 1 });
    const scale = Math.min(2, 1800 / Math.max(viewport.width, viewport.height));
    const view = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(view.width);
    canvas.height = Math.ceil(view.height);
    try {
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: view }).promise;
      const worker = await this.getWorker();
      const { data } = await worker.recognize(canvas);
      this.ocrText.set(n, data.text || '');
      this.ocrWords.set(n, data.words || []);
      return data.text || '';
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  },

  matches(text, query, page) {
    const normalized = text.replace(/\s+/g, ' ').trim();
    const lower = normalized.toLocaleLowerCase();
    const needle = query.replace(/\s+/g, ' ').trim().toLocaleLowerCase();
    const index = lower.indexOf(needle);
    if (index < 0) return null;
    let count = 0, at = 0;
    while ((at = lower.indexOf(needle, at)) !== -1) { count++; at += needle.length; }
    const start = Math.max(0, index - 48), end = Math.min(normalized.length, index + needle.length + 72);
    return { page, count, index, snippet: (start ? '…' : '') + normalized.slice(start, end) + (end < normalized.length ? '…' : '') };
  },

  renderResults(results) {
    const list = $('searchResults');
    list.replaceChildren();
    if (!results.length) {
      const empty = document.createElement('p');
      empty.className = 'note';
      empty.textContent = 'No matches found.';
      list.appendChild(empty);
      return;
    }
    for (const result of results) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'search-result';
      const heading = document.createElement('b');
      heading.textContent = `Page ${result.page}${result.count > 1 ? ` · ${result.count} matches` : ''}`;
      const snippet = document.createElement('span');
      snippet.textContent = result.snippet;
      button.append(heading, snippet);
      button.onclick = () => {
        this.close();
        App.nav.goPage(result.page);
        this.showHighlights(result.page, result.rects || []);
      };
      list.appendChild(button);
    }
  },

  async search() {
    const query = $('searchInput').value.trim();
    if (!query) { $('searchStatus').textContent = 'Enter a word or phrase to search.'; return; }
    if (!App.pdf) { $('searchStatus').textContent = 'Open a PDF first.'; return; }
    if (this.doc !== App.pdf) {
      this.doc = App.pdf;
      this.pageText.clear();
      this.pageItems.clear();
      this.ocrText.clear();
      this.ocrWords.clear();
    }
    this.clearHighlights();
    const generation = ++this.generation;
    this.activeGeneration = generation;
    const results = [];
    const useOcr = $('searchScans').checked;
    $('searchGo').disabled = true;
    $('searchResults').replaceChildren();
    try {
      for (let n = 1; n <= App.pdf.numPages; n++) {
        if (generation !== this.generation) return;
        $('searchStatus').textContent = `Checking page ${n} of ${App.pdf.numPages}…`;
        const page = await App.pdf.getPage(n);
        let text = await this.getPageText(n, page), scanned = false;
        if (useOcr && !text.trim()) {
          $('searchStatus').textContent = `Scanning page ${n} of ${App.pdf.numPages}…`;
          text = await this.getOcrText(n, page);
          scanned = true;
        }
        const match = this.matches(text, query, n);
        if (match) {
          match.rects = scanned ? this.ocrHitRects(n, query, page) : this.textHitRects(n, query, match.index, page);
          results.push(match);
        }
      }
      if (generation !== this.generation) return;
      this.renderResults(results);
      $('searchStatus').textContent = results.length
        ? `${results.length} ${results.length === 1 ? 'page' : 'pages'} with matches.`
        : 'Search complete.';
    } catch (error) {
      if (generation === this.generation) {
        this.renderResults(results);
        $('searchStatus').textContent = error.message || 'Search could not be completed.';
      }
    } finally {
      if (generation === this.generation) $('searchGo').disabled = false;
    }
  }
};

$('searchBtn').onclick = () => App.finder.open();
$('searchMenu').onclick = () => { $('menu').hidden = true; App.finder.open(); };
$('searchGo').onclick = () => App.finder.search();
$('searchClose').onclick = () => App.finder.close();
$('searchInput').onkeydown = event => {
  if (event.key === 'Enter') { event.preventDefault(); App.finder.search(); }
};
$('searchDlg').oncancel = () => { App.finder.generation++; };
