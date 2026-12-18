// Coordinates the manual release version with the service worker's user-approved update flow.
(() => {
  const banner = document.getElementById('update-banner');
  const updateButton = document.getElementById('update-now');
  const storedVersion = (() => {
    try {
      return localStorage.getItem('appVersion') || '1';
    } catch (error) {
      console.warn('Could not read the accepted app version:', error);
      return '1';
    }
  })();
  const storedVersionNumber = Number(storedVersion);
  const acceptedVersion = Number.isSafeInteger(storedVersionNumber) && storedVersionNumber >= 1
    ? storedVersionNumber
    : 1;
  if (acceptedVersion !== storedVersionNumber) {
    console.warn('Stored appVersion is invalid; treating the accepted version as 1.');
  }
  let availableVersion = null;
  let registration = null;
  let waitingWorker = null;
  let updateAccepted = false;
  let refreshing = false;
  let checkingVersion = false;

  function showUpdate() {
    banner.hidden = false;
    document.body.classList.add('update-available');
  }

  function syncBanner() {
    const hasVersionUpdate = availableVersion !== null &&
      Number(availableVersion) > acceptedVersion;
    if (hasVersionUpdate || waitingWorker || (registration && registration.waiting)) {
      showUpdate();
    } else {
      banner.hidden = true;
      document.body.classList.remove('update-available');
    }
  }

  async function checkAppVersion() {
    if (checkingVersion || location.protocol === 'file:') return;
    checkingVersion = true;
    try {
      const response = await fetch('./version.json?t=' + Date.now(), { cache: 'no-store' });
      if (!response.ok) throw new Error('Version check returned HTTP ' + response.status);

      const data = await response.json();
      const publishedVersion = String(data.version || '');
      const publishedNumber = Number(publishedVersion);
      if (!Number.isSafeInteger(publishedNumber) || publishedNumber < 1) {
        throw new Error('version.json must contain a positive integer version');
      }

      if (publishedNumber > acceptedVersion) {
        availableVersion = publishedVersion;
      }
      syncBanner();
    } catch (error) {
      console.warn('Version check failed:', error);
    } finally {
      checkingVersion = false;
    }
  }

  async function requestServiceWorkerUpdate() {
    if (!registration) return;
    try {
      await registration.update();
    } catch (error) {
      console.warn('Service worker update check failed:', error);
    }
  }

  async function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    try {
      registration = await navigator.serviceWorker.register('./sw.js');
      if (registration.waiting) {
        waitingWorker = registration.waiting;
        showUpdate();
      }

      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            waitingWorker = worker;
            showUpdate();
          }
        });
      });

      await requestServiceWorkerUpdate();
      syncBanner();
    } catch (error) {
      console.warn('Service worker registration failed:', error);
    }
  }

  updateButton.addEventListener('click', () => {
    if (availableVersion !== null) {
      try {
        localStorage.setItem('appVersion', String(availableVersion));
      } catch (error) {
        console.warn('Could not save the accepted app version:', error);
      }
    }

    const waiting = (registration && registration.waiting) || waitingWorker;
    if (waiting && waiting.state === 'installed') {
      updateAccepted = true;
      try {
        waiting.postMessage({ type: 'SKIP_WAITING' });
      } catch (error) {
        updateAccepted = false;
        console.warn('Could not activate the waiting service worker:', error);
      }
      return;
    }

    window.location.reload();
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!updateAccepted || refreshing) return;
      refreshing = true;
      window.location.reload();
    });
  }

  checkAppVersion();
  setInterval(() => {
    checkAppVersion();
    requestServiceWorkerUpdate();
  }, 60000);

  if (document.readyState === 'complete') {
    registerServiceWorker();
  } else {
    window.addEventListener('load', registerServiceWorker, { once: true });
  }
})();
