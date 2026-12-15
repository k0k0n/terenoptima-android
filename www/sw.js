/* ==========================================================================
   TerenOptima v9.6.0 — Service Worker (PWA Offline + Omijanie Cache HTTP)
   ========================================================================== */
'use strict';

var CACHE_NAME = 'terenoptima-pwa-v9.6.0-r2';
var REQUIRED_CORE = [
  './index.html',
  './pwa-runtime.js',
  './manifest.json'
];
var OPTIONAL_CORE = [
  './',
  './android-bridge.js',
  './ota-updater.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png',
  './icons/apple-touch-icon.png'
];
var EXTERNAL_LIBS = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://cdn.sheetjs.com/xlsx-0.20.2/package/dist/xlsx.full.min.js'
];
var BYPASS_HOSTS = [
  'router.project-osrm.org',
  'api.open-meteo.com',
  'api.tomtom.com',
  'photon.komoot.io',
  'nominatim.openstreetmap.org',
  'server.arcgisonline.com',
  'basemaps.cartocdn.com',
  'tile.openstreetmap.org'
];

function fetchReloadAndPut(cache, url) {
  return fetch(new Request(url, { cache: 'reload' })).then(function (res) {
    if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 'ERR') + ' for ' + url);
    return cache.put(url, res);
  });
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      // Pliki rdzenia zawsze pobieramy z sieci z ominięciem 10-min cache HTTP GitHub Pages
      return Promise.all(REQUIRED_CORE.map(function (url) {
        return fetchReloadAndPut(cache, url);
      })).then(function () {
        // Pliki opcjonalne (mostki Androida, ikony) keszujemy miękko — brak pliku nie przerywa instalacji PWA
        return Promise.all(OPTIONAL_CORE.map(function (url) {
          return fetchReloadAndPut(cache, url).catch(function () {});
        }));
      }).then(function () {
        // Zewnętrzne biblioteki (Leaflet / SheetJS) keszujemy miękko
        return Promise.all(EXTERNAL_LIBS.map(function (url) {
          return fetch(url, { mode: 'cors' }).then(function (res) {
            if (res && res.ok) return cache.put(url, res);
          }).catch(function () {});
        }));
      });
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k.indexOf('terenoptima-pwa-') === 0 && k !== CACHE_NAME) {
          return caches.delete(k);
        }
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('message', function (event) {
  var data = event && event.data;
  if (!data) return;
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'PURGE_ALL_CACHES') {
    event.waitUntil(
      caches.keys().then(function (keys) {
        return Promise.all(keys.map(function (k) {
          if (k.indexOf('terenoptima-pwa-') === 0) return caches.delete(k);
        }));
      })
    );
  }
});

function shouldBypass(urlObj) {
  var h = urlObj.hostname.toLowerCase();
  for (var i = 0; i < BYPASS_HOSTS.length; i++) {
    if (h === BYPASS_HOSTS[i] || h.endsWith('.' + BYPASS_HOSTS[i])) return true;
  }
  return false;
}

function isNetworkFirstAppFile(pathname) {
  return (
    pathname.endsWith('/pwa-runtime.js') ||
    pathname.endsWith('/manifest.json') ||
    pathname.endsWith('/android-bridge.js') ||
    pathname.endsWith('/ota-updater.js')
  );
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (!req || req.method !== 'GET') return;

  var urlObj;
  try { urlObj = new URL(req.url); } catch (e) { return; }
  if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') return;

  // Zawsze świeży odczyt version.json (wykrywanie nowej wersji na GitHub Pages)
  if (urlObj.pathname.endsWith('/version.json') || urlObj.pathname === '/version.json') {
    event.respondWith(
      fetch(new Request(req.url, { cache: 'no-store' })).catch(function () {
        return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
      })
    );
    return;
  }

  // Kafelki map i API (OSRM / OSM / Pogoda / TomTom) idą prosto do sieci
  if (shouldBypass(urlObj)) return;

  // Nawigacja (index.html): Network-first z ominięciem cache HTTP przeglądarki
  if (req.mode === 'navigate' || urlObj.pathname.endsWith('/index.html') || urlObj.pathname.endsWith('/')) {
    var cacheMode = urlObj.searchParams.has('_upd') ? 'reload' : 'no-cache';
    event.respondWith(
      fetch(new Request(req.url, { cache: cacheMode })).then(function (netRes) {
        if (netRes && netRes.ok) {
          var copy = netRes.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put('./index.html', copy); });
        }
        return netRes;
      }).catch(function () {
        return caches.match('./index.html').then(function (cached) {
          return cached || caches.match('./');
        });
      })
    );
    return;
  }

  // Pliki uruchomieniowe aplikacji (pwa-runtime.js, manifest.json, mostki): Network-first z fallbackiem offline
  if (urlObj.origin === self.location.origin && isNetworkFirstAppFile(urlObj.pathname)) {
    event.respondWith(
      fetch(new Request(req.url, { cache: 'no-cache' })).then(function (netRes) {
        if (netRes && netRes.ok) {
          var copyApp = netRes.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copyApp); });
        }
        return netRes;
      }).catch(function () {
        return caches.match(req);
      })
    );
    return;
  }

  // Pozostałe pliki statyczne (ikony, Leaflet, SheetJS, fonty): Cache-first z dogrywaniem z sieci
  event.respondWith(
    caches.match(req).then(function (cached) {
      if (cached) return cached;
      return fetch(req).then(function (netRes) {
        if (netRes && netRes.ok && (urlObj.origin === self.location.origin || urlObj.hostname.indexOf('unpkg.com') >= 0 || urlObj.hostname.indexOf('sheetjs.com') >= 0 || urlObj.hostname.indexOf('fonts.g') >= 0)) {
          var copy = netRes.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); });
        }
        return netRes;
      });
    })
  );
});
