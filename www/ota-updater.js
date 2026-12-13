/* ==========================================================================
   TerenOptima — Bezpieczny Moduł Aktualizacji OTA (Capacitor Updater + Self-Hosted)
   1. Natychmiast po starcie wywołuje notifyAppReady() — jeśli nowa paczka OTA
      się nie uruchomi w 10 s, natywny kod automatycznie cofa do poprzedniej wersji.
   2. Pobiera ota-manifest.json wyłącznie po HTTPS z dozwolonej listy hostów.
   3. Jeśli w ota-config.json skonfigurowano klucz publiczny ECDSA P-256,
      weryfikuje podpis kryptograficzny manifestu przez Web Crypto API.
   4. Przekazuje SHA-256 checksum do natywnego @capgo/capacitor-updater przed rozpakowaniem.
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

  // KRYTYCZNE: potwierdź gotowość aplikacji dla mechanizmu auto-rollback
  if (isNativeAndroid() && Updater && typeof Updater.notifyAppReady === 'function') {
    try {
      Updater.notifyAppReady();
    } catch (e) {}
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

  function showOtaToast(msg, bg) {
    try {
      var cont = document.getElementById('toastContainer');
      if (!cont) return;
      var el = document.createElement('div');
      el.className = 'toast';
      if (bg) el.style.background = bg;
      el.textContent = msg;
      cont.appendChild(el);
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 4200);
    } catch (e) {}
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

    var activeVer = currentInfo.bundleVersion || (otaConfig && otaConfig.appVersion) || '8.3.0';
    if (badge) badge.textContent = 'v' + activeVer;
    if (natEl) natEl.textContent = 'v' + currentInfo.native;
    if (bunEl) bunEl.textContent = currentInfo.bundleId === 'builtin' ? ('wbudowany (v' + activeVer + ')') : ('OTA v' + activeVer);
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
      if (interactive) showOtaToast('Aktualizacje OTA działają w natywnej aplikacji Android.', '#9c5200');
      return;
    }
    if (!otaConfig) await loadConfigAndInfo();

    var url = otaConfig && otaConfig.manifestUrl;
    if (!url) {
      setStatus('Brak skonfigurowanego URL manifestu OTA (ota-config.json).');
      if (interactive) showOtaToast('Skonfiguruj manifestUrl w ota-config.json lub zbuduj APK przez GitHub Actions.', '#9c5200');
      return;
    }
    if (!isUrlAllowed(url, otaConfig.allowlistedHosts)) {
      setStatus('Zablokowano niedozwolony adres OTA (wymagany HTTPS z białej listy).');
      if (interactive) showOtaToast('Odrzucono adres OTA spoza białej listy HTTPS.', '#b30025');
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
        if (interactive) showOtaToast('Ta aktualizacja wymaga nowszego pliku APK (v' + manifest.minNativeVersion + ').', '#9c5200');
        return;
      }

      var localVer = currentInfo.bundleVersion || otaConfig.appVersion || '8.3.0';
      if (cmpSemver(manifest.version, localVer) <= 0) {
        setStatus('Masz najnowszą wersję (v' + localVer + ').');
        if (interactive) showOtaToast('TerenOptima jest aktualna (v' + localVer + ').', '#137333');
        return;
      }

      var msg = 'Dostępna aktualizacja OTA v' + manifest.version + (manifest.notes ? ('\n\nZmiany: ' + manifest.notes) : '') + '\n\nPobrać i zainstalować teraz? (Dane i projekty pozostaną bezpieczne)';
      var proceed = interactive ? window.confirm(msg) : window.confirm(msg);
      if (!proceed) {
        setStatus('Dostępna wersja v' + manifest.version + ' (odłożono).');
        return;
      }

      setStatus('Pobieranie i weryfikacja SHA-256 pakietu v' + manifest.version + '...');
      showOtaToast('Pobieranie aktualizacji v' + manifest.version + '...', '#2f2526');

      var downloaded = await Updater.download({
        url: manifest.url,
        version: String(manifest.version),
        checksum: String(manifest.sha256).toLowerCase()
      });

      if (!downloaded || !downloaded.id) {
        throw new Error('Nie udało się zweryfikować lub rozpakować paczki OTA.');
      }

      setStatus('Instalacja v' + manifest.version + '...');
      await Updater.set({ id: downloaded.id });
      if (typeof Updater.reload === 'function') {
        await Updater.reload();
      } else {
        window.location.reload();
      }
    } catch (err) {
      var errMsg = String(err && err.message || err);
      setStatus('Błąd OTA: ' + errMsg);
      if (interactive) showOtaToast('OTA: ' + errMsg, '#b30025');
    }
  }

  async function rollbackToBuiltin() {
    if (!Updater || typeof Updater.reset !== 'function') return;
    if (!window.confirm('Przywrócić wbudowaną wersję aplikacji z pliku APK?')) return;
    try {
      await Updater.reset();
    } catch (e) {
      showOtaToast('Nie udało się cofnąć wersji: ' + String(e && e.message || e), '#b30025');
    }
  }

  window.addEventListener('DOMContentLoaded', function () {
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
    rollback: rollbackToBuiltin
  };
})();
