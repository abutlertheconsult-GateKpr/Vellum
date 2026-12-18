// Search embedded PDF text and locally OCR image-only pages.
App.finder = {
  doc: null,
  pageText: new Map(),
  ocrText: new Map(),
  worker: null,
  workerPromise: null,
  generation: 0,

  open() {
    if (!App.pdf) return App.settings.toast('Open a PDF first.');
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
  },

  async getPageText(n, page) {
    if (this.pageText.has(n)) return this.pageText.get(n);
    const content = await page.getTextContent();
    const text = content.items.map(item => typeof item.str === 'string' ? item.str : '').join(' ');
    this.pageText.set(n, text);
    return text;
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
      return data.text || '';
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  },

  matches(text, query, page) {
    const normalized = text.replace(/\s+/g, ' ').trim();
    const lower = normalized.toLocaleLowerCase();
    const needle = query.toLocaleLowerCase();
    const index = lower.indexOf(needle);
    if (index < 0) return null;
    let count = 0, at = 0;
    while ((at = lower.indexOf(needle, at)) !== -1) { count++; at += needle.length; }
    const start = Math.max(0, index - 48), end = Math.min(normalized.length, index + needle.length + 72);
    return { page, count, snippet: (start ? '…' : '') + normalized.slice(start, end) + (end < normalized.length ? '…' : '') };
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
      this.ocrText.clear();
    }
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
        let text = await this.getPageText(n, page);
        if (useOcr && !text.trim()) {
          $('searchStatus').textContent = `Scanning page ${n} of ${App.pdf.numPages}…`;
          text = await this.getOcrText(n, page);
        }
        const match = this.matches(text, query, n);
        if (match) results.push(match);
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
