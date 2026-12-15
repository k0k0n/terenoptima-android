/* ==========================================================================
   TerenOptima v9.6.0 — Service Worker (PWA Offline + Bezpieczne Auto-Update)
   ========================================================================== */
'use strict';

var CACHE_NAME = 'terenoptima-pwa-v9.6.0';
var CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './pwa-runtime.js',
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

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(CORE_ASSETS).then(function () {
        // Zewnętrzne biblioteki (Leaflet / SheetJS) keszujemy miękko — blokada CDN nie przerywa instalacji PWA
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
  if (event && event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function shouldBypass(urlObj) {
  var h = urlObj.hostname.toLowerCase();
  for (var i = 0; i < BYPASS_HOSTS.length; i++) {
    if (h === BYPASS_HOSTS[i] || h.endsWith('.' + BYPASS_HOSTS[i])) return true;
  }
  return false;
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
      fetch(req, { cache: 'no-store' }).catch(function () {
        return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
      })
    );
    return;
  }

  // Kafelki map i API (OSRM / OSM) idą prosto do sieci (chronimy limit pamięci iOS)
  if (shouldBypass(urlObj)) return;

  // Nawigacja (index.html): Network-first z fallbackiem do cache offline
  if (req.mode === 'navigate' || urlObj.pathname.endsWith('/index.html') || urlObj.pathname.endsWith('/')) {
    event.respondWith(
      fetch(req).then(function (netRes) {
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

  // Pozostałe pliki statyczne i biblioteki: Cache-first z dogrywaniem z sieci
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
