#!/usr/bin/env node
/**
 * scripts/build-ota.mjs
 * Buduje paczkę OTA z katalogu www/ oraz plik ota-manifest.json z SHA-256 i opcjonalnym podpisem ECDSA P-256.
 * Zmienne środowiskowe:
 *   OTA_VERSION            - np. 8.3.1 (domyślnie z package.json)
 *   OTA_MIN_NATIVE         - minimalna wersja APK, np. 8.3.0
 *   OTA_NOTES              - krótki opis zmian
 *   OTA_BUNDLE_BASE_URL    - np. https://github.com/OWNER/REPO/releases/download/ota-latest
 *   OTA_PRIVATE_KEY_PEM    - klucz prywatny ECDSA P-256 (opcjonalny, zalecany w produkcji)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';

const root = process.cwd();
const wwwDir = path.join(root, 'www');
const distDir = path.join(root, 'dist-ota');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const version = (process.env.OTA_VERSION || pkg.version || '8.3.0').replace(/^v/i, '');
const minNativeVersion = (process.env.OTA_MIN_NATIVE || '8.3.0').replace(/^v/i, '');
const notes = process.env.OTA_NOTES || 'Aktualizacja interfejsu i algorytmów TerenOptima';
const baseUrl = (process.env.OTA_BUNDLE_BASE_URL || '').replace(/\/+$/, '');
const bundleFile = `terenoptima-ota-v${version}.zip`;

fs.mkdirSync(distDir, { recursive: true });

// Zaktualizuj appVersion w www/ota-config.json przed spakowaniem
const cfgPath = path.join(wwwDir, 'ota-config.json');
if (fs.existsSync(cfgPath)) {
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.appVersion = version;
  if (process.env.OTA_MANIFEST_URL) cfg.manifestUrl = process.env.OTA_MANIFEST_URL;
  if (process.env.OTA_PUBLIC_KEY_SPKI_B64) {
    cfg.publicKeySpkiBase64 = process.env.OTA_PUBLIC_KEY_SPKI_B64.trim();
    cfg.requireSignature = true;
  }
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

const zip = new AdmZip();
zip.addLocalFolder(wwwDir, '');
const bundlePath = path.join(distDir, bundleFile);
zip.writeZip(bundlePath);

const bundleBytes = fs.readFileSync(bundlePath);
const sha256 = crypto.createHash('sha256').update(bundleBytes).digest('hex');
const bundleUrl = baseUrl ? `${baseUrl}/${bundleFile}` : `https://REPLACE_WITH_HTTPS_URL/${bundleFile}`;

const manifest = {
  app: 'TerenOptima',
  version,
  minNativeVersion,
  publishedAt: new Date().toISOString(),
  url: bundleUrl,
  sha256,
  sizeBytes: bundleBytes.length,
  notes
};

// Opcjonalny podpis kryptograficzny ECDSA P-256 (IEEE P1363 format zgodny z Web Crypto API!)
const privPem = process.env.OTA_PRIVATE_KEY_PEM;
if (privPem && privPem.includes('BEGIN')) {
  const canonical = [manifest.version, manifest.minNativeVersion, manifest.url, manifest.sha256.toLowerCase()].join('|');
  const sig = crypto.sign('sha256', Buffer.from(canonical, 'utf8'), {
    key: privPem,
    dsaEncoding: 'ieee-p1363'
  });
  manifest.signature = sig.toString('base64');
  manifest.signatureAlg = 'ECDSA-P256-SHA256';
  console.log('[OK] Podpisano ota-manifest.json kluczem ECDSA P-256');
} else {
  console.log('[INFO] Brak OTA_PRIVATE_KEY_PEM — wygenerowano manifest z SHA-256 (bez podpisu ECDSA).');
}

const manifestPath = path.join(distDir, 'ota-manifest.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

console.log(`[OK] Zbudowano paczkę OTA: dist-ota/${bundleFile} (${bundleBytes.length} B)`);
console.log(`[OK] SHA-256: ${sha256}`);
console.log(`[OK] Manifest: dist-ota/ota-manifest.json`);
