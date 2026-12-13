# TerenOptima v8.3 — Aplikacja Android (Capacitor 6 + Utwardzony WebView + GitHub Actions + OTA)

Gotowy projekt kompilujący **natywną aplikację `.apk` na Androida** bez potrzeby instalowania Android Studio na komputerze (wszystko buduje się automatycznie w chmurze GitHub Actions w ok. 3 minuty).

---

## 1. Co jest zabezpieczone (Standard OWASP MASVS)

* **Zero danych firmowych w repozytorium i w APK** — plik `.gitignore` oraz bramka `npm run security:check` automatycznie blokują budowanie, jeśli przez przypadek wrzucisz pliki `.xlsx`, `.csv`, `.keystore` lub `.pem`.
* **Utwardzony WebView (`MainActivity.java`)** — wyłączony dostęp do systemu plików (`allowFileAccess=false`, `allowFileAccessFromFileURLs=false`, `allowUniversalAccessFromFileURLs=false`), blokada Mixed Content, włączony Safe Browsing, wyłączony WebView Debugging w buildach produkcyjnych.
* **Wyłącznie HTTPS (`network_security_config.xml`)** — `cleartextTrafficPermitted="false"`, zaufanie tylko do certyfikatów systemowych Androida.
* **Brak wycieku do chmury Google (`data_extraction_rules.xml`)** — `allowBackup="false"` oraz wykluczenie wszystkich katalogów z cloud-backup i device-transfer. Wszystkie projekty i autosave zostają wyłącznie w zaszyfrowanym sandboxie telefonu.
* **Ścisłe CSP (`www/index.html`)** — zablokowane `eval()`, `object-src 'none'`, dozwolone wyłącznie sprawdzone domeny mapowe i geokodowania.
* **Bezpieczne OTA (`ota-updater.js` + `@capgo/capacitor-updater`)**:
  * Zero chmury firm trzecich (`autoUpdate: false`, `statsUrl: ""`).
  * Biała lista hostów HTTPS (`allowlistedHosts`).
  * Weryfikacja sumy kontrolnej **SHA-256** w natywnym kodzie Androida przed rozpakowaniem.
  * Opcjonalny (zalecany) podpis kryptograficzny **ECDSA P-256** weryfikowany przez Web Crypto API.
  * **Automatyczny Rollback**: jeśli zaktualizowana wersja nie zgłosi gotowości w ciągu 10 sekund, Android sam cofnie ją do ostatniej działającej wersji.

---

## 2. Jak zbudować pierwszy plik `.apk` (w 5 minut, bez Android Studio)

1. Załóż na GitHubie nowe repozytorium (np. `terenoptima-android`).
   * *Ważne dot. OTA:* jeśli chcesz, aby telefon sam pobierał aktualizacje OTA prosto z GitHub Releases bez logowania, repozytorium z **samą pustą aplikacją** ustaw jako **Public** (pamiętaj: nie wrzucaj tam żadnych danych Excel!). Jeśli repo musi być **Private**, ustaw w Variables własny adres HTTPS `OTA_MANIFEST_URL` (np. na Cloudflare R2 lub serwerze firmowym).
2. Rozpakuj ten ZIP i wrzuć całą jego zawartość (włącznie z ukrytym folderem `.github/workflows/`) do repozytorium.
3. Wejdź na GitHubie w zakładkę **Actions** → **Build Android APK (TerenOptima)** → kliknij **Run workflow**.
4. Po ok. 3 minutach pobierz gotowy plik `.apk` z sekcji **Artifacts** (`TerenOptima-Android-APK`) i zainstaluj na telefonie.

---

## 3. Włączenie podpisu Release APK (żeby Android rozpoznawał aktualizacje)

Aby generować produkcyjny, podpisany `.apk` zamiast `debug.apk`, wygeneruj raz własny klucz podpisu (na komputerze z zainstalowaną Javą lub w Git Bash):

```bash
keytool -genkey -v -keystore terenoptima-release.keystore -alias terenoptima \
  -keyalg RSA -keysize 2048 -validity 10000
```

Zakoduj plik klucza do Base64 (w PowerShell):

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("terenoptima-release.keystore")) | Set-Clipboard
```

Następnie w GitHub → **Settings → Secrets and variables → Actions → Secrets** dodaj 4 sekrety:
* `ANDROID_KEYSTORE_BASE64` — ciąg Base64 ze schowka
* `ANDROID_KEYSTORE_PASSWORD` — hasło do keystore
* `ANDROID_KEY_ALIAS` — `terenoptima`
* `ANDROID_KEY_PASSWORD` — hasło do aliasu

Od tego momentu każdy build w GitHub Actions będzie produkcyjnym, podpisanym i zminifikowanym (R8) plikiem `TerenOptima-release.apk`.

---

## 4. Jak wysyłać błyskawiczne aktualizacje OTA na telefony

### Jednorazowo: wygeneruj klucze kryptograficzne ECDSA P-256 (zalecane)
Uruchom na komputerze (z Node.js):
```bash
npm run ota:keys
```
* Klucz prywatny (`.ota-keys-LOCAL-DO-NOT-COMMIT/ota_private_key.pem`) wklej w GitHub → **Secrets** jako `OTA_PRIVATE_KEY_PEM`.
* Klucz publiczny (Base64) wklej w GitHub → **Variables** jako `OTA_PUBLIC_KEY_SPKI_B64` (i przebuduj APK raz, aby zaszyć klucz publiczny w aplikacji).

### Codzienna aktualizacja (bez przeinstalowywania `.apk`!):
1. Podmień plik `www/index.html` na nową wersję TerenOptima (pamiętaj o zachowaniu 3 linijek na początku/końcu: meta CSP + `android-bridge.js` + `ota-updater.js`).
2. Wypchnij zmianę na GitHub.
3. Wejdź w **Actions → Publish OTA Update (TerenOptima Android) → Run workflow**, wpisz wyższy numer wersji (np. `8.3.1`) i opis zmian.
4. Na telefonie otwórz TerenOptima (albo wejdź w zakładkę **Projekt → Sprawdź aktualizację**) — aplikacja pobierze paczkę, zweryfikuje podpis ECDSA + SHA-256 i przeładuje się w 3 sekundy!
