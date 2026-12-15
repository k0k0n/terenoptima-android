/* ==========================================================================
   TerenOptima v9.6.0 — Moduł PWA (iPhone Safari + Android Chrome/Edge + PC)
   - Rejestruje Service Worker (pełny tryb offline)
   - Obsługuje przycisk instalacji (Android / Windows / macOS) i poradę iOS
   - Wykrywa nowe wersje na GitHub Pages i pokazuje baner iOS 18 z 1-kliknięciem
   ========================================================================== */
(function () {
  'use strict';

  function isNativeCapacitor() {
    try {
      return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
    } catch (e) { return false; }
  }
  if (isNativeCapacitor()) return;

  var isHostedPwa = (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  var swReg = null;
  var deferredInstallPrompt = null;
  var reloadingForUpdate = false;

  function isStandalone() {
    return !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  }

  function isIosBrowser() {
    var ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function cmpVer(a, b) {
    var pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map(function (n) { return parseInt(n, 10) || 0; });
    var pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map(function (n) { return parseInt(n, 10) || 0; });
    for (var i = 0; i < 3; i++) {
      if ((pa[i] || 0) > (pb[i] || 0)) return 1;
      if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    }
    return 0;
  }

  function setStatus(txt) {
    var el = document.getElementById('otaStatusText');
    if (el) el.textContent = txt;
  }

  function toast(msg, type) {
    if (window.TerenOptimaUI && typeof window.TerenOptimaUI.toast === 'function') {
      window.TerenOptimaUI.toast(msg, type || '');
    }
  }

  function updatePwaCardUi() {
    var appVer = window.TERENOPTIMA_APP_VERSION || '9.6.0';
    var natEl = document.getElementById('otaNativeVer');
    var bunEl = document.getElementById('otaBundleVer');
    var secEl = document.getElementById('otaSecurityStatus');
    var iosTip = document.getElementById('pwaIosTip');
    var btnInst = document.getElementById('btnPwaInstallNow');

    if (natEl) natEl.textContent = 'v' + appVer + (isStandalone() ? ' (Aplikacja PWA)' : ' (Przeglądarka)');
    if (bunEl) bunEl.textContent = isHostedPwa ? ('PWA v' + appVer + ' • Offline OK') : ('Plik lokalny v' + appVer);
    if (secEl) secEl.textContent = isHostedPwa ? 'HTTPS + Service Worker' : 'Lokalny HTML';

    if (iosTip) {
      iosTip.classList.toggle('visible', isHostedPwa && isIosBrowser() && !isStandalone());
    }
    if (btnInst) {
      btnInst.style.display = (deferredInstallPrompt && !isStandalone()) ? 'inline-flex' : 'none';
    }
  }

  async function applyWaitingUpdate() {
    if (window.TerenOptimaUI && typeof window.TerenOptimaUI.showProgress === 'function') {
      window.TerenOptimaUI.showProgress('Aktualizowanie TerenOptima', 'Trwa przełączanie na nową wersję PWA (Twoje projekty zostają bezpieczne)...', 'PWA');
    }
    try {
      if (swReg && swReg.waiting) {
        swReg.waiting.postMessage({ type: 'SKIP_WAITING' });
        setTimeout(function () {
          if (!reloadingForUpdate) window.location.reload();
        }, 1200);
        return;
      }
      if ('caches' in window) {
        var keys = await caches.keys();
        await Promise.all(keys.map(function (k) {
          if (k.indexOf('terenoptima-pwa-') === 0) return caches.delete(k);
        }));
      }
      if (swReg) {
        try { await swReg.update(); } catch (e) {}
      }
      window.location.reload();
    } catch (e) {
      window.location.reload();
    }
  }

  function showPwaUpdatePrompt(remoteVer, notes, forceShow) {
    var localVer = window.TERENOPTIMA_APP_VERSION || '9.6.0';
    var verTxt = remoteVer || 'nowa';
    setStatus('Dostępna aktualizacja PWA v' + verTxt + '!');
    if (window.TerenOptimaUpdateBanner && typeof window.TerenOptimaUpdateBanner.show === 'function') {
      window.TerenOptimaUpdateBanner.show({
        version: verTxt,
        localVersion: localVer,
        notes: notes || 'Nowa wersja TerenOptima jest gotowa. Kliknij Aktualizuj, aby przeładować aplikację (dane w pamięci pozostaną bezpieczne).',
        mode: 'ota',
        forceShow: !!forceShow,
        onInstall: applyWaitingUpdate
      });
    }
  }

  async function checkPwaUpdate(interactive) {
    if (!isHostedPwa) {
      setStatus('Uruchomiono z pliku lokalnego (tryb bez PWA).');
      if (interactive) toast('Auto-aktualizacja PWA działa po wrzuceniu plików na GitHub Pages (HTTPS).', 'warn');
      return;
    }
    var localVer = window.TERENOPTIMA_APP_VERSION || '9.6.0';
    setStatus('Sprawdzam aktualizację PWA...');

    try {
      if (swReg) {
        try { await swReg.update(); } catch (e) {}
      }
      if (swReg && swReg.waiting) {
        showPwaUpdatePrompt('nowa', 'Pobrano w tle nowszy pakiet TerenOptima.', !!interactive);
        if (interactive && window.TerenOptimaUI && typeof window.TerenOptimaUI.confirm === 'function') {
          var goSw = await window.TerenOptimaUI.confirm({
            icon: '✨',
            title: 'Aktualizacja gotowa',
            badge: 'PWA Update',
            message: 'Nowsza wersja TerenOptima została już pobrana. Przeładować aplikację teraz? Twoje projekty i cache tras pozostaną bezpieczne.',
            confirmText: 'Aktualizuj teraz',
            cancelText: 'Później'
          });
          if (goSw) await applyWaitingUpdate();
        }
        return;
      }

      var resp = await fetch('./version.json?t=' + Date.now(), { cache: 'no-store' });
      if (resp.ok) {
        var meta = await resp.json();
        if (meta && meta.version && cmpVer(meta.version, localVer) > 0) {
          showPwaUpdatePrompt(String(meta.version), meta.notes || '', !!interactive);
          if (interactive && window.TerenOptimaUI && typeof window.TerenOptimaUI.confirm === 'function') {
            var goVer = await window.TerenOptimaUI.confirm({
              icon: '✨',
              title: 'Dostępna aktualizacja v' + meta.version,
              badge: 'v' + localVer + ' → v' + meta.version,
              message: 'Na serwerze jest nowsza wersja TerenOptima. Zaktualizować aplikację teraz? Twoje projekty pozostaną bezpieczne.',
              notes: meta.notes || '',
              confirmText: 'Aktualizuj teraz',
              cancelText: 'Później'
            });
            if (goVer) await applyWaitingUpdate();
          }
          return;
        }
      }

      setStatus('Masz najnowszą wersję PWA (v' + localVer + ').');
      if (interactive) toast('TerenOptima PWA jest aktualna (v' + localVer + ').', 'success');
    } catch (err) {
      setStatus('Tryb offline — używasz wersji v' + localVer + '.');
      if (interactive) toast('Brak połączenia — pracujesz w trybie offline (v' + localVer + ').', 'warn');
    }
  }

  function registerServiceWorker() {
    if (!isHostedPwa || !('serviceWorker' in navigator)) return;

    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (reloadingForUpdate) return;
      reloadingForUpdate = true;
      window.location.reload();
    });

    navigator.serviceWorker.register('./sw.js', { scope: './' }).then(function (reg) {
      swReg = reg;
      if (reg.waiting) {
        showPwaUpdatePrompt('nowa', 'Nowa wersja TerenOptima czeka na uruchomienie.', false);
      }
      reg.addEventListener('updatefound', function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', function () {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            fetch('./version.json?t=' + Date.now(), { cache: 'no-store' })
              .then(function (r) { return r.ok ? r.json() : null; })
              .catch(function () { return null; })
              .then(function (meta) {
                var v = (meta && meta.version) ? String(meta.version) : 'nowa';
                var n = (meta && meta.notes) ? meta.notes : 'Nowa wersja TerenOptima została pobrana w tle.';
                showPwaUpdatePrompt(v, n, false);
              });
          }
        });
      });
      setStatus('Offline aktywny (PWA v' + (window.TERENOPTIMA_APP_VERSION || '9.6.0') + ')');
    }).catch(function () {
      setStatus('Tryb web (bez Service Workera)');
    });
  }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredInstallPrompt = e;
    updatePwaCardUi();
  });

  window.addEventListener('appinstalled', function () {
    deferredInstallPrompt = null;
    updatePwaCardUi();
    toast('TerenOptima została zainstalowana jako aplikacja!', 'success');
  });

  window.addEventListener('DOMContentLoaded', function () {
    updatePwaCardUi();
    registerServiceWorker();

    var btnInst = document.getElementById('btnPwaInstallNow');
    if (btnInst) {
      btnInst.addEventListener('click', async function () {
        if (!deferredInstallPrompt) return;
        try {
          deferredInstallPrompt.prompt();
          await deferredInstallPrompt.userChoice;
        } catch (e) {}
        deferredInstallPrompt = null;
        updatePwaCardUi();
      });
    }
  });

  window.TerenOptimaPWA = {
    isHostedPwa: isHostedPwa,
    isStandalone: isStandalone,
    checkUpdate: checkPwaUpdate,
    applyUpdate: applyWaitingUpdate
  };
})();
