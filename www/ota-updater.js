/* ==========================================================================
   TerenOptima — Bezpieczny Moduł Aktualizacji OTA (Capacitor Updater + iOS 18 UI)
   1. Natychmiast po starcie wywołuje notifyAppReady() — jeśli nowa paczka OTA
      się nie uruchomi w 10 s, natywny kod automatycznie cofa do poprzedniej wersji.
   2. Pobiera ota-manifest.json wyłącznie po HTTPS z dozwolonej listy hostów.
   3. Jeśli w ota-config.json skonfigurowano klucz publiczny ECDSA P-256,
      weryfikuje podpis kryptograficzny manifestu przez Web Crypto API.
   4. Przekazuje SHA-256 checksum do natywnego @capgo/capacitor-updater przed rozpakowaniem.
   5. Wszystkie komunikaty i potwierdzenia używają natywnego modala iOS 18 (zero okien Android).
   ========================================================================== */
(function () {
  'use strict';

  function isNativeAndroid() {
    try {
      return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
    } catch (e) {
      return false;
    }
  }

  var Plugins = (window.Capacitor && window.Capacitor.Plugins) || {};
  var Updater = Plugins.CapacitorUpdater;

  // KRYTYCZNE: potwierdź gotowość dopiero po poprawnym starcie głównego skryptu (chroni przed błędnym OTA przez auto-rollback!)
  var appReadyNotified = false;
  function notifyMainAppReady() {
    if (appReadyNotified) return;
    if (isNativeAndroid() && Updater && typeof Updater.notifyAppReady === 'function') {
      try {
        Updater.notifyAppReady();
        appReadyNotified = true;
      } catch (e) {}
    }
  }

  var otaConfig = null;
  var currentInfo = { native: '8.3.0', bundleVersion: 'builtin', bundleId: 'builtin' };

  function cmpSemver(a, b) {
    var pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map(function (n) { return parseInt(n, 10) || 0; });
    var pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map(function (n) { return parseInt(n, 10) || 0; });
    for (var i = 0; i < 3; i++) {
      if ((pa[i] || 0) > (pb[i] || 0)) return 1;
      if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    }
    return 0;
  }

  function isUrlAllowed(rawUrl, allowlistedHosts) {
    try {
      var u = new URL(rawUrl);
      if (u.protocol !== 'https:') return false;
      if (!Array.isArray(allowlistedHosts) || allowlistedHosts.length === 0) return false;
      var host = u.hostname.toLowerCase();
      return allowlistedHosts.some(function (allowed) {
        var a = String(allowed || '').toLowerCase().trim();
        return a && (host === a || host.endsWith('.' + a));
      });
    } catch (e) {
      return false;
    }
  }

  function b64ToUint8(b64) {
    var clean = String(b64 || '').replace(/\s+/g, '');
    var bin = atob(clean);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // Kanoniczny ciąg podpisu manifestu (chroni wszystkie krytyczne pola przed podmianą)
  function canonicalPayload(m) {
    return [
      String(m.version || ''),
      String(m.minNativeVersion || '1.0.0'),
      String(m.url || ''),
      String(m.sha256 || '').toLowerCase()
    ].join('|');
  }

  async function verifyManifestSignature(manifest, pubKeySpkiB64) {
    if (!manifest || !manifest.signature || !pubKeySpkiB64) return false;
    if (!window.crypto || !window.crypto.subtle) return false;
    try {
      var keyBytes = b64ToUint8(pubKeySpkiB64);
      var key = await window.crypto.subtle.importKey(
        'spki',
        keyBytes.buffer,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      );
      var sigBytes = b64ToUint8(manifest.signature);
      var dataBytes = new TextEncoder().encode(canonicalPayload(manifest));
      return await window.crypto.subtle.verify(
        { name: 'ECDSA', hash: { name: 'SHA-256' } },
        key,
        sigBytes.buffer,
        dataBytes
      );
    } catch (e) {
      return false;
    }
  }

  function setStatus(txt) {
    var el = document.getElementById('otaStatusText');
    if (el) el.textContent = txt;
  }

  function showOtaToast(msg, type) {
    if (window.TerenOptimaUI && typeof window.TerenOptimaUI.toast === 'function') {
      window.TerenOptimaUI.toast(msg, type || '');
      return;
    }
    try {
      var cont = document.getElementById('toastContainer');
      if (!cont) return;
      var el = document.createElement('div');
      el.className = 'toast' + (type ? (' ' + type) : '');
      el.textContent = msg;
      cont.appendChild(el);
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 4200);
    } catch (e) {}
  }

  async function iosConfirm(opts, fallbackText) {
    if (window.TerenOptimaUI && typeof window.TerenOptimaUI.confirm === 'function') {
      return await window.TerenOptimaUI.confirm(opts);
    }
    return window.confirm(fallbackText || (opts && opts.message) || 'Kontynuować?');
  }

  function showOtaProgress(title, message, badge) {
    if (window.TerenOptimaUI && typeof window.TerenOptimaUI.showProgress === 'function') {
      window.TerenOptimaUI.showProgress(title, message, badge);
    }
  }

  function hideOtaProgress() {
    if (window.TerenOptimaUI && typeof window.TerenOptimaUI.hideProgress === 'function') {
      window.TerenOptimaUI.hideProgress();
    }
  }

  async function loadConfigAndInfo() {
    try {
      var r = await fetch('ota-config.json', { cache: 'no-store' });
      if (r.ok) otaConfig = await r.json();
    } catch (e) {}
    if (!otaConfig) {
      otaConfig = { appVersion: '8.3.0', manifestUrl: '', allowlistedHosts: [], requireSignature: false, publicKeySpkiBase64: '', checkOnStartup: false };
    }

    if (Updater && typeof Updater.current === 'function') {
      try {
        var cur = await Updater.current();
        if (cur) {
          currentInfo.native = cur.native || otaConfig.appVersion || '8.3.0';
          if (cur.bundle) {
            currentInfo.bundleId = cur.bundle.id || 'builtin';
            currentInfo.bundleVersion = (cur.bundle.version && cur.bundle.version !== 'builtin')
              ? cur.bundle.version
              : (otaConfig.appVersion || '8.3.0');
          }
        }
      } catch (e) {}
    }

    updateOtaUi();
  }

  function updateOtaUi() {
    var card = document.getElementById('androidOtaCard');
    if (!card) return;
    if (!isNativeAndroid()) {
      card.style.display = 'none';
      return;
    }
    card.style.display = 'block';
    var badge = document.getElementById('otaVersionBadge');
    var natEl = document.getElementById('otaNativeVer');
    var bunEl = document.getElementById('otaBundleVer');
    var secEl = document.getElementById('otaSecurityStatus');
    var rbBtn = document.getElementById('btnOtaRollback');

    var appVer = window.TERENOPTIMA_APP_VERSION || '9.6.1';
    var rawActive = currentInfo.bundleVersion || (otaConfig && otaConfig.appVersion) || appVer;
    var verMismatch = (currentInfo.bundleId !== 'builtin' && currentInfo.bundleVersion && cmpSemver(appVer, currentInfo.bundleVersion) !== 0);
    var activeVer = appVer;
    if (badge) badge.textContent = verMismatch ? ('v' + appVer + ' (OTA ' + rawActive + ')') : ('v' + activeVer);
    if (natEl) natEl.textContent = 'v' + currentInfo.native;
    if (bunEl) {
      if (currentInfo.bundleId === 'builtin') bunEl.textContent = 'wbudowany (v' + appVer + ')';
      else if (verMismatch) bunEl.textContent = 'OTA v' + rawActive + ' (kod v' + appVer + '!)';
      else bunEl.textContent = 'OTA v' + activeVer;
    }
    if (secEl) {
      var hasSig = !!(otaConfig && otaConfig.publicKeySpkiBase64);
      secEl.textContent = hasSig ? 'HTTPS + ECDSA P-256 + SHA-256' : 'HTTPS (pinned host) + SHA-256';
    }
    if (rbBtn) {
      rbBtn.style.display = currentInfo.bundleId !== 'builtin' ? 'inline-flex' : 'none';
    }
  }

  async function checkForOtaUpdate(interactive) {
    if (!isNativeAndroid() || !Updater) {
      if (interactive) showOtaToast('Aktualizacje OTA działają w natywnej aplikacji Android.', 'warn');
      return;
    }
    if (!otaConfig) await loadConfigAndInfo();

    var url = otaConfig && otaConfig.manifestUrl;
    if (!url) {
      setStatus('Brak skonfigurowanego URL manifestu OTA (ota-config.json).');
      if (interactive) showOtaToast('Skonfiguruj manifestUrl w ota-config.json lub zbuduj APK przez GitHub Actions.', 'warn');
      return;
    }
    if (!isUrlAllowed(url, otaConfig.allowlistedHosts)) {
      setStatus('Zablokowano niedozwolony adres OTA (wymagany HTTPS z białej listy).');
      if (interactive) showOtaToast('Odrzucono adres OTA spoza białej listy HTTPS.', 'error');
      return;
    }

    setStatus('Sprawdzam dostępność nowej wersji...');
    try {
      var resp = await fetch(url + (url.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      var manifest = await resp.json();

      if (!manifest || !manifest.version || !manifest.url || !manifest.sha256) {
        throw new Error('Niekompletny manifest OTA');
      }
      if (!/^[a-fA-F0-9]{64}$/.test(String(manifest.sha256))) {
        throw new Error('Nieprawidłowa suma kontrolna SHA-256');
      }
      if (!isUrlAllowed(manifest.url, otaConfig.allowlistedHosts)) {
        throw new Error('URL paczki OTA spoza dozwolonych hostów HTTPS');
      }

      // Weryfikacja podpisu ECDSA P-256 (jeśli klucz jest skonfigurowany lub wymagany)
      if (otaConfig.requireSignature || otaConfig.publicKeySpkiBase64) {
        var sigOk = await verifyManifestSignature(manifest, otaConfig.publicKeySpkiBase64);
        if (!sigOk) {
          throw new Error('BŁĄD BEZPIECZEŃSTWA: nieprawidłowy podpis kryptograficzny paczki OTA!');
        }
      }

      // Sprawdź minimalną wersję natywnego APK
      if (manifest.minNativeVersion && cmpSemver(currentInfo.native, manifest.minNativeVersion) < 0) {
        setStatus('Wymagana aktualizacja pliku APK do v' + manifest.minNativeVersion);
        if (interactive) {
          if (window.TerenOptimaUI && typeof window.TerenOptimaUI.alert === 'function') {
            await window.TerenOptimaUI.alert({
              icon: '📦',
              title: 'Wymagana nowsza wersja APK',
              badge: 'Min. APK v' + manifest.minNativeVersion,
              message: 'Ta aktualizacja wymaga zainstalowania nowszego pliku APK aplikacji TerenOptima.',
              confirmText: 'OK'
            });
          } else {
            showOtaToast('Ta aktualizacja wymaga nowszego pliku APK (v' + manifest.minNativeVersion + ').', 'warn');
          }
        }
        return;
      }

      var appVer = window.TERENOPTIMA_APP_VERSION || '9.6.1';
      var rawLocal = currentInfo.bundleVersion || otaConfig.appVersion || appVer;
      var localVer = cmpSemver(appVer, rawLocal) > 0 ? appVer : rawLocal;
      if (cmpSemver(manifest.version, localVer) <= 0) {
        setStatus('Masz najnowszą wersję (v' + localVer + ').');
        if (interactive) showOtaToast('TerenOptima jest aktualna (v' + localVer + ').', 'success');
        return;
      }

      if (!interactive && window.TerenOptimaUpdateBanner && typeof window.TerenOptimaUpdateBanner.show === 'function') {
        setStatus('Dostępna aktualizacja v' + manifest.version + '!');
        window.TerenOptimaUpdateBanner.show({
          version: String(manifest.version),
          localVersion: localVer,
          notes: manifest.notes || '',
          url: manifest.url || '',
          mode: 'ota',
          onInstall: function () { return checkForOtaUpdate(true); }
        });
        return;
      }

      var fallbackMsg = 'Dostępna aktualizacja OTA v' + manifest.version + (manifest.notes ? ('\n\nZmiany: ' + manifest.notes) : '') + '\n\nPobrać i zainstalować teraz? (Dane i projekty pozostaną bezpieczne)';
      var proceed = await iosConfirm({
        icon: '✨',
        title: 'Aktualizacja TerenOptima',
        badge: 'v' + localVer + ' → v' + manifest.version,
        message: 'Nowa wersja jest gotowa do instalacji. Twoje projekty, trasy OSRM i ustawienia pozostaną bezpieczne.',
        notes: manifest.notes || '',
        confirmText: 'Zainstaluj teraz',
        cancelText: 'Później'
      }, fallbackMsg);

      if (!proceed) {
        setStatus('Dostępna wersja v' + manifest.version + ' (odłożono).');
        if (window.TerenOptimaUpdateBanner && typeof window.TerenOptimaUpdateBanner.show === 'function') {
          window.TerenOptimaUpdateBanner.show({
            version: String(manifest.version),
            localVersion: localVer,
            notes: manifest.notes || '',
            url: manifest.url || '',
            mode: 'ota',
            onInstall: function () { return checkForOtaUpdate(true); }
          });
        }
        return;
      }

      setStatus('Pobieranie i weryfikacja SHA-256 pakietu v' + manifest.version + '...');
      showOtaProgress(
        'Pobieranie aktualizacji',
        'Pobieranie pakietu i weryfikacja sumy kontrolnej SHA-256...',
        'v' + manifest.version
      );

      var downloaded = await Updater.download({
        url: manifest.url,
        version: String(manifest.version),
        checksum: String(manifest.sha256).toLowerCase()
      });

      if (!downloaded || !downloaded.id) {
        throw new Error('Nie udało się zweryfikować lub rozpakować paczki OTA.');
      }

      setStatus('Instalacja v' + manifest.version + '...');
      showOtaProgress(
        'Instalowanie aktualizacji',
        'Trwa przełączanie pakietu i ponowne uruchamianie aplikacji...',
        'v' + manifest.version
      );
      await Updater.set({ id: downloaded.id });
      if (typeof Updater.reload === 'function') {
        await Updater.reload();
      } else {
        window.location.reload();
      }
    } catch (err) {
      hideOtaProgress();
      var errMsg = String(err && err.message || err);
      setStatus('Błąd OTA: ' + errMsg);
      if (interactive) showOtaToast('OTA: ' + errMsg, 'error');
    }
  }

  async function rollbackToBuiltin() {
    if (!Updater || typeof Updater.reset !== 'function') return;
    var okRb = await iosConfirm({
      icon: '↩️',
      title: 'Cofnąć do wersji APK?',
      badge: 'Wbudowane APK v' + currentInfo.native,
      message: 'Aplikacja wróci do pierwotnej wersji z pliku instalacyjnego APK. Zapisane projekty pozostaną nienaruszone.',
      confirmText: 'Przywróć APK',
      cancelText: 'Anuluj',
      destructive: true
    }, 'Przywrócić wbudowaną wersję aplikacji z pliku APK?');
    if (!okRb) return;
    try {
      showOtaProgress('Przywracanie wersji APK', 'Trwa cofanie pakietu OTA...', 'v' + currentInfo.native);
      await Updater.reset();
    } catch (e) {
      hideOtaProgress();
      showOtaToast('Nie udało się cofnąć wersji: ' + String(e && e.message || e), 'error');
    }
  }

  window.addEventListener('DOMContentLoaded', function () {
    if (!isNativeAndroid()) return;
    loadConfigAndInfo().then(function () {
      var btnCheck = document.getElementById('btnOtaCheckNow');
      if (btnCheck) btnCheck.addEventListener('click', function () { checkForOtaUpdate(true); });
      var btnRb = document.getElementById('btnOtaRollback');
      if (btnRb) btnRb.addEventListener('click', rollbackToBuiltin);

      if (isNativeAndroid() && otaConfig && otaConfig.checkOnStartup && otaConfig.manifestUrl) {
        setTimeout(function () { checkForOtaUpdate(false); }, 3500);
      }
    });
  });

  window.TerenOptimaOTA = {
    check: checkForOtaUpdate,
    rollback: rollbackToBuiltin,
    notifyReady: notifyMainAppReady
  };
  if (window.__TERENOPTIMA_BOOT_OK__) notifyMainAppReady();
})();
