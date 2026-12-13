#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const androidDir = path.join(root, 'android');
const appDir = path.join(androidDir, 'app');
const resDir = path.join(appDir, 'src', 'main', 'res');
const manifestPath = path.join(appDir, 'src', 'main', 'AndroidManifest.xml');
const buildGradlePath = path.join(appDir, 'build.gradle');
const rootBuildGradlePath = path.join(androidDir, 'build.gradle');
const variablesGradlePath = path.join(androidDir, 'variables.gradle');
const wrapperPropsPath = path.join(androidDir, 'gradle', 'wrapper', 'gradle-wrapper.properties');
const proguardPath = path.join(appDir, 'proguard-rules.pro');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

if (!fs.existsSync(appDir)) {
  console.error('Brak katalogu android/app — najpierw uruchom: npx cap add android');
  process.exit(1);
}

// 0. SDK (minSdk=24, compileSdk/targetSdk=35) + AGP 8.6.1 + Gradle 8.7
if (fs.existsSync(variablesGradlePath)) {
  let vars = fs.readFileSync(variablesGradlePath, 'utf8');
  vars = vars.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 24');
  vars = vars.replace(/compileSdkVersion\s*=\s*\d+/, 'compileSdkVersion = 35');
  vars = vars.replace(/targetSdkVersion\s*=\s*\d+/, 'targetSdkVersion = 35');
  fs.writeFileSync(variablesGradlePath, vars, 'utf8');
}
if (fs.existsSync(rootBuildGradlePath)) {
  let rGradle = fs.readFileSync(rootBuildGradlePath, 'utf8');
  rGradle = rGradle.replace(/com\.android\.tools\.build:gradle:[0-9.]+/, 'com.android.tools.build:gradle:8.6.1');
  fs.writeFileSync(rootBuildGradlePath, rGradle, 'utf8');
}
if (fs.existsSync(wrapperPropsPath)) {
  let wProps = fs.readFileSync(wrapperPropsPath, 'utf8');
  wProps = wProps.replace(/gradle-[0-9.]+-(all|bin)\.zip/, 'gradle-8.7-all.zip');
  fs.writeFileSync(wrapperPropsPath, wProps, 'utf8');
}
console.log('[OK] Ustawiono minSdk=24, compileSdk/targetSdk=35, AGP 8.6.1 oraz Gradle 8.7');

// 1. network_security_config.xml & data_extraction_rules.xml
const xmlDir = path.join(resDir, 'xml');
fs.mkdirSync(xmlDir, { recursive: true });

fs.writeFileSync(
  path.join(xmlDir, 'network_security_config.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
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

// 3. Hardened MainActivity.java + Android 15 Edge-to-Edge WindowInsets (status bar + nav bar + IME)
const javaMainPath = path.join(appDir, 'src', 'main', 'java', 'pl', 'rossmann', 'terenoptima', 'MainActivity.java');
fs.mkdirSync(path.dirname(javaMainPath), { recursive: true });

const enableFlagSecure = process.env.ENABLE_FLAG_SECURE === 'true';
const flagSecureBlock = enableFlagSecure
  ? '        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);\n'
  : '        // Opcjonalnie: odkomentuj poniższą linię (lub ustaw ENABLE_FLAG_SECURE=true), aby zablokować zrzuty ekranu\n        // getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);\n';

const mainActivityJava = `package pl.rossmann.terenoptima;

import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
${flagSecureBlock}
        boolean isDebuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(isDebuggable);

        setupEdgeToEdgeInsets();
        hardenWebView();
    }

    @Override
    public void onStart() {
        super.onStart();
        hardenWebView();
    }

    private void setupEdgeToEdgeInsets() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);

        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(true);
        }

        ViewGroup content = findViewById(android.R.id.content);
        if (content == null) return;

        final View appRoot = content.getChildAt(0);
        content.setBackgroundColor(Color.WHITE);

        final View statusBarScrim = new View(this);
        statusBarScrim.setBackgroundColor(Color.parseColor("#C8002E"));
        content.addView(
            statusBarScrim,
            new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, Gravity.TOP)
        );

        ViewCompat.setOnApplyWindowInsetsListener(content, (v, windowInsets) -> {
            Insets sys = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            int bottomInset = Math.max(sys.bottom, ime.bottom);

            if (appRoot != null && appRoot.getLayoutParams() instanceof ViewGroup.MarginLayoutParams) {
                ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) appRoot.getLayoutParams();
                lp.setMargins(sys.left, sys.top, sys.right, bottomInset);
                appRoot.setLayoutParams(lp);
            }

            ViewGroup.LayoutParams sLp = statusBarScrim.getLayoutParams();
            if (sLp != null && sLp.height != sys.top) {
                sLp.height = sys.top;
                statusBarScrim.setLayoutParams(sLp);
            }

            return WindowInsetsCompat.CONSUMED;
        });

        ViewCompat.requestApplyInsets(content);
    }

    private void hardenWebView() {
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebSettings settings = getBridge().getWebView().getSettings();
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
console.log('[OK] Zapisano utwardzony MainActivity.java z obsługą bezpiecznych marginesów Android 15');

// 4. Patch android/app/build.gradle (najpierw buildTypes, potem signingConfigs)
let gradle = fs.readFileSync(buildGradlePath, 'utf8');
const verName = process.env.ANDROID_VERSION_NAME || pkg.version || '8.3.0';
const verCode = parseInt(process.env.ANDROID_VERSION_CODE || '80300', 10);

gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${verCode}`);
gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${verName}"`);

if (!gradle.includes('shrinkResources true')) {
  gradle = gradle.replace(
    /buildTypes\s*\{\s*release\s*\{[^}]*\}\s*\}/,
    `buildTypes {
        release {
            minifyEnabled true
            shrinkResources true
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
            if (signingConfigs.release.storeFile != null) {
                signingConfig signingConfigs.release
            }
        }
    }`
  );
}

if (!gradle.includes('signingConfigs {')) {
  gradle = gradle.replace(
    /(\s*)buildTypes\s*\{/,
    `$1signingConfigs {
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

$1buildTypes {`
  );
}

fs.writeFileSync(buildGradlePath, gradle, 'utf8');
console.log(`[OK] Zaktualizowano build.gradle (v${verName}, code=${verCode}, R8 minify + release signing)`);

// 5. ProGuard / R8 keep rules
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

// 6. Copy launcher icons + clean adaptive icon XML (bez kolizji zasobów)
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
  const colorsPath = path.join(valuesDir, 'colors.xml');
  const hasInColors = fs.existsSync(colorsPath) && fs.readFileSync(colorsPath, 'utf8').includes('ic_launcher_background');
  if (!hasInColors) {
    fs.writeFileSync(
      path.join(valuesDir, 'ic_launcher_background.xml'),
      `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n`,
      'utf8'
    );
  }

  const anydpiDir = path.join(resDir, 'mipmap-anydpi-v26');
  fs.mkdirSync(anydpiDir, { recursive: true });
  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`;
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveXml, 'utf8');
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml, 'utf8');
  console.log('[OK] Wgrano ikony TerenOptima (mdpi..xxxhdpi + adaptive icon #FFFFFF)');
}
