#!/usr/bin/env node
/**
 * scripts/security-check.mjs
 * Automatyczna bramka bezpieczeństwa uruchamiana przez GitHub Actions przed każdym buildem APK i OTA.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
let failures = 0;

function check(cond, okMsg, failMsg) {
  if (cond) {
    console.log('[PASS]', okMsg);
  } else {
    console.error('[FAIL]', failMsg);
    failures++;
  }
}

// 1. capacitor.config.json
const cap = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'));
check(cap.server && cap.server.androidScheme === 'https', 'androidScheme = https', 'androidScheme musi być ustawiony na https');
check(cap.server && cap.server.cleartext === false, 'cleartext = false', 'cleartext musi być false');
check(cap.android && cap.android.allowMixedContent === false, 'allowMixedContent = false', 'allowMixedContent musi być false');
check(cap.android && cap.android.webContentsDebuggingEnabled === false, 'webContentsDebuggingEnabled = false', 'webContentsDebuggingEnabled musi być false w konfiguracji produkcyjnej');
check(cap.plugins && cap.plugins.CapacitorUpdater && cap.plugins.CapacitorUpdater.autoUpdate === false, 'CapacitorUpdater autoUpdate = false (zero telemetrii chmurowej)', 'autoUpdate powinno być false w trybie self-hosted');

// 2. www/index.html CSP & brak niebezpiecznych wzorców
const html = fs.readFileSync(path.join(root, 'www', 'index.html'), 'utf8');
check(html.includes('http-equiv="Content-Security-Policy"'), 'Nagłówek CSP obecny w www/index.html', 'Brak Content-Security-Policy w www/index.html');
check(!/\beval\s*\(/.test(html), 'Brak wywołań eval() w www/index.html', 'Wykryto eval() w www/index.html');
const httpLinks = (html.match(/http:\/\/[^\s"'<>]+/g) || []).filter(u => !u.startsWith('http://www.w3.org/2000/svg') && !u.startsWith('http://127.0.0.1'));
check(httpLinks.length === 0, 'Brak nieszyfrowanych zewnętrznych zasobów http://', 'Wykryto nieszyfrowane linki http://: ' + httpLinks.join(', '));

// 3. Brak wycieku danych firmowych / kluczy prywatnych w www/ lub katalogu głównym
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'android', 'dist-ota', '.ota-keys-LOCAL-DO-NOT-COMMIT'].includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(path.relative(root, full));
  }
  return out;
}
const repoFiles = walk(root);
const forbidden = repoFiles.filter(f => /\.(xlsx|xls|csv|jks|keystore|pem|p12)$/i.test(f));
check(forbidden.length === 0, 'Brak plików danych Excel lub kluczy prywatnych w repozytorium', 'UWAGA! Wykryto wrażliwe pliki w repozytorium: ' + forbidden.join(', '));

// 4. Jeśli istnieje wygenerowany android/, zweryfikuj AndroidManifest.xml i MainActivity.java
const manifestPath = path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  const man = fs.readFileSync(manifestPath, 'utf8');
  check(man.includes('android:usesCleartextTraffic="false"'), 'AndroidManifest: usesCleartextTraffic="false"', 'Brak usesCleartextTraffic="false"');
  check(man.includes('android:allowBackup="false"'), 'AndroidManifest: allowBackup="false"', 'Brak allowBackup="false"');
  check(man.includes('android:networkSecurityConfig="@xml/network_security_config"'), 'AndroidManifest: networkSecurityConfig podpięty', 'Brak networkSecurityConfig');
}

if (failures > 0) {
  console.error(`\nAudyt bezpieczeństwa zakończony niepowodzeniem (${failures} błędów).`);
  process.exit(1);
}
console.log('\n[OK] Wszystkie testy bezpieczeństwa przeszły pomyślnie.');
