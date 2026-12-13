#!/usr/bin/env node
/**
 * scripts/generate-ota-keys.mjs
 * Generuje parę kluczy ECDSA P-256 do kryptograficznego podpisywania aktualizacji OTA.
 * - Klucz PUBLICZNY (SPKI Base64) trafia do www/ota-config.json (lub GitHub Variable OTA_PUBLIC_KEY_SPKI_B64).
 * - Klucz PRYWATNY (PEM) trafia WYŁĄCZNIE do GitHub Secrets jako OTA_PRIVATE_KEY_PEM (NIGDY nie commituj go do repo!).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
  namedCurve: 'prime256v1'
});

const pubSpkiDer = publicKey.export({ type: 'spki', format: 'der' });
const pubSpkiB64 = Buffer.from(pubSpkiDer).toString('base64');
const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' });

const outDir = path.join(process.cwd(), '.ota-keys-LOCAL-DO-NOT-COMMIT');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'ota_private_key.pem'), privPem, { mode: 0o600 });
fs.writeFileSync(path.join(outDir, 'ota_public_key_spki_b64.txt'), pubSpkiB64 + '\n', 'utf8');

console.log('\n=== WYGENEROWANO KLUCZE OTA (ECDSA P-256) ===\n');
console.log('1) Klucz PUBLICZNY (wklej do www/ota-config.json -> "publicKeySpkiBase64" i ustaw "requireSignature": true):\n');
console.log(pubSpkiB64);
console.log('\n2) Klucz PRYWATNY zapisano lokalnie w:');
console.log('   .ota-keys-LOCAL-DO-NOT-COMMIT/ota_private_key.pem');
console.log('   Wklej jego zawartość w GitHub -> Settings -> Secrets -> Actions -> OTA_PRIVATE_KEY_PEM');
console.log('   (Folder .ota-keys-LOCAL-DO-NOT-COMMIT jest w .gitignore — nigdy nie trafi do Git!)\n');
