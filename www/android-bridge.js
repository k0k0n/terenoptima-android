/* ==========================================================================
   TerenOptima — Mostek Android Capacitor (v9.3.5)
   - Trwały autozapis w prywatnej pamięci aplikacji (Directory.DATA)
   - Eksport plików z wyborem: Zapisz lokalnie (Dokumenty/TerenOptima/) vs Udostępnij
   - Otwieranie raportów HTML / PDF (CACHE + Share)
   ========================================================================== */
(function () {
  'use strict';

  function isNative() {
    try {
      return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
    } catch (e) {
      return false;
    }
  }
  if (!isNative()) return;

  var Plugins = (window.Capacitor && window.Capacitor.Plugins) || {};
  var Filesystem = Plugins.Filesystem;
  var Share = Plugins.Share;
  var AUTOSAVE_PATH = 'TerenOptima_autosave.json';

  function sanitizeName(name) {
    var base = String(name || 'TerenOptima_plik').replace(/^.*[\\/]/, '').trim();
    base = base.replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_');
    return base || 'TerenOptima_plik';
  }

  function addTimeSuffix(fileName) {
    var d = new Date();
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var ts = pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
    var dot = fileName.lastIndexOf('.');
    if (dot > 0) return fileName.slice(0, dot) + '_' + ts + fileName.slice(dot);
    return fileName + '_' + ts;
  }

  function utf8ToBase64(str) {
    var bytes = new TextEncoder().encode(String(str || ''));
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  async function saveFileB64(filename, b64Data, ext, modeOpt) {
    var safeFile = sanitizeName(filename);
    var cleanB64 = String(b64Data || '');
    var comma = cleanB64.indexOf(',');
    if (comma >= 0 && cleanB64.slice(0, comma).indexOf('base64') >= 0) {
      cleanB64 = cleanB64.slice(comma + 1);
    }

    var action = modeOpt || 'ask';
    if (action === 'ask' && window.TerenOptimaUI && typeof window.TerenOptimaUI.choose === 'function') {
      action = await window.TerenOptimaUI.choose({
        icon: '💾',
        title: 'Zapis pliku',
        badge: safeFile,
        message: 'Wybierz, czy chcesz zapisać plik lokalnie w pamięci telefonu, czy od razu go udostępnić.',
        options: [
          { label: '📥 Zapisz w telefonie (Dokumenty)', value: 'local', primary: true },
          { label: '📤 Udostępnij (WhatsApp / Mail / Dysk)', value: 'share' }
        ],
        cancelText: 'Anuluj'
      });
    } else if (action === 'ask') {
      action = 'local';
    }
    if (!action) return { ok: false, cancelled: true };

    if (!Filesystem || typeof Filesystem.writeFile !== 'function') {
      return { ok: false, error: 'Brak wtyczki Capacitor Filesystem.' };
    }

    if (action === 'local') {
      var subPath = 'TerenOptima/' + safeFile;
      try {
        await Filesystem.writeFile({ path: subPath, data: cleanB64, directory: 'DOCUMENTS', recursive: true });
        return { ok: true, mode: 'local', path: 'Dokumenty/' + subPath };
      } catch (e1) {
        try {
          var uniquePath = 'TerenOptima/' + addTimeSuffix(safeFile);
          await Filesystem.writeFile({ path: uniquePath, data: cleanB64, directory: 'DOCUMENTS', recursive: true });
          return { ok: true, mode: 'local', path: 'Dokumenty/' + uniquePath };
        } catch (e2) {
          try {
            if (typeof Filesystem.requestPermissions === 'function') {
              await Filesystem.requestPermissions();
              await Filesystem.writeFile({ path: subPath, data: cleanB64, directory: 'DOCUMENTS', recursive: true });
              return { ok: true, mode: 'local', path: 'Dokumenty/' + subPath };
            }
          } catch (e3) {}
        }
      }
      try {
        await Filesystem.writeFile({ path: subPath, data: cleanB64, directory: 'EXTERNAL', recursive: true });
        return { ok: true, mode: 'local', path: 'Android/data/TerenOptima/files/' + subPath };
      } catch (e4) {}
      try {
        await Filesystem.writeFile({ path: subPath, data: cleanB64, directory: 'DATA', recursive: true });
        return { ok: true, mode: 'local', path: 'Pamięć aplikacji/' + subPath };
      } catch (e5) {
        return { ok: false, error: (e5 && e5.message) || 'Błąd zapisu lokalnego.' };
      }
    }

    try {
      var cachePath = 'TerenOptima/' + safeFile;
      var wr = await Filesystem.writeFile({ path: cachePath, data: cleanB64, directory: 'CACHE', recursive: true });
      var uri = wr && wr.uri ? wr.uri : '';
      if (!uri && typeof Filesystem.getUri === 'function') {
        var uRes = await Filesystem.getUri({ path: cachePath, directory: 'CACHE' });
        uri = uRes && uRes.uri ? uRes.uri : '';
      }
      if (Share && typeof Share.share === 'function' && uri) {
        await Share.share({
          title: safeFile,
          url: uri,
          dialogTitle: 'Udostępnij ' + safeFile
        });
        return { ok: true, mode: 'share', path: safeFile };
      }
      return { ok: false, error: 'Brak wtyczki Share lub URI pliku.' };
    } catch (eSh) {
      var msg = String((eSh && eSh.message) || eSh || '');
      if (/cancel|dismiss|abort/i.test(msg)) return { ok: false, cancelled: true };
      return { ok: false, error: msg || 'Błąd udostępniania pliku.' };
    }
  }

  window.pywebview = {
    api: {
      save_autosave: async function (jsonStr) {
        try {
          if (!Filesystem) return { ok: false };
          await Filesystem.writeFile({
            path: AUTOSAVE_PATH,
            data: String(jsonStr || ''),
            directory: 'DATA',
            encoding: 'utf8'
          });
          return { ok: true, path: 'DATA/' + AUTOSAVE_PATH };
        } catch (e) {
          return { ok: false, error: String((e && e.message) || e) };
        }
      },
      load_autosave: async function () {
        try {
          if (!Filesystem) return '';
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
        try {
          if (Filesystem) {
            await Filesystem.deleteFile({ path: AUTOSAVE_PATH, directory: 'DATA' });
          }
          return { ok: true };
        } catch (e) {
          return { ok: true };
        }
      },
      save_file_b64: saveFileB64,
      open_html_report: async function (filename, htmlContent) {
        return await saveFileB64(filename || 'Raport_TerenOptima.html', utf8ToBase64(htmlContent || ''), 'html', 'ask');
      }
    }
  };
})();
