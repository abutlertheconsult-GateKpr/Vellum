// Internal offline cache revision; the user-facing release version is controlled in version.json.
const CACHE = 'vellum-v28';
const APP_CACHE_PREFIX = 'vellum-v';
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'css/styles.css', 'js/search.js', 'js/library.js', 'js/popups.js',
  'js/state.js', 'js/storage.js', 'js/viewer.js', 'js/tools.js', 'js/export.js', 'js/forms.js', 'js/fonts.js', 'js/security.js', 'js/designer.js', 'js/nav.js', 'js/copy.js', 'copy.html', 'js/history.js', 'js/templates.js', 'js/backup.js', 'js/sigpad.js', 'js/signprep.js', 'js/cloud.js', 'js/home.js', 'js/firebase-config.js', 'js/signer.js', 'sign.html','js/lock.js', 'css/sigpad.css', 'css/signer.css', 'js/images.js', 'js/pages.js', 'js/textstyle.js', 'js/settings.js', 'js/gestures.js', 'js/app.js', 'js/update.js',
  'icons/icon-192.png', 'icons/logo.png', 'icons/icon-512.png'];
const LIBS = [
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdn.jsdelivr.net/npm/@cantoo/pdf-lib@2.11.1/dist/pdf-lib.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js'];

self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  await c.addAll(CORE);
  await Promise.all(LIBS.map(u => c.add(u).catch(() => {})));
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) {
    if (k.startsWith(APP_CACHE_PREFIX) && k !== CACHE) await caches.delete(k);
  }
  await self.clients.claim();
})()));

self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') e.waitUntil(self.skipWaiting());
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin === self.location.origin && url.pathname.endsWith('/version.json')) {
    e.respondWith(fetch(e.request, { cache: 'no-store' }));
    return;
  }
  if (e.request.method !== 'GET') return;
  const own = url.origin === self.location.origin;
  if (!own && !LIBS.includes(e.request.url)) return; // let Firebase and other outside traffic go straight through
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    if (own) {
      let response;
      try {
        response = await fetch(e.request, { cache: 'no-cache' });
      } catch (error) {
        const cached = await c.match(e.request, { ignoreSearch: true });
        if (cached) return cached;
        if (e.request.mode === 'navigate') {
          const shell = await c.match(new URL('index.html', self.registration.scope).href);
          if (shell) return shell;
        }
        throw error;
      }
      if (response.ok && response.status !== 206) await c.put(e.request, response.clone());
      return response;
    }
    return (await c.match(e.request)) || fetch(e.request); // libraries: saved copy first
  })());
});
