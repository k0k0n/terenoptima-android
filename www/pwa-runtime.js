/* ==========================================================================
   TerenOptima v9.6.0 — Moduł PWA (iPhone Safari + Android Chrome/Edge + PC)
   - Rejestruje Service Worker z updateViaCache: 'none' (zawsze świeży sw.js)
   - Obsługuje przycisk instalacji (Android / Windows / macOS) i poradę iOS
   - Wymusza pełne ominięcie cache HTTP GitHub Pages przy kliknięciu Aktualizuj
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
  var pendingTargetVersion = '';

  // Posprzątaj parametr ?_upd= z paska adresu po udanym przeładowaniu
  try {
    if (window.history && typeof window.history.replaceState === 'function' && location.search && location.search.indexOf('_upd=') >= 0) {
      var cleanUrlObj = new URL(location.href);
      cleanUrlObj.searchParams.delete('_upd');
      window.history.replaceState(null, '', cleanUrlObj.pathname + cleanUrlObj.search + cleanUrlObj.hash);
    }
  } catch (e) {}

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

  function buildCacheBustedUrl(targetVer) {
    try {
      var u = new URL(location.href);
      u.searchParams.set('_upd', String(targetVer || '') + '-' + Date.now());
      return u.toString();
    } catch (e) {
      var base = location.href.split('?')[0].split('#')[0];
      return base + '?_upd=' + Date.now();
    }
  }

  function hardReloadBypassHttpCache(targetVer) {
    if (reloadingForUpdate) return;
    reloadingForUpdate = true;
    window.location.replace(buildCacheBustedUrl(targetVer || pendingTargetVersion || 'upd'));
  }

  async function purgePwaCachesOnly() {
    if (!('caches' in window)) return;
    try {
      var keys = await caches.keys();
      await Promise.all(keys.map(function (k) {
        if (k.indexOf('terenoptima-pwa-') === 0) return caches.delete(k);
      }));
    } catch (e) {}
  }

  async function fetchRemoteVersionMeta() {
    try {
      var resp = await fetch('./version.json?t=' + Date.now(), { cache: 'no-store' });
      if (!resp.ok) return null;
      return await resp.json();
    } catch (e) {
      return null;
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

  async function applyWaitingUpdate(targetVer) {
    if (targetVer) pendingTargetVersion = String(targetVer);
    if (window.TerenOptimaUI && typeof window.TerenOptimaUI.showProgress === 'function') {
      window.TerenOptimaUI.showProgress('Aktualizowanie TerenOptima', 'Czyszczenie starego cache PWA i pobieranie nowej wersji (projekty w IndexedDB zostają bezpieczne)...', 'PWA');
    }
    try {
      // 1. Zawsze usuń stare paczki Cache Storage (IndexedDB pozostaje nietknięte!)
      await purgePwaCachesOnly();

      // 2. Jeśli czeka już nowy Service Worker — aktywuj go i przeładuj z ominięciem cache HTTP
      if (swReg && swReg.waiting) {
        swReg.waiting.postMessage({ type: 'SKIP_WAITING' });
        setTimeout(function () {
          hardReloadBypassHttpCache(pendingTargetVersion);
        }, 900);
        return;
      }

      // 3. Spróbuj wymusić sprawdzenie nowego sw.js
      if (swReg) {
        try { await swReg.update(); } catch (e) {}
        if (swReg.waiting) {
          swReg.waiting.postMessage({ type: 'SKIP_WAITING' });
          setTimeout(function () {
            hardReloadBypassHttpCache(pendingTargetVersion);
          }, 900);
          return;
        }
        // Jeśli przeglądarka nadal trzyma stary worker (np. GitHub Pages jeszcze propaguje albo brak waiting),
        // wyrejestruj stary worker, żeby przeładowanie pobrało świeży index.html prosto z sieci
        try { await swReg.unregister(); } catch (e) {}
      }

      // 4. Przeładuj z unikalnym parametrem ?_upd= omijającym 10-min cache HTTP GitHub Pages
      hardReloadBypassHttpCache(pendingTargetVersion);
    } catch (e) {
      hardReloadBypassHttpCache(pendingTargetVersion);
    }
  }

  function showPwaUpdatePrompt(remoteVer, notes, forceShow) {
    var localVer = window.TERENOPTIMA_APP_VERSION || '9.6.0';
    var verTxt = remoteVer || 'nowa';
    if (remoteVer && remoteVer !== 'nowa') pendingTargetVersion = String(remoteVer);
    setStatus('Dostępna aktualizacja PWA v' + verTxt + '!');
    if (window.TerenOptimaUpdateBanner && typeof window.TerenOptimaUpdateBanner.show === 'function') {
      window.TerenOptimaUpdateBanner.show({
        version: verTxt,
        localVersion: localVer,
        notes: notes || 'Nowa wersja TerenOptima jest gotowa. Kliknij Aktualizuj, aby pobrać najnowsze pliki (dane w pamięci pozostaną bezpieczne).',
        mode: 'ota',
        forceShow: !!forceShow,
        onInstall: function () { return applyWaitingUpdate(remoteVer); }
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
      var swUpdatePromise = (swReg && typeof swReg.update === 'function')
        ? swReg.update().catch(function () {})
        : Promise.resolve();
      var meta = await fetchRemoteVersionMeta();
      await swUpdatePromise;

      var hasNewerVer = !!(meta && meta.version && cmpVer(meta.version, localVer) > 0);
      var hasWaitingSw = !!(swReg && swReg.waiting);

      if (hasNewerVer || hasWaitingSw) {
        var verStr = (meta && meta.version) ? String(meta.version) : 'nowa';
        var notesStr = (meta && meta.notes) ? String(meta.notes) : 'Nowszy pakiet TerenOptima jest gotowy do uruchomienia.';
        showPwaUpdatePrompt(verStr, notesStr, !!interactive);

        if (interactive && window.TerenOptimaUI && typeof window.TerenOptimaUI.confirm === 'function') {
          var goUpd = await window.TerenOptimaUI.confirm({
            icon: '✨',
            title: hasNewerVer ? ('Dostępna aktualizacja v' + verStr) : 'Aktualizacja gotowa',
            badge: hasNewerVer ? ('v' + localVer + ' → v' + verStr) : 'PWA Update',
            message: 'Nowa wersja TerenOptima jest dostępna na serwerze. Zaktualizować aplikację teraz? Twoje projekty i cache tras pozostaną bezpieczne.',
            notes: notesStr,
            confirmText: 'Aktualizuj teraz',
            cancelText: 'Później'
          });
          if (goUpd) await applyWaitingUpdate(verStr);
        }
        return;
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
      hardReloadBypassHttpCache(pendingTargetVersion || 'sw');
    });

    // updateViaCache: 'none' wymusza sprawdzanie sw.js bez 10-min cache HTTP przeglądarki
    navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then(function (reg) {
      swReg = reg;
      if (reg.waiting) {
        fetchRemoteVersionMeta().then(function (meta) {
          var v = (meta && meta.version) ? String(meta.version) : 'nowa';
          var n = (meta && meta.notes) ? meta.notes : 'Nowa wersja TerenOptima czeka na uruchomienie.';
          showPwaUpdatePrompt(v, n, false);
        });
      }
      reg.addEventListener('updatefound', function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', function () {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            fetchRemoteVersionMeta().then(function (meta) {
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
