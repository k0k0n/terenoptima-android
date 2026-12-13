#!/usr/bin/env node
/**
 * scripts/harden-android.mjs
 * Deterministycznie utwardza projekt android/ wygenerowany przez `npx cap add android`:
 *  - network_security_config.xml (wyłącznie HTTPS, wyłącznie certyfikaty systemowe)
 *  - data_extraction_rules.xml (blokada backupu w chmurze Google i transferu D2D)
 *  - AndroidManifest.xml (usesCleartextTraffic=false, allowBackup=false, SafeBrowsing)
 *  - MainActivity.java (wyłączony file/content access, brak mixed content, debug tylko w DEBUG)
 *  - app/build.gradle (R8/ProGuard + podpisywanie Release Keystore z env vars)
 *  - proguard-rules.pro (bezpieczne reguły keep dla Capacitor + CapacitorUpdater)
 *  - Ikony aplikacji (mipmap-mdpi .. xxxhdpi + adaptive icon foreground)
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const androidDir = path.join(root, 'android');
const appDir = path.join(androidDir, 'app');
const resDir = path.join(appDir, 'src', 'main', 'res');
const manifestPath = path.join(appDir, 'src', 'main', 'AndroidManifest.xml');
const buildGradlePath = path.join(appDir, 'build.gradle');
const proguardPath = path.join(appDir, 'proguard-rules.pro');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

if (!fs.existsSync(appDir)) {
  console.error('Brak katalogu android/app — najpierw uruchom: npx cap add android');
  process.exit(1);
}

// 1. network_security_config.xml & data_extraction_rules.xml
const xmlDir = path.join(resDir, 'xml');
fs.mkdirSync(xmlDir, { recursive: true });

fs.writeFileSync(
  path.join(xmlDir, 'network_security_config.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <!-- Wymuszenie wyłącznie HTTPS (zero nieszyfrowanego HTTP) oraz tylko zaufanych certyfikatów systemowych -->
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
</network-security-config>
`,
  'utf8'
);

fs.writeFileSync(
  path.join(xmlDir, 'data_extraction_rules.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <!-- Dane operacyjne zostają wyłącznie lokalnie na urządzeniu (brak automatycznego backupu w chmurze) -->
  <cloud-backup>
    <exclude domain="root" path="." />
    <exclude domain="file" path="." />
    <exclude domain="database" path="." />
    <exclude domain="sharedpref" path="." />
  </cloud-backup>
  <device-transfer>
    <exclude domain="root" path="." />
  </device-transfer>
</data-extraction-rules>
`,
  'utf8'
);

// 2. Patch AndroidManifest.xml
let manifest = fs.readFileSync(manifestPath, 'utf8');

function setManifestAppAttr(xml, attr, val) {
  const re = new RegExp(`android:${attr}="[^"]*"`);
  if (re.test(xml)) {
    return xml.replace(re, `android:${attr}="${val}"`);
  }
  return xml.replace('<application', `<application\n        android:${attr}="${val}"`);
}

manifest = setManifestAppAttr(manifest, 'usesCleartextTraffic', 'false');
manifest = setManifestAppAttr(manifest, 'allowBackup', 'false');
manifest = setManifestAppAttr(manifest, 'fullBackupContent', 'false');
manifest = setManifestAppAttr(manifest, 'networkSecurityConfig', '@xml/network_security_config');
manifest = setManifestAppAttr(manifest, 'dataExtractionRules', '@xml/data_extraction_rules');

if (!manifest.includes('android.webkit.WebView.EnableSafeBrowsing')) {
  manifest = manifest.replace(
    '</application>',
    `        <meta-data android:name="android.webkit.WebView.EnableSafeBrowsing" android:value="true" />\n    </application>`
  );
}
fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log('[OK] Utwardzono AndroidManifest.xml + network_security_config.xml + data_extraction_rules.xml');

// 3. Hardened MainActivity.java
const javaMainPath = path.join(appDir, 'src', 'main', 'java', 'pl', 'rossmann', 'terenoptima', 'MainActivity.java');
fs.mkdirSync(path.dirname(javaMainPath), { recursive: true });

const enableFlagSecure = process.env.ENABLE_FLAG_SECURE === 'true';
const flagSecureBlock = enableFlagSecure
  ? '        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);\n'
  : '        // Opcjonalnie: odkomentuj poniższą linię (lub ustaw ENABLE_FLAG_SECURE=true), aby zablokować zrzuty ekranu\n        // getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);\n';

const mainActivityJava = `package pl.rossmann.terenoptima;

import android.content.pm.ApplicationInfo;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
${flagSecureBlock}
        // Wyłącz zdalne debugowanie WebView w buildach produkcyjnych (Release)
        boolean isDebuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(isDebuggable);

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebSettings settings = this.bridge.getWebView().getSettings();
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setAllowFileAccessFromFileURLs(false);
            settings.setAllowUniversalAccessFromFileURLs(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            settings.setSaveFormData(false);
            settings.setGeolocationEnabled(false);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                settings.setSafeBrowsingEnabled(true);
            }
        }
    }
}
`;
fs.writeFileSync(javaMainPath, mainActivityJava, 'utf8');
console.log('[OK] Zapisano utwardzony MainActivity.java');

// 4. Patch android/app/build.gradle (versionCode/versionName, R8 minify, Release signing)
let gradle = fs.readFileSync(buildGradlePath, 'utf8');
const verName = process.env.ANDROID_VERSION_NAME || pkg.version || '8.3.0';
const verCode = parseInt(process.env.ANDROID_VERSION_CODE || '80300', 10);

gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${verCode}`);
gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${verName}"`);

if (!gradle.includes('signingConfigs {')) {
  const signingBlock = `    signingConfigs {
        release {
            def ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (ksPath && file(ksPath).exists()) {
                storeFile file(ksPath)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {`;
  gradle = gradle.replace('    buildTypes {', signingBlock);
}

gradle = gradle.replace(
  /release\s*\{[\s\S]*?proguardFiles[^\n]*\n\s*\}/,
  `release {
            minifyEnabled true
            shrinkResources true
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
            if (signingConfigs.release.storeFile != null) {
                signingConfig signingConfigs.release
            }
        }`
);

fs.writeFileSync(buildGradlePath, gradle, 'utf8');
console.log(`[OK] Zaktualizowano build.gradle (v${verName}, code=${verCode}, R8 minify + release signing)`);

// 5. ProGuard / R8 keep rules for Capacitor & OTA Updater
const proguardRules = `
# --- TerenOptima Capacitor + OTA Updater keep rules ---
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keep class com.getcapacitor.** { *; }
-keep class ee.forgr.capacitor_updater.** { *; }
-keep class pl.rossmann.terenoptima.** { *; }
-dontwarn okio.**
-dontwarn org.bouncycastle.**
`;
const existingPg = fs.existsSync(proguardPath) ? fs.readFileSync(proguardPath, 'utf8') : '';
if (!existingPg.includes('TerenOptima Capacitor')) {
  fs.writeFileSync(proguardPath, existingPg + proguardRules, 'utf8');
}
console.log('[OK] Zaktualizowano proguard-rules.pro');

// 6. Copy launcher icons from resources/android into android/app/src/main/res
const srcIconsRoot = path.join(root, 'resources', 'android');
if (fs.existsSync(srcIconsRoot)) {
  for (const dirName of fs.readdirSync(srcIconsRoot)) {
    const srcSub = path.join(srcIconsRoot, dirName);
    if (!fs.statSync(srcSub).isDirectory()) continue;
    const dstSub = path.join(resDir, dirName);
    fs.mkdirSync(dstSub, { recursive: true });
    for (const fileName of fs.readdirSync(srcSub)) {
      fs.copyFileSync(path.join(srcSub, fileName), path.join(dstSub, fileName));
    }
  }
  const valuesDir = path.join(resDir, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });
  fs.writeFileSync(
    path.join(valuesDir, 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n`,
    'utf8'
  );
  console.log('[OK] Wgrano ikony TerenOptima (mdpi..xxxhdpi + adaptive background #FFFFFF)');
}
