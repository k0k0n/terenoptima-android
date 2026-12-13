/* ==========================================================================
   TerenOptima — Natywny mostek Android (Capacitor 6: Filesystem + Share + StatusBar)
   Uruchamiany wyłącznie wewnątrz natywnej aplikacji Android.
   Podpina się pod istniejące API aplikacji (window.pywebview.api), dzięki czemu
   zapis .json, eksport .xlsx, raport A4 i autosave działają natywnie w sandboxie Androida.
   ========================================================================== */
(function () {
  'use strict';

  function isCapacitorAndroid() {
    try {
      return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
    } catch (e) {
      return false;
    }
  }

  if (!isCapacitorAndroid()) return;

  var Plugins = (window.Capacitor && window.Capacitor.Plugins) || {};
  var Filesystem = Plugins.Filesystem;
  var Share = Plugins.Share;
  var StatusBar = Plugins.StatusBar;

  // Dopasuj pasek statusu Androida do motywu biało-czerwonego
  if (StatusBar) {
    try {
      StatusBar.setBackgroundColor({ color: '#c8002e' });
      StatusBar.setStyle({ style: 'DARK' });
    } catch (e) {}
  }

  function sanitizeFilename(name, fallback) {
    var base = String(name || fallback || 'TerenOptima_plik').split(/[\\/]/).pop();
    base = base.replace(/[^a-zA-Z0-9._\-ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]+/g, '_').replace(/^\.+/, '');
    return base || (fallback || 'TerenOptima_plik');
  }

  function utf8ToBase64(str) {
    var bytes = new TextEncoder().encode(String(str || ''));
    var bin = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  var AUTOSAVE_PATH = 'terenoptima_autosave.json';

  window.pywebview = {
    api: {
      save_autosave: async function (jsonStr) {
        if (!Filesystem) return { ok: false, error: 'Brak wtyczki Filesystem' };
        try {
          await Filesystem.writeFile({
            path: AUTOSAVE_PATH,
            data: String(jsonStr || '{}'),
            directory: 'DATA',
            encoding: 'utf8'
          });
          return { ok: true, path: 'Pamięć prywatna aplikacji (Android Sandbox)' };
        } catch (err) {
          return { ok: false, error: String(err && err.message || err) };
        }
      },

      load_autosave: async function () {
        if (!Filesystem) return '';
        try {
          var res = await Filesystem.readFile({
            path: AUTOSAVE_PATH,
            directory: 'DATA',
            encoding: 'utf8'
          });
          return (res && typeof res.data === 'string') ? res.data : '';
        } catch (e) {
          return '';
        }
      },

      clear_autosave: async function () {
        if (!Filesystem) return { ok: false };
        try {
          await Filesystem.deleteFile({
            path: AUTOSAVE_PATH,
            directory: 'DATA'
          });
          return { ok: true };
        } catch (e) {
          return { ok: true };
        }
      },

      save_file_b64: async function (filename, b64Data, ext) {
        if (!Filesystem) return { ok: false, error: 'Brak wtyczki Filesystem' };
        try {
          var safe = sanitizeFilename(filename, 'TerenOptima.' + (ext || 'bin'));
          var relPath = 'exports/' + safe;
          var writeRes = await Filesystem.writeFile({
            path: relPath,
            data: String(b64Data || ''),
            directory: 'CACHE',
            recursive: true
          });
          if (Share && writeRes && writeRes.uri) {
            await Share.share({
              title: safe,
              dialogTitle: 'Zapisz lub udostępnij plik',
              files: [writeRes.uri]
            });
          }
          return { ok: true, path: safe };
        } catch (err) {
          var msg = String(err && err.message || err);
          if (msg.toLowerCase().indexOf('cancel') >= 0) {
            return { ok: false, cancelled: true };
          }
          return { ok: false, error: msg };
        }
      },

      open_html_report: async function (filename, htmlContent) {
        var safe = sanitizeFilename(filename, 'Raport_A4.html');
        var b64 = utf8ToBase64(htmlContent || '');
        return await window.pywebview.api.save_file_b64(safe, b64, 'html');
      }
    }
  };
})();
