---
description: "Vollständige REST-API-Referenz. Tool-Endpunkte, Stapelverarbeitung, Pipelines, Dateibibliothek, Authentifizierung, Teams und Admin-Operationen."
i18n_source_hash: 2be5240e2303
i18n_provenance: human
i18n_output_hash: 6e9008d993ec
i18n_hash_version: 2
---

# REST-API-Referenz {#rest-api-reference}

Interaktive API-Dokumentation mit Beispielen für Anfragen und Antworten ist verfügbar unter [http://localhost:1349/api/docs](http://localhost:1349/api/docs).

Maschinenlesbare Spezifikationen:
- `/api/v1/openapi.yaml` - OpenAPI-3.1-Spezifikation
- `/llms.txt` - LLM-freundliche Zusammenfassung
- `/llms-full.txt` - Vollständige LLM-freundliche Dokumentation

## Ratenlimits {#rate-limits}

Jede Operation unterliegt dem globalen Ratenbegrenzer, daher kann jeder Endpoint `429` zurückgeben, sobald ein Client sein Zeitfenster überschreitet, auch wenn die Operation kein eigenes Limit festlegt. Operationen mit eigenem Limit führen `429` ebenfalls in ihren Antworten auf. Der Header `Retry-After` sagt, wann ein erneuter Versuch sinnvoll ist.

## Authentifizierung {#authentication}

Alle Endpunkte erfordern eine Authentifizierung, sofern nicht `AUTH_ENABLED=false`.

### Sitzungs-Token {#session-token}

Bei einer Neuinstallation muss das Standardkonto `admin` zuerst sein Passwort ändern, bevor der Tool-Aufruf unten funktioniert. Siehe [Erste Anmeldung](#first-login).

```bash
# Login
curl -X POST http://localhost:1349/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin"}'
# Returns: {"token":"<session-token>"}

# Use token (tool routes are POST multipart)
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer <session-token>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800}'
```

Sitzungen laufen nach 7 Tagen ab (konfigurierbar über `SESSION_DURATION_HOURS`).

### Erste Anmeldung {#first-login}

Solange das Standardkonto `admin` sein Passwort nicht geändert hat, erhält sein Sitzungs-Token von den meisten Endpunkten, auch bei Tool-Aufrufen und beim Erstellen von API-Schlüsseln, `403` mit dem Fehlercode `MUST_CHANGE_PASSWORD`. Dasselbe gilt für jedes Konto, dessen Passwort ein Admin zurückgesetzt hat. Die Login-Antwort kennzeichnet das mit `user.mustChangePassword: true`. Ändern Sie das Passwort mit dem Sitzungs-Token aus dem Login:

```bash
curl -X POST http://localhost:1349/api/auth/change-password \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"admin","newPassword":"<new-password>"}'
```

Die Sitzung, die die Anfrage gesendet hat, bleibt gültig. Alle anderen Sitzungen des Kontos werden abgemeldet und alle seine API-Schlüssel widerrufen. Mit `SKIP_MUST_CHANGE_PASSWORD=true` wird die Anforderung deaktiviert; das ist für CI und Entwicklung gedacht.

### API-Schlüssel {#api-keys}

```bash
# Create a key (returns key once - store it)
curl -X POST http://localhost:1349/api/v1/api-keys \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"name":"my-script"}'
# Returns: {"key":"si_<96 hex chars>","id":"...","name":"my-script"}

# Use the key
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_<your-key>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800}'
```

Schlüssel erhalten das Präfix `si_` und werden als scrypt-Hashes gespeichert. Der Rohschlüssel wird einmal angezeigt und ist danach nie wieder abrufbar.

### Auth-Endpunkte {#auth-endpoints}

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `POST` | `/api/auth/login` | Öffentlich | Anmelden, Sitzungs-Token erhalten |
| `POST` | `/api/auth/logout` | Auth | Aktuelle Sitzung beenden |
| `GET` | `/api/auth/session` | Auth | Aktuelle Sitzung validieren |
| `POST` | `/api/auth/change-password` | Auth | Eigenes Passwort ändern (macht alle anderen Sitzungen + API-Schlüssel ungültig) |
| `GET` | `/api/auth/users` | Admin | Alle Benutzer auflisten |
| `POST` | `/api/auth/register` | Admin (`users:manage`; Berechtigung für vorgeschlagene Rolle) | Neuen Benutzer erstellen |
| `PUT` | `/api/auth/users/:id` | Admin (`users:manage`; Zielberechtigung) | Benutzerrolle oder -team aktualisieren |
| `POST` | `/api/auth/users/:id/reset-password` | Admin (`users:manage`; Zielberechtigung) | Passwort eines Benutzers zurücksetzen |
| `DELETE` | `/api/auth/users/:id` | Admin (`users:manage`; Zielberechtigung) | Einen Benutzer löschen |
| `GET` | `/api/v1/config/auth` | Öffentlich | Prüfen, ob die Authentifizierung aktiviert ist und welche SSO-Methoden angeboten werden |
| `POST` | `/api/auth/mfa/enroll` | Auth | TOTP-MFA-Registrierung starten. Erfordert das Enterprise-Feature `mfa` |
| `POST` | `/api/auth/mfa/verify` | Auth | MFA-Registrierung mit einem TOTP-Code bestätigen |
| `POST` | `/api/auth/mfa/complete` | Öffentlich | Eine ausstehende MFA-Login-Challenge abschließen |
| `POST` | `/api/auth/mfa/disable` | Auth | MFA für den aktuellen Benutzer deaktivieren |
| `POST` | `/api/auth/users/:id/mfa/reset` | Admin (`users:manage`; Zielberechtigung) | MFA für einen Benutzer zurücksetzen |
| `GET` | `/api/auth/oidc/login` | Öffentlich | OIDC-Login starten, wenn OIDC aktiviert ist |
| `GET` | `/api/auth/oidc/callback` | Öffentlich | OIDC-Autorisierungs-Callback |
| `GET` | `/api/auth/saml/metadata` | Öffentlich | SAML-SP-Metadaten-XML, wenn SAML aktiviert ist |
| `GET` | `/api/auth/saml/login` | Öffentlich | SAML-Login starten |
| `POST` | `/api/auth/saml/callback` | Öffentlich | SAML Assertion Consumer Service |

Wenn MFA für einen Benutzer aktiviert ist, gibt `POST /api/auth/login` statt eines Sitzungs-Tokens `{"requiresMfa":true,"mfaToken":"..."}` zurück. Senden Sie dieses `mfaToken` zusammen mit einem TOTP- oder Wiederherstellungscode an `/api/auth/mfa/complete`.

`GET /api/v1/config/auth` returns `authEnabled`, `authMode`, `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled`, `toolPresetsEnabled` and `ssoEnforced` on every instance. `authMode` is `required`, `optional`, `disabled` or `sso`, and `breakGlassActive` reports whether an SSO-only instance has its time-limited local recovery window open. `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled` and `toolPresetsEnabled` are false on a no-login instance whose restricted anonymous role withholds the shared file library, saved pipelines, API keys, job history and cancellation, or tool presets. `authOptional` is true when the app stays open without a login and still shows a sign-in entry. OIDC adds `oidcEnabled`, `oidcProviderName` (null when unset) and `oidcLoginUrl` only when OIDC is enabled. SAML adds `samlEnabled`, `samlProviderName` and `samlLoginUrl` only when SAML is enabled and licensed. `defaultCredentialsActive` is present only when authentication is enabled. When authentication is disabled, or when it is optional and nobody has signed in, `anonymousRole` and `anonymousPermissions` describe the synthetic user. `ssoEnforced` stays false unless the instance is licensed for SSO enforcement.

### Berechtigungen {#permissions}

| Berechtigung | Admin | Benutzer |
|-----------|:-----:|:----:|
| Tools verwenden | ✓ | ✓ |
| Eigene Dateien/Pipelines/API-Schlüssel | ✓ | ✓ |
| Dateien/Pipelines/Schlüssel aller Benutzer sehen | ✓ | - |
| Einstellungen schreiben | ✓ | - |
| Benutzer & Teams verwalten | ✓ | - |
| Branding verwalten | ✓ | - |

## Health-Check {#health-check}

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `GET` | `/api/v1/health` | Öffentlich | Grundlegender Health-Check. Gibt `{"status":"healthy","version":"..."}` mit 200 zurück oder `{"status":"unhealthy"}` mit 503, wenn die Datenbank nicht erreichbar ist. |
| `GET` | `/api/v1/readyz` | Öffentlich | Readiness-Probe. Prüft PostgreSQL, Redis, Speicherplatz und S3, sofern konfiguriert. Gibt 503 zurück, wenn die Instanz keinen Datenverkehr erhalten sollte. |
| `GET` | `/api/v1/admin/health` | Admin (`system:health`) | Detaillierte Diagnose einschließlich Betriebszeit, Speichermodus, Datenbankstatus, Warteschlangenstatus und GPU-Verfügbarkeit. |

## Tools verwenden {#using-tools}

Jedes Tool folgt demselben Muster:

```bash example
# Single file
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer <token>" \
  -F "file=@input.jpg" \
  -F 'settings={"width":800,"height":600}'

# Batch (returns ZIP)
curl -X POST http://localhost:1349/api/v1/tools/image/resize/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F 'settings={"width":800}'
```

`<section>` ist einer der Werte `image`, `video`, `audio`, `pdf` oder `files`.

- Der Upload ist `multipart/form-data`.
- `settings` ist ein JSON-String mit tool-spezifischen Optionen.
- `clientJobId` ist ein optionales Formularfeld für vom Aufrufer bereitgestellte Fortschrittskorrelation.
- `fileId` ist ein optionales Formularfeld, das auf ein vorhandenes Element der Dateibibliothek verweist. Wenn vorhanden, wird die verarbeitete Ausgabe als neue Version gespeichert und die Antwort enthält `savedFileId`.
- **Schnelle Tools** geben in der Regel 200-JSON zurück: `{"jobId":"...","downloadUrl":"/api/v1/download/<jobId>/<filename>","originalSize":1234,"processedSize":567}`. Rufen Sie die verarbeitete Datei von `downloadUrl` ab.
- **Jedes eingereihte Tool** kann 202-JSON zurückgeben, wenn es lange läuft oder das synchrone Warte-Zeitfenster überschreitet: `{"jobId":"...","async":true,"statusUrl":"/api/v1/jobs/<jobId>","progressUrl":"/api/v1/jobs/<jobId>/progress"}`. Der Header `Location` enthält dieselbe `statusUrl`. Verbinden Sie sich mit SSE für den Fortschritt oder fragen Sie den [Job-Status](#job-status) ab und laden Sie die Datei nach Abschluss herunter (siehe [Fortschrittsverfolgung](#progress-tracking)).
- **Batch**-Routen geben ein direkt gestreamtes ZIP-Archiv zurück (mit `X-Job-Id`-Header) für Tools, die im generischen Batch-Register registriert sind.

## Tools-Referenz {#tools-reference}

### Konvertierungs-Presets {#conversion-presets}

Der gemeinsame Katalog enthält 121 dedizierte Konvertierungs-Preset-Endpunkte wie `jpg-to-png`, `mov-to-mp4`, `m4a-to-mp3`, `pdf-to-jpg` und `excel-to-csv`. Presets sind vollwertige Tool-Routen:

`POST /api/v1/tools/<section>/<presetId>`

Jedes Preset legt das Ausgabeformat fest und delegiert an ein Basis-Tool wie `convert`, `convert-video`, `extract-audio`, `convert-audio`, `image-to-pdf`, `pdf-to-image`, `svg-to-raster` oder `convert-spreadsheet`. Die vollständige Routentabelle und die optionalen Einstellungen finden Sie unter [Konvertierungs-Presets](/de/tools/conversion-presets).

Kompressions-Presets funktionieren genauso. `compress-image-to-20kb`, `compress-image-to-50kb`, `compress-image-to-100kb`, `compress-image-to-200kb` und `compress-image-to-500kb` führen `compress` aus; `compress-pdf-to-100kb`, `compress-pdf-to-200kb`, `compress-pdf-to-500kb`, `compress-pdf-to-1mb` und `compress-pdf-to-2mb` führen `compress-pdf` aus. Jedes legt `mode` auf `targetSize` und `targetSizeKb` auf die im Namen genannte Größe fest. Die fünf Pfade `compress-image-to-*kb` sind veraltet, funktionieren aber weiterhin. Rufen Sie stattdessen `compress` mit `{"mode":"targetSize","targetSizeKb":N}` auf.

### Grundlagen {#essentials}

| Tool-ID | Name | Wichtige Einstellungen |
|---------|------|-------------|
| `resize` | Größe ändern | `width`, `height` (Pixel oder eine physische Größe, wenn `unit` gleich `cm`/`mm`/`in` ist), `unit` (`px`/`cm`/`mm`/`in`), `dpi` (1-2400, Standard 300), `fit` (cover/contain/fill/inside/outside), `percentage`, `withoutEnlargement`, `preset` (23 Social-Media-Zeichenflächen-IDs), `background` (Hex-Farbe für den Rand bei contain) |
| `crop` | Zuschneiden | `left`, `top`, `width`, `height`, `unit` (px/Prozent) |
| `document-scanner` | Dokument scannen | `corners` (percent), `mode` (color/grayscale/black-white), `maxDimension` |
| `rotate` | Drehen & Spiegeln | `angle`, `horizontal` (bool), `vertical` (bool), `transparent` (bool; nur PNG/WebP/AVIF/TIFF/JXL, JPEG/GIF bleiben schwarz) |
| `convert` | Konvertieren | `format` (jpg/png/webp/avif/tiff/gif/heic/heif), `quality` |
| `compress` | Komprimieren | `mode` (quality/targetSize), `quality` (1–100), `targetSizeKb` |
| `signature-for-forms` | Unterschrift für Formulare | `width`, `height`, `background` (white/transparent), `format` (png/jpeg), `maxSizeKb`, `threshold` (1-254) |

### Optimierung {#optimization}

| Tool-ID | Name | Wichtige Einstellungen |
|---------|------|-------------|
| `optimize-for-web` | Für Web optimieren | `format` (webp/jpeg/avif/png), `quality`, `maxWidth`, `maxHeight`, `progressive`, `stripMetadata` |
| `optimize-svg` | SVG optimieren | `precision` (0-8), `multipass` (bool), `removeMetadata` (bool), `pretty` (bool) |
| `strip-metadata` | Metadaten entfernen | - |
| `edit-metadata` | Metadaten bearbeiten | `title`, `description`, `author`, `copyright`, `keywords`, `gps` (lat/lon), `dateTime` |
| `image-dpi` | Bild-DPI festlegen | `dpi` (1-2400, Voreinstellungen 72/96/150/300/600), `mode` (metadataOnly/resample) |
| `bulk-rename` | Massen-Umbenennung | `pattern` (unterstützt `{n}`, `{date}`, `{original}`), `startIndex`, `padding` |
| `image-to-pdf` | Bild zu PDF | `pageSize` (A4/Letter/...), `orientation`, `margin`, `targetSize` ({value, unit}) |
| `favicon` | Favicon-Generator | `padding`, `backgroundColor`, `borderRadius` - generiert alle Standardgrößen |

### Anpassungen {#adjustments}

| Tool-ID | Name | Wichtige Einstellungen |
|---------|------|-------------|
| `adjust-colors` | Farben anpassen | `brightness`, `contrast`, `exposure`, `saturation`, `temperature`, `tint`, `hue`, `sharpness`, `red`, `green`, `blue`, `effect` (none/grayscale/sepia/invert) |
| `sharpening` | Schärfen | `method` (adaptive/unsharp-mask/high-pass), `sigma`, `m1`, `m2`, `x1`, `y2`, `y3`, `amount`, `radius`, `threshold`, `strength`, `kernelSize` (3/5), `denoise` (off/light/medium/strong) |
| `replace-color` | Farbe ersetzen | `sourceColor`, `targetColor` (Ersatz), `makeTransparent`, `tolerance` |
| `color-blindness` | Farbenblindheits-Simulation | `simulationType` (protanopia/deuteranopia/tritanopia/protanomaly/deuteranomaly/tritanomaly/achromatopsia/blueConeMonochromacy, Standard \"deuteranomaly\") |
| `duotone` | Duotone | `shadow` (hex), `highlight` (hex), `intensity` (0-100) |
| `pixelate` | Verpixeln | `blockSize` (2-128), `region` ({left, top, width, height} für teilweise Verpixelung) |
| `vignette` | Vignette | `strength` (0.1-1), `color` (hex), `radius`, `softness`, `roundness`, `centerX`, `centerY` |

### KI-Tools {#ai-tools}

Alle KI-Tools laufen auf Ihrer Hardware: standardmäßig auf der CPU oder auf NVIDIA CUDA, wenn eine unterstützte NVIDIA-GPU verfügbar ist. Intel/AMD-iGPU-Beschleunigung über VA-API, Quick Sync oder OpenCL wird für KI-Inferenz derzeit nicht unterstützt. Keine Internetverbindung erforderlich.

| Tool-ID | Name | KI-Modell | Wichtige Einstellungen |
|---------|------|---------|-------------|
| `remove-background` | Hintergrund entfernen | rembg (BiRefNet / U2-Net) | Phase 1: `model`, `edgeRefine` (0-3), `decontaminate`. Phase 2 (`/api/v1/tools/image/remove-background/effects`), `/batch` und Pipelines: `backgroundType` (transparent/color/gradient/blur, plus image auf `/effects`), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurEnabled`, `blurIntensity`, `shadowEnabled`, `shadowOpacity`, `outputFormat` (png/webp/avif) |
| `remove-gif-background` | GIF-Hintergrund entfernen | rembg, Bild für Bild | `model`, `outputFormat` (webp/gif/apng), `backgroundType` (transparent/color/gradient/blur/image), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurIntensity` (0-100), `shadowEnabled`, `shadowOpacity` (0-100), `edgeRefine` (0-3), `decontaminate` |
| `upscale` | Bild-Hochskalierung | RealESRGAN | `scale` (2/4), `model`, `faceEnhance`, `denoise`, `format`, `quality` |
| `erase-object` | Objekt-Radierer | LaMa (ONNX) | Maske als zweiter Datei-Teil gesendet (Feldname `mask`), `format`, `quality` |
| `ocr` | OCR / Textextraktion | Tesseract (schnell); RapidOCR + PP-OCR ONNX (ausgewogen/am besten) | `quality` (schnell/ausgewogen/am besten), `language`, `enhance` |
| `blur-faces` | Gesichts-/PII-Unschärfe | MediaPipe | `blurRadius`, `sensitivity` |
| `smart-crop` | Smart Crop | MediaPipe + Sharp | `mode` (subject/face/trim), `strategy` (attention/entropy), `width`, `height`, `padding`, `facePreset` (closeup/head-shoulders/upper-body/half-body), `sensitivity`, `threshold`, `padToSquare`, `padColor`, `targetSize`, `quality` |
| `remove-text-watermark` | Textwasserzeichen entfernen | LaMa (ONNX) + Tesseract / RapidOCR | `regions`, `detect`, `sensitivity`, `padding`, `detector` (fast/balanced/best), `language`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `product-photo-finish` | Produktfoto-Feinschliff | rembg (BiRefNet) + Sharp | `margin`, `liftStrength`, `backdrop` (keep/color), `backgroundColor`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `image-enhancement` | Bildverbesserung | Analysebasiert | `mode` (auto/exposure/contrast/color/sharpness), `strength` |
| `enhance-faces` | Gesichtsverbesserung | GFPGAN / CodeFormer | `model` (gfpgan/codeformer), `strength`, `sensitivity`, `centerFace` |
| `colorize` | KI-Kolorierung | DDColor | `intensity`, `model` |
| `alt-text` | AI Alt Text | Salesforce BLIP | `length` (short/medium/detailed), `style` (neutral/descriptive) |
| `noise-removal` | Rauschentfernung | Gestufte Entrauschung | `tier` (quick/balanced/quality/maximum), `strength`, `detailPreservation`, `colorNoise`, `format`, `quality` |
| `red-eye-removal` | Rote-Augen-Entfernung | Gesichts-Landmarken + Farbanalyse | `sensitivity`, `strength` |
| `restore-photo` | Fotorestaurierung | Mehrstufige Pipeline | `mode` (auto/light/heavy), `scratchRemoval`, `faceEnhancement`, `fidelity`, `denoise`, `denoiseStrength`, `colorize` |
| `passport-photo` | Passfoto | MediaPipe-Landmarken | Zweiphasiger Ablauf. Die Analyse verwendet multipart `file`; die Generierung verwendet JSON mit `countryCode`, `bgColor`, `printLayout` (none/4x6/a4), Landmarken, Bildabmessungen |
| `content-aware-resize` | Inhaltsbasierte Größenänderung | Seam Carving (caire) | `width`, `height`, `protectFaces`, `blurRadius`, `sobelThreshold`, `square` |
| `transparency-fixer` | PNG-Transparenz-Korrektur | BiRefNet HR-Matting | `defringe` (0-100), `outputFormat` (png/webp) |
| `background-replace` | Hintergrund ersetzen | rembg (BiRefNet) | `backgroundType` (color/gradient), `color` (hex), `gradientColor1`, `gradientColor2`, `gradientAngle`, `feather` (0-20), `format` (png/webp) |
| `blur-background` | Hintergrund weichzeichnen | rembg (BiRefNet) | `intensity` (1-100), `feather` (0-20), `format` (png/webp) |
| `ai-canvas-expand` | KI-Leinwand-Erweiterung | LaMa (Outpainting) | `extendTop`, `extendRight`, `extendBottom`, `extendLeft` (px), `tier` (fast/balanced/high), `format`, `quality` |

### Wasserzeichen & Overlay {#watermark-overlay}

| Tool-ID | Name | Wichtige Einstellungen |
|---------|------|-------------|
| `watermark-text` | Text-Wasserzeichen | `text`, `font`, `fontSize`, `color`, `opacity`, `position`, `rotation`, `tile` |
| `watermark-image` | Bild-Wasserzeichen | `opacity`, `position`, `scale` - die zweite Datei ist das Wasserzeichen |
| `text-overlay` | Text-Overlay | `text`, `font`, `fontSize`, `color`, `x`, `y`, `background`, `padding`, `borderRadius` |
| `compose` | Bildkomposition | `x`, `y`, `opacity`, `blend` - die zweite Datei wird darübergelegt |
| `meme-generator` | Meme-Generator | `templateId`, `textLayout` (top-bottom/top-only/bottom-only/center/side-by-side), `textBoxes` ([{id, text}]), `fontFamily` (anton/arial-black/comic-sans/montserrat/bebas-neue/permanent-marker/roboto), `fontSize`, `textColor`, `strokeColor`, `textAlign`, `allCaps`. Unterstützt den Vorlagenmodus (JSON-Body mit `templateId`) oder den benutzerdefinierten Bildmodus (multipart mit Datei). |
| `annotate` | Bild kommentieren | Transparente PNG-Überlagerung als optionale zweite `file` oder deklarative `annotations` (`arrow`, `rect`, `ellipse`, `line`, `text`, `blur`), `format` (auto/png/jpeg/webp/avif/tiff), `quality` (1-100) |

### Dienstprogramme {#utilities}

| Tool-ID | Name | Wichtige Einstellungen |
|---------|------|-------------|
| `info` | Bildinformationen | - (gibt Breite, Höhe, Format, Größe, Kanäle, hasAlpha, DPI, EXIF zurück) |
| `compare` | Bildvergleich | `mode` (side-by-side/overlay/diff), `diffThreshold` - die zweite Datei ist das Vergleichsziel |
| `find-duplicates` | Duplikate finden | `threshold` (Abstand des perzeptuellen Hashs, Standard 8) - Mehrfachdatei |
| `color-palette` | Farbpalette | `count` (Anzahl der dominanten Farben), `format` (hex/rgb) |
| `qr-generate` | QR-Code-Generator | `data`, `size`, `margin`, `colorDark`, `colorLight`, `errorCorrectionLevel`, `dotStyle`, `cornerStyle`, `logo` (optionale Datei) |
| `barcode-read` | Barcode-Leser | - (erkennt automatisch QR, EAN, Code128, DataMatrix usw.) |
| `image-to-base64` | Bild zu Base64 | `format` (data-uri/plain), `mimeType` |
| `html-to-image` | HTML zu Bild | `url`, `format` (png/jpg/webp), `quality`, `fullPage`, `devicePreset` (desktop/tablet/mobile/custom), `viewportWidth`, `viewportHeight` |
| `histogram` | Histogramm | `scale` (linear/log) - gibt RGB-Histogramm-Diagramm + Statistiken pro Kanal zurück |
| `lqip-placeholder` | LQIP-Platzhalter | `width` (4-64), `blur`, `strategy` (blur/pixelate/solid), `format` (webp/png/jpeg), `quality` |
| `barcode-generate` | Barcode-Generator | `text`, `type` (code128/ean13/upca/code39/itf14/datamatrix), `scale` (1-8), `includeText` (bool). JSON-Body, kein Datei-Upload. |
| `aspect-ratio-calculator` | Seitenverhältnis-Rechner | `width`, `height`, `newWidth`, `newHeight`, `round` (bool). JSON-Body, kein Datei-Upload; gibt den fehlenden Wert zurück. |

### Layout & Komposition {#layout-composition}

| Tool-ID | Name | Wichtige Einstellungen |
|---------|------|-------------|
| `collage` | Collage / Raster | `template`, `gap`, `backgroundColor`, `borderRadius` - Mehrfachdatei |
| `stitch` | Zusammenfügen / Kombinieren | `direction` (horizontal/vertical/grid), `gap`, `backgroundColor`, `alignment` - Mehrfachdatei |
| `split` | Bildaufteilung | `mode` (grid/rows/cols), `rows`, `cols`, `tileWidth`, `tileHeight` |
| `multi-photo-extract` | Fotos extrahieren | `backgroundTolerance` (1-255), `minArea` (0.1-50, percent of page), `maxPhotos` (1-50), `padding` (0-200 px), `outputFormat` (png/jpg/webp), `quality` (1-100) |
| `border` | Rand & Rahmen | `width`, `color`, `style` (solid/gradient/pattern), `borderRadius`, `padding`, `shadow` |
| `beautify` | Screenshot verschönern | `backgroundType` (solid/linear-gradient/radial-gradient/image/transparent), `gradientStops`, `padding`, `borderRadius`, `shadowPreset`, `frame` (none/macos-light/macos-dark/windows-light/windows-dark/browser-light/browser-dark/iphone/macbook/ipad/...), `socialPreset` (none/twitter/linkedin/instagram-square/instagram-story/facebook/producthunt), `watermarkText`, `outputFormat` |
| `mockup-generator` | Mockup-Generator | `template` (iphone/ipad/macbook/phone-tilted/monitor/poster-frame/poster-angled/mug/tshirt/custom), `customCorners`, `fit` (cover/contain/stretch), `backgroundType`, `padding`, `shadowPreset`, `outputFormat` |
| `circle-crop` | Kreis-Zuschnitt | `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `rounded-crop` | Abgerundeter Zuschnitt | `shape` (rounded-square/squircle), `cornerRadius` (0-50, Prozent der kürzeren Seite), `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `image-pad` | Bild auffüllen | `target` (16:9/9:16/1:1/4:3/3:4/custom), `ratioW`, `ratioH`, `background` (color/transparent/blur), `color` (hex), `padding` (0-50%) |
| `sprite-sheet` | Sprite-Sheet | `columns` (1-16), `padding`, `background` (hex), `format` (png/webp/jpeg), `quality` - Mehrfachdatei (2-64 Bilder) |

### Format & Konvertierung {#format-conversion}

| Tool-ID | Name | Wichtige Einstellungen |
|---------|------|-------------|
| `svg-to-raster` | SVG zu Raster | `format` (png/jpeg/webp/avif/tiff/gif/heif), `width`, `height`, `scale`, `dpi`, `background` |
| `vectorize` | Bild zu SVG | `colorMode` (bw/color), `threshold`, `colorPrecision`, `filterSpeckle`, `pathMode` (none/polygon/spline) |
| `gif-tools` | GIF-Tools | `mode` (resize/optimize/speed/reverse/extract/rotate), `width`, `height`, `percentage`, `colors` (2/4/16/256), `dither`, `effort`, `speedFactor`, `extractMode` (single/range/all), `frameNumber`, `frameStart`, `frameEnd`, `extractFormat` (png/webp), `angle` (90/180/270), `flipH`, `flipV`, `loop` |
| `gif-webp` | GIF/WebP-Konverter | `quality` (1-100), `lossless` (bool), `resizePercent` (10-100) |

### Video-Tools {#video-tools}

| Tool-ID | Name | Wichtige Einstellungen |
|---------|------|-------------|
| `convert-video` | Video konvertieren | `format` (mp4/mov/webm/avi/mkv), `quality` (high/balanced/small) |
| `compress-video` | Video komprimieren | `mode` (quality/targetSize), `quality` (light/balanced/strong), `resolution` (original/1080p/720p/480p), `targetSizeKb` |
| `trim-video` | Video zuschneiden | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS`, `precise` (bool, bildgenauer Schnitt) |
| `mute-video` | Video stummschalten | - |
| `video-to-gif` | Video zu GIF | `fps` (1-30), `width`, `startS`, `durationS` (max. 60s) |
| `resize-video` | Video-Größe ändern | `width`, `height`, `preset` (custom/2160p/1440p/1080p/720p/480p/360p) |
| `crop-video` | Video zuschneiden (Crop) | `width`, `height`, `x`, `y` |
| `rotate-video` | Video drehen | `transform` (cw90/ccw90/180/hflip/vflip) |
| `change-fps` | FPS ändern | `fps` (1-120) |
| `interpolate-video` | Video interpolieren | `mode` (fps/multiplier), `fps` (1-240), `multiplier` (2/4), `quality` (standard/high) |
| `upscale-video` | Video hochskalieren | `scale` (2/4) |
| `video-color` | Video-Farbe | `brightness`, `contrast`, `saturation`, `gamma` |
| `video-speed` | Video-Geschwindigkeit | `factor` (0.25-4), `keepPitch` (bool) |
| `reverse-video` | Video umkehren | - (standardmäßig max. 5 Minuten; `REVERSE_VIDEO_MAX_DURATION_S`) |
| `video-loudnorm` | Audio normalisieren | - (EBU R128) |
| `aspect-pad` | Seitenverhältnis auffüllen | `target` (16:9/9:16/1:1/4:5/4:3/3:4/custom), `ratioW`, `ratioH`, `fill` (pad/blur/crop), `color` (hex), `blur` (2-50) |
| `blur-pad` | Unschärfe-Auffüllung | `target` (16:9/9:16/1:1/4:3/3:4), `blur` (2-50) |
| `watermark-video` | Video mit Wasserzeichen | `text`, `position`, `fontSize`, `opacity`, `color` |
| `stabilize-video` | Video stabilisieren | `smoothing` (5-60, in Frames) |
| `gif-to-video` | GIF zu Video | `format` (mp4/webm/mov) |
| `video-to-webp` | Video zu WebP | `fps`, `width`, `quality`, `loop` (bool) |
| `video-to-avif` | Video zu AVIF | `fps` (1-30), `width` (64-1280), `startS`, `durationS` (max. 60s), `quality` (1-100), `loop` (bool) |
| `video-to-frames` | Video zu Frames | `mode` (all/nth/timestamps), `n`, `timestamps`, `format` (png/jpg) |
| `merge-videos` | Videos zusammenführen | - (Mehrfachdatei, auf die Auflösung des ersten Videos normalisiert) |
| `replace-audio` | Audio ersetzen | - (Video- + Audiodatei, zwei Dateien) |
| `burn-subtitles` | Untertitel einbrennen | `fontSize` (8-72) - Video- + Untertiteldatei |
| `embed-subtitles` | Untertitel einbetten | `language` (ISO-639-2/B-Code) - Video- + Untertiteldatei |
| `extract-subtitles` | Untertitel extrahieren | - (gibt SRT aus) |
| `convert-subtitles` | Untertitel konvertieren | `format` (srt/vtt/ass), `encoding` (auto/utf-8/windows-1252/windows-1250/windows-1251/windows-1256/iso-8859-2/gb18030/big5/shift_jis/euc-kr) |
| `images-to-video` | Bilder zu Video | `secondsPerImage` (0.5-10), `resolution` (1080p/720p/square), `fps` - Mehrfachdatei |
| `video-metadata` | Video-Metadaten bereinigen | - |
| `auto-subtitles` | Auto-Untertitel (KI) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `format` (srt/vtt) |
| `extract-audio` | Audio extrahieren | `format` (mp3/wav/m4a/ogg) |

### Audio-Tools {#audio-tools}

| Tool-ID | Name | Wichtige Einstellungen |
|---------|------|-------------|
| `convert-audio` | Audio konvertieren | `format` (mp3/wav/ogg/flac/m4a), `mode` (bitrate/targetSize), `bitrateKbps` (32-320), `targetSizeKb`, `sampleRate` |
| `trim-audio` | Audio zuschneiden | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS` |
| `volume-adjust` | Lautstärke anpassen | `gainDb` (-30 bis 30) |
| `normalize-audio` | Audio normalisieren | - (EBU R128, -16 LUFS) |
| `fade-audio` | Audio ein-/ausblenden | `fadeInS` (0-30), `fadeOutS` (0-30); mindestens einer der Werte muss über 0 liegen |
| `reverse-audio` | Audio umkehren | - |
| `audio-speed` | Audio-Geschwindigkeit | `factor` (0.25-4) |
| `pitch-shift` | Tonhöhe verschieben | `semitones` (-12 bis 12) |
| `audio-channels` | Audio-Kanäle | `mode` (stereo-to-mono/mono-to-stereo/swap) |
| `silence-removal` | Stille entfernen | `thresholdDb` (-80 bis -20), `minSilenceS` (0.1-5) |
| `noise-reduction` | Rauschunterdrückung | `strength` (light/medium/strong) |
| `merge-audio` | Audio zusammenführen | `format` (mp3/wav/flac/m4a) - Mehrfachdatei |
| `split-audio` | Audio aufteilen | `mode` (time/parts/silence), `segmentS`, `parts`, `thresholdDb`, `minSilenceS` |
| `ringtone-maker` | Klingelton-Ersteller | `startS`, `durationS` (1-30) |
| `waveform-image` | Wellenform-Bild | `width`, `height`, `color` (hex) |
| `waveform-to-audio` | Wellenform zu Audio | `duration` (0.5-120), `carrier` (tone/noise), `frequency` (40-12000), `gainDb` (-30 to 24), `channelMode` (mono/stereo) |
| `audio-metadata` | Audio-Metadaten | `strip` (bool), `title`, `artist`, `album` |
| `transcribe-audio` | Audio transkribieren (KI) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `outputFormat` (txt/srt/vtt) |
| `stem-separation` | Stem-Trennung (KI) | `mode` (two-stem/four-stem), `model` (htdemucs/htdemucs_ft), `outputFormat` (mp3/wav/flac) |

### Dokument-Tools {#document-tools}

| Tool-ID | Name | Wichtige Einstellungen |
|---------|------|-------------|
| `merge-pdf` | PDFs zusammenführen | - (Mehrfachdatei, bis zu 20 PDFs) |
| `split-pdf` | PDF aufteilen | `mode` (range/every), `range`, `everyN` (1-500) |
| `compress-pdf` | PDF komprimieren | `mode` (quality/targetSize), `quality` (1-100), `targetSizeKb` |
| `rotate-pdf` | PDF drehen | `angle` (90/180/270), `range` (Seitenbereich) |
| `extract-pages` | Seiten extrahieren | `range` (qpdf-Syntax, z.B. \"1-5,8,10-z\") |
| `remove-pages` | Seiten entfernen | `pages` (zu entfernender qpdf-Bereich) |
| `organize-pdf` | PDF organisieren | `order` (qpdf-Seitenreihenfolge, z.B. \"3,1,2,5-z\") |
| `multi-tool-pdf` | PDF-Multi-Tool | `items` (Seitenplan, `[{doc, page, rot}]`, bis zu 1200 Seiten), `pageCounts` - Mehrfachdatei (bis zu 20 PDFs) |
| `protect-pdf` | PDF schützen | `userPassword`, `ownerPassword` (AES-256) |
| `unlock-pdf` | PDF entsperren | `password` |
| `repair-pdf` | PDF reparieren | - |
| `linearize-pdf` | PDF für Web optimieren | - (linearisieren für schnelle Web-Anzeige) |
| `grayscale-pdf` | PDF in Graustufen | - |
| `pdfa-convert` | PDF/A konvertieren | - (Archiv-PDF/A-2) |
| `crop-pdf` | PDF zuschneiden | `mode` (uniform/sides/region), `margin` (0-2000 Punkte), `top`/`right`/`bottom`/`left`, `x`/`y`/`width`/`height` |
| `resize-pdf-pages` | PDF-Seitengröße ändern | `pageSize` (`4x6in`, `100x150mm`, `a4`, `a5`, `a6`, `letter`, `legal`, `custom`), `width`, `height`, `unit` (`in`, `mm`), `keepOrientation` |
| `nup-pdf` | N-up PDF | `perSheet` (2/3/4/8/9/12/16), `border` (Standard: true), `margin` (Punkt, 0-72, Standard 0) |
| `booklet-pdf` | Broschüren-PDF | `perSheet` (2/4/6/8) |
| `watermark-pdf` | PDF mit Wasserzeichen | `text`, `position`, `fontSize`, `opacity`, `rotation` |
| `pdf-page-numbers` | PDF-Seitenzahlen | `position` (bl/bc/br/tl/tc/tr), `fontSize` |
| `flatten-pdf` | PDF reduzieren (Flatten) | - (fixiert Formulare und Anmerkungen) |
| `fill-pdf-form` | PDF-Formular ausfüllen | `fields` (object), `flatten` (bool) |
| `redact-pdf` | PDF schwärzen (Redact) | `terms` (string[]), `areas` (`{page,x,y,w,h}[]`), `fill` (black/white), `caseSensitive` (bool) |
| `annotate-pdf` | PDF kommentieren | `items` (`{page,x,y,w,h}`) |
| `edit-pdf` | PDF Editor | Benutzerdefinierte multipart-Route mit PDF `file` (und `password` bei Verschlüsselung) oder einer Editor-`sessionId` sowie einem `ops`-Bearbeitungsdokument als JSON |
| `sign-pdf` | PDF signieren | Benutzerdefinierte multipart-Route mit PDF `file`, Signaturdateien `sig0`, `sig1` und `placements` JSON-Array |
| `pdf-to-text` | PDF zu Text | - |
| `pdf-to-excel` | PDF zu Excel | `mode` (tables/text), `output` (xlsx/csv), `pages` |
| `pdf-to-word` | PDF zu Word | - |
| `extract-pdf-images` | Bilder aus PDF extrahieren | `pages` (all/range), `minSize`, `format` (original/png/jpg) |
| `pdf-to-markdown` | PDF zu Markdown | - (gibt eine `.md`-Datei aus) |
| `pdf-metadata` | PDF-Metadaten | `title`, `author`, `subject`, `keywords`, `stripAll` |
| `convert-document` | Dokument konvertieren | `format` (docx/odt/rtf/txt) |
| `convert-presentation` | Präsentation konvertieren | `format` (pptx/odp) |
| `convert-spreadsheet` | Tabellenkalkulation konvertieren | `format` (xlsx/ods/csv) |
| `excel-to-pdf` | Excel zu PDF | - |
| `word-to-pdf` | Word zu PDF | - |
| `unlock-office` | Office-Datei entsperren | `password` (optional) |
| `powerpoint-to-pdf` | PowerPoint zu PDF | - |
| `html-to-pdf` | HTML zu PDF | - (Remote-Ressourcen deaktiviert) |
| `docx-to-markdown` | Word zu Markdown | - (ZIP, wenn das Dokument Bilder enthält) |
| `markdown-to-docx` | Markdown zu Word | - |
| `markdown-to-html` | Markdown zu HTML | - |
| `markdown-to-pdf` | Markdown zu PDF | - (Remote-Ressourcen deaktiviert) |
| `epub-convert` | EPUB konvertieren | `format` (pdf/docx/html/md) |
| `to-epub` | Zu EPUB konvertieren | - (akzeptiert .docx, .md, .html, .txt) |
| `ocr-pdf` | PDF-OCR (KI) | `quality` (fast/balanced/best), `language` (auto/en/de/fr/es/zh/ja/ko), `pages` |
| `pdf-to-image` | PDF zu Bild | `pages` (all/range), `format`, `dpi`, `quality` |
| `pdf-to-jpg` | PDF zu JPG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-png` | PDF zu PNG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-tiff` | PDF zu TIFF | `pages`, `dpi`, `quality`, `colorMode` |

### Datei-Tools {#file-tools}

| Tool-ID | Name | Wichtige Einstellungen |
|---------|------|-------------|
| `chart-maker` | Diagramm-Ersteller | `kind` (bar/line/pie), `title`, `width`, `height` |
| `csv-excel` | CSV zu Excel | `sheet` (Arbeitsblattnummer für XLSX-Eingabe) - bidirektional |
| `csv-json` | CSV zu JSON | `pretty` (bool) - bidirektional |
| `csv-to-sql` | CSV / Excel zu SQL | `tableName`, `dialect` (postgres/mysql/sqlite), `createTable` (bool), `rowsPerInsert` (1-1000), `sheet` (XLSX-Arbeitsblatt) |
| `json-xml` | JSON zu XML | `pretty` (bool) - bidirektional |
| `split-csv` | CSV aufteilen | `rowsPerFile` (1-1000000), `keepHeader` (bool) |
| `merge-csvs` | CSVs zusammenführen | - (Mehrfachdatei, übereinstimmende Spalten) |
| `merge-text` | Textdateien zusammenführen | `separator` (blank-line/rule/filename-heading) - Mehrfachdatei, 2-50 Dateien |
| `yaml-json` | YAML / JSON | - (bidirektional) |
| `xml-to-csv` | XML zu CSV | - (findet automatisch sich wiederholende Elemente) |
| `convert-font` | Schrift konvertieren | `format` (ttf, otf, woff, woff2) |
| `convert-case` | Groß-/Kleinschreibung ändern | `text`, `mode` (upper/lower/sentence/title/capitalized/inverse/alternating/camel/pascal/snake/kebab), `locale` (BCP-47-Tag). JSON-Body, kein Datei-Upload; gibt den umgewandelten Text zurück. |
| `proportion-calculator` | Dreisatzrechner | `a`, `b`, `c`, `mode` (direct/inverse). JSON-Body, kein Datei-Upload; gibt den fehlenden Wert zurück. |
| `base64` | Base64 kodieren / dekodieren | `text`, `mode` (encode/decode), `urlSafe` (bool). JSON-Body, kein Datei-Upload; gibt den umgewandelten Text zurück. |
| `excel-to-csv` | Excel zu CSV | dediziertes Konvertierungs-Preset, gestützt auf `convert-spreadsheet` |
| `otf-to-ttf` | OTF zu TTF | dediziertes Konvertierungs-Preset, gestützt auf `convert-font` |
| `woff-to-ttf` | WOFF zu TTF | dediziertes Konvertierungs-Preset, gestützt auf `convert-font` |
| `woff2-to-ttf` | WOFF2 zu TTF | dediziertes Konvertierungs-Preset, gestützt auf `convert-font` |
| `ttf-to-woff2` | TTF zu WOFF2 | dediziertes Konvertierungs-Preset, gestützt auf `convert-font` |
| `create-zip` | ZIP erstellen | - (Mehrfachdatei, 2-50 Dateien) |
| `extract-zip` | ZIP extrahieren | - (Bomben-geschützt) |

### HTML zu Bild {#html-to-image}

Eine Webseite als Bild erfassen. Anders als andere Tools akzeptiert dieser Endpunkt `application/json` statt multipart-Formulardaten (kein Datei-Upload erforderlich).

**Endpunkt:** `POST /api/v1/tools/image/html-to-image`

**Content-Type:** `application/json`

| Parameter | Typ | Standard | Beschreibung |
|-----------|------|---------|-------------|
| `url` | string | (erforderlich) | Zu erfassende URL (nur http/https) |
| `format` | string | `"png"` | Ausgabeformat: `jpg`, `png`, `webp` |
| `quality` | number | `90` | Qualität 1-100 (nur JPG/WebP) |
| `fullPage` | boolean | `false` | Vollständige scrollbare Seite erfassen |
| `devicePreset` | string | `"desktop"` | `desktop`, `tablet`, `mobile`, `custom` |
| `viewportWidth` | number | `1280` | Benutzerdefinierte Viewport-Breite 320-3840 |
| `viewportHeight` | number | `720` | Benutzerdefinierte Viewport-Höhe 320-2160 |
| `clientJobId` | string | (generiert) | Eigene Job-ID, damit Sie den Fortschrittsstream öffnen können, bevor die Antwort eintrifft |

**Beispiel:**

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/html-to-image \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://snapotter.com", "format": "png", "devicePreset": "desktop"}'
```

**Antwort:**

```json
{
  "jobId": "uuid",
  "downloadUrl": "/api/v1/download/{jobId}/screenshot.png",
  "originalSize": 0,
  "processedSize": 54321
}
```

Die Aufnahme läuft als Job in der Warteschlange. Ist sie innerhalb des synchronen Wartefensters fertig, erhalten Sie das obige Ergebnis mit `200`. Eine langsamere Aufnahme antwortet mit `202` und `{"jobId":"...","async":true}`; verfolgen Sie sie wie unter [Fortschrittsverfolgung](#progress-tracking) beschrieben. Bis Version 2.3.0 hat dieser Endpunkt immer gewartet und mit `200` geantwortet. Skripte, die nur `200` behandeln, sollten daher auch `202` behandeln.

### Tool-Unterrouten {#tool-sub-routes}

Einige Tools stellen zusätzliche Endpunkte über die Standard-`POST /api/v1/tools/<section>/<toolId>` hinaus bereit:

| Methode | Pfad | Beschreibung |
|--------|------|-------------|
| `GET` | `/api/v1/tools/popular` | Beliebte Tool-IDs zurückgeben, mit Rückfall auf eine kuratierte Standardliste, wenn Nutzungsdaten spärlich sind |
| `POST` | `/api/v1/tools/image/remove-background/effects` | Hintergrundeffekte (color/gradient/blur/shadow) anwenden, ohne die KI erneut auszuführen. Verwendet die zwischengespeicherte Maske aus der ursprünglichen Entfernung. |
| `POST` | `/api/v1/tools/image/edit-metadata/inspect` | Vorhandene EXIF/IPTC/XMP-Metadaten aus einem Bild lesen |
| `POST` | `/api/v1/tools/image/strip-metadata/inspect` | Metadatenfelder vor dem Entfernen prüfen |
| `POST` | `/api/v1/tools/image/passport-photo/analyze` | Phase 1: KI-Gesichtserkennung + Hintergrundentfernung. Gibt Gesichts-Landmarken und zwischengespeicherte Daten zurück. |
| `POST` | `/api/v1/tools/image/passport-photo/generate` | Phase 2: Zuschneiden, Größe ändern und Kacheln mit zwischengespeicherter Analyse. Keine erneute KI-Ausführung. |
| `POST` | `/api/v1/tools/image/gif-tools/info` | GIF-Metadaten abrufen (Frame-Anzahl, Abmessungen, Dauer) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/info` | PDF-Metadaten abrufen (Seitenanzahl, Abmessungen) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/preview` | Eine Vorschau einer bestimmten PDF-Seite erzeugen |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/info` | PDF-Metadaten für das dedizierte JPG-Preset abrufen |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/preview` | Eine JPG-Preset-PDF-Seitenvorschau erzeugen |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/info` | PDF-Metadaten für das dedizierte PNG-Preset abrufen |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/preview` | Eine PNG-Preset-PDF-Seitenvorschau erzeugen |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/info` | PDF-Metadaten für das dedizierte TIFF-Preset abrufen |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/preview` | Eine TIFF-Preset-PDF-Seitenvorschau erzeugen |
| `POST` | `/api/v1/tools/image/svg-to-raster/batch` | Mehrere SVGs im Stapel in Raster konvertieren |
| `POST` | `/api/v1/tools/image/image-enhancement/analyze` | Bildqualität analysieren und Verbesserungsempfehlungen zurückgeben |
| `POST` | `/api/v1/tools/image/optimize-for-web/preview` | Leichtgewichtige Vorschau für die Live-Parameteranpassung. Gibt ein optimiertes Bild mit Größen-Headern zurück. |

## Stapelverarbeitung {#batch-processing}

Wenden Sie ein generisches batch-fähiges Tool auf mehrere Dateien gleichzeitig an. Gibt ein ZIP-Archiv zurück. Benutzerdefinierte Mehrfachdatei- oder mehrstufige Routen wie PDF-Signierung und PDF-zu-Bild-Preset-Routen verwenden ihren eigenen Endpunkt-Vertrag anstelle der generischen `/batch`-Route.

Das Tool `ocr-pdf` unterstützt diese generische `/batch`-Route.

```bash example
curl -X POST http://localhost:1349/api/v1/tools/image/compress/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F "files=@c.jpg" \
  -F 'settings={"quality":80}'
```

Die Nebenläufigkeit wird durch `CONCURRENT_JOBS` gesteuert (Standard: automatisch anhand der CPU-Kerne erkannt). `MAX_BATCH_SIZE` begrenzt die Anzahl der Dateien pro Stapel (Standard: 100; 0 für unbegrenzt setzen).

## Pipelines {#pipelines}

### Eine Pipeline ausführen {#execute-a-pipeline}

```bash example
# Single file
curl -X POST http://localhost:1349/api/v1/pipeline/execute \
  -H "Authorization: Bearer <token>" \
  -F "file=@input.jpg" \
  -F 'pipeline={"steps":[
    {"toolId":"resize","settings":{"width":1200}},
    {"toolId":"compress","settings":{"quality":80}},
    {"toolId":"watermark-text","settings":{"text":"© 2025"}}
  ]}'

# Batch (multiple files → ZIP)
curl -X POST http://localhost:1349/api/v1/pipeline/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F 'pipeline={"steps":[{"toolId":"resize","settings":{"width":800}}]}'
```

Die Ausgabe jedes Schritts ist die Eingabe des nächsten Schritts. Pipelines erlauben standardmäßig 20 Schritte, konfigurierbar über `MAX_PIPELINE_STEPS`. Setzen Sie `MAX_PIPELINE_STEPS=0`, um das Limit aufzuheben.

### Pipelines speichern und verwalten {#save-and-manage-pipelines}

| Methode | Pfad | Beschreibung |
|--------|------|-------------|
| `POST` | `/api/v1/pipeline/save` | Eine benannte Pipeline speichern (`name`, `description`, `steps[]`) |
| `GET` | `/api/v1/pipeline/list` | Gespeicherte Pipelines auflisten (Admins sehen alle; Benutzer sehen eigene) |
| `GET` | `/api/v1/pipeline/:id` | Eine gespeicherte Pipeline lesen (Eigentümer, Admin oder eine ältere Pipeline ohne Eigentümer) |
| `PUT` | `/api/v1/pipeline/:id` | Name, Beschreibung und Schritte einer Pipeline aktualisieren (Eigentümer oder Admin) |
| `DELETE` | `/api/v1/pipeline/:id` | Löschen (Eigentümer oder Admin) |
| `GET` | `/api/v1/pipeline/tools` | Tool-IDs auflisten, die für Pipeline-Schritte gültig sind, mit Name, Modalität und akzeptierten Eingaben, sofern das Tool Katalogmetadaten hat |

## Fortschrittsverfolgung {#progress-tracking}

Lang laufende Jobs, eingereihte Tools, Batch-Jobs und Pipelines geben Echtzeit-Fortschritt über Server-Sent Events aus. Der Stream erfordert wie jeder andere Endpunkt eine Authentifizierung: Senden Sie ein Sitzungs-Token oder einen API-Schlüssel im `Authorization`-Header (ein Browser kann das Sitzungs-Cookie verwenden). Lesen dürfen ihn nur der Eigentümer des Jobs, Benutzer mit `files:all` sowie bei Feature-Installationsjobs Benutzer mit `features:manage`. Alle anderen erhalten `404`.

```bash
# Connect to the SSE stream (jobId is in the JSON response body from the tool endpoint)
curl -N http://localhost:1349/api/v1/jobs/<jobId>/progress \
  -H "Authorization: Bearer <token>"
```

Ereignisformat:
```
data: {"jobId":"...","type":"single","phase":"processing","stage":"Upscaling","percent":42}
data: {"jobId":"...","type":"single","phase":"complete","percent":100,"result":{"downloadUrl":"/api/v1/download/..."}}
data: {"jobId":"...","type":"batch","status":"processing","completedFiles":2,"totalFiles":5,"failedFiles":0,"errors":[]}
data: {"jobId":"...","type":"batch","status":"failed","completedFiles":0,"totalFiles":5,"failedFiles":5,"errors":[{"filename":"","error":"FFmpeg is not available: Check FFMPEG_PATH"}],"code":"ENGINE_UNAVAILABLE","details":"Check FFMPEG_PATH"}
data: {"jobId":"...","type":"batch","status":"completed","completedFiles":5,"totalFiles":5,"failedFiles":0,"errors":[],"result":{"downloadUrl":"/api/v1/download/...","fileResults":{}}}
```

Wird ein Stapel abgebrochen, nachdem einige Dateien fertig sind, packt der Worker die fertigen Dateien und schließt den Stream mit einem terminalen Frame `status: "completed"`, das das Teil-ZIP als `result` trägt. Derselbe Job liest sich über `GET /api/v1/jobs/:jobId` als `status: "canceled"` zurück. Diese Abweichung ist beabsichtigt: Der Stream verwendet die Completed-Terminologie wieder, damit Clients, die auf ein terminales Ergebnis warten, dennoch herunterladen, was erzeugt wurde, und der Jobs-Endpunkt ist die einzige Stelle, an der sich ein abgebrochener Stapel von einem vollständig durchgelaufenen unterscheiden lässt. Behandeln Sie ein `completed`-Frame als „fertig, laden Sie `result` herunter, falls vorhanden“, nicht als „jede Datei fertig“.

Sie können den Abbruch eines eingereihten oder laufenden Jobs mit `POST /api/v1/jobs/:jobId/cancel` anfordern. Die Antwort ist `{"canceled":true|false}`.

### Job-Status {#job-status}

`GET /api/v1/jobs/:jobId` liefert den gespeicherten Zustand eines Jobs, ohne eine Verbindung offen zu halten. Fragen Sie ihn nach einer `202`-Antwort ab oder greifen Sie darauf zurück, wenn der Stream abbricht. Es gelten dieselben Zugriffsregeln wie für den Fortschritts-Stream.

On a restricted no-login instance, job history (`GET /api/v1/jobs`), job status, cancellation, restore, input download, and the progress stream (`GET /api/v1/jobs/:jobId/progress`) return `403` with code `JOB_CONTROL_DISABLED`. A `202` answer carries a per-job token in its `progressUrl`; following that URL keeps the visitor's own run streaming without sharing another visitor's job. The output download (`GET /api/v1/download/:jobId/:filename`) stays open by its unguessable job id.

```bash
curl http://localhost:1349/api/v1/jobs/<jobId> \
  -H "Authorization: Bearer <token>"
# Returns: {"jobId":"...","status":"completed","createdAt":"...","progress":{"percent":100},"result":{"downloadUrl":"/api/v1/download/..."},"progressUrl":"/api/v1/jobs/.../progress"}
```

`status` ist einer der Werte `queued`, `processing`, `completed`, `failed` oder `canceled`. Ein fehlgeschlagener Job enthält `error.message` und, falls vorhanden, `error.code`. Ein abgebrochener Job kann trotzdem ein teilweises `result` enthalten, etwa ein ZIP der fertigen Dateien, lesen Sie `result` also immer, wenn es vorhanden ist. Der Fortschritts-Stream meldet denselben Job als `status: "completed"` mit demselben `result` (siehe [Fortschrittsverfolgung](#progress-tracking)); lesen Sie `status` daher hier und nicht aus dem Stream, wenn Sie wissen müssen, ob der Stapel abgebrochen wurde.

## Unterschriftenübergabe {#signature-handoff}

Das Tool `sign-pdf` kann eine Signatur von einem Telefon entgegennehmen. Erstellen Sie eine Übergabesitzung für den Signierauftrag, rendern Sie `/sign/<token>` als QR-Code und führen Sie eine Abfrage durch, bis das Telefon ein PNG hochlädt. Die Desktop-Routen benötigen das Sitzungstoken; Die beiden öffentlichen Routen nehmen nur das Handoff-Token entgegen.

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `POST` | `/api/v1/tools/pdf/sign-pdf/handoff` | Auth | Erstellen Sie eine Sitzung aus einem `jobId`. Gibt die Sitzungs-ID, das Token, den mobilen Pfad und den Ablauf mit `201` zurück. |
| `GET` | `/api/v1/tools/pdf/sign-pdf/handoff/:sessionId?jobId=...` | Auth | Überprüfen Sie die Sitzung. Gibt einen pending-Status oder ready mit der Signatur zurück. Nur der Ersteller, der denselben Job überprüft, kann ihn lesen. |
| `GET` | `/api/v1/sign-pdf-handoff/:token` | Öffentlich | Das Telefon prüft den Link. Gibt den Status pending oder used und den Ablauf zurück. |
| `POST` | `/api/v1/sign-pdf-handoff/:token/signature` | Öffentlich | Laden Sie eine PNG-Signatur hoch, bis zu 1 MB. Gibt `{"ok":true}` zurück. |

Der Token ist die gesamte Fähigkeit, die das Telefon erhält. Es ist einmal gültig, läuft nach fünf Minuten ab und erreicht kein Dokument, keine Auftragszeile oder Benutzerdaten. Ein Link akzeptiert einen Upload; Die erste Abfrage, die die Signatur findet, verbraucht sie. `404` bedeutet, dass der Link nie existiert hat, `409` bedeutet, dass er bereits verwendet wurde und `410` bedeutet, dass er abgelaufen ist. Ein Nicht-PNG-Upload erhält `415`, ein fehlendes oder ungültiges Bild erhält `400` und ein Upload über 1 MB erhält `413`. Für diese Routen gibt es kein Tariflimit pro Route. Der globale Limiter gilt weiterhin.

```bash
# Desktop: create the session, then poll it
curl -X POST http://localhost:1349/api/v1/tools/pdf/sign-pdf/handoff \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"jobId":"<signing-job-id>"}'

curl "http://localhost:1349/api/v1/tools/pdf/sign-pdf/handoff/<sessionId>?jobId=<signing-job-id>" \
  -H "Authorization: Bearer <token>"

# Phone: upload the captured signature to the public link
curl -X POST http://localhost:1349/api/v1/sign-pdf-handoff/<token>/signature \
  -F "file=@signature.png"
```


## PDF Editor {#pdf-editor}

Der [PDF Editor](/de/guide/pdf-editor) arbeitet mit einem Bearbeitungsdokument: einem JSON-Objekt, das die Seitenreihenfolge und jede Änderung auflistet. Der Server wendet es auf die PDF an und gibt das Ergebnis zurück. Sie können dieselben Routen nutzen wie der Web-Editor. Jede Route braucht dieselbe Authentifizierung wie die anderen Tools und liegt unter `/api/v1/tools/pdf/edit-pdf`.

Für eine einmalige Bearbeitung ohne Bilder, eingefügte PDFs oder Zertifikate überspringen Sie die Sitzung und senden `file` und `ops` in einer Anfrage an `POST /api/v1/tools/pdf/edit-pdf`.

### Sitzungsablauf {#pdf-editor-session-flow}

Die folgenden Pfade sind relativ zu `/api/v1/tools/pdf/edit-pdf`.

| Methode | Pfad | Beschreibung |
|--------|------|-------------|
| `POST` | `/session` | Multipart `file`, optional `password` und `fileId` (eine Bibliotheksdatei). Gibt `{"sessionId", "inspect"}` zurück, mit Seiten, Textabschnitten, Anmerkungen, Formularfeldern und Gliederung des Dokuments für die ersten Seiten. Eine große Datei liefert `202` mit einer `jobId`; lesen Sie denselben Body unter `/session/:id/inspect-result/:jobId`, sobald der Job fertig ist. |
| `GET` | `/session/:id/inspect?from=0&to=19` | Seitendetails für einen nullbasierten Bereich, höchstens 20 Seiten pro Aufruf. |
| `POST` | `/session/:id/assets` | Multipart mit `kind` zuerst, dann `file`. `kind` ist `image`, `pdf` (einzufügende Seiten), `cert` (eine `.p12` oder `.pfx`, höchstens 100 KB) oder `attachment`. Gibt `{"assetId"}` zurück; eine `pdf` liefert zusätzlich ihr `inspect`. Verweisen Sie im Bearbeitungsdokument auf die ID. |
| `GET` | `/session/:id/signatures` | Digitale Signaturen, die bereits in der Datei sind: Unterzeichner, Zeit, `intact`, `modifiedAfter`, `coversWholeDocument`. `trusted` ist immer `false`; es wird nichts online geprüft. |
| `POST` | `/session/:id/ocr` | JSON `{"language":"eng"}`. Führt OCR aus, ersetzt die PDF der Sitzung durch das durchsuchbare Ergebnis und gibt `{"ocr", "inspect"}` zurück. |
| `GET` | `/session/:id/source` | Die aktuelle PDF der Sitzung (entschlüsselt, wenn Sie das Passwort angegeben haben). |
| `GET` | `/fonts/:fontId/:style` | Eine mitgelieferte Editor-Schriftdatei. |
| `POST` | `/` | Speichern: `sessionId` (oder `file` und `password`), `ops` und optional `clientJobId`, `fileId` und `saveMode`. Gibt die übliche Tool-Nutzlast plus `warnings`, `replaceSkipped` und `readOnlyFilled` zurück; ein längerer Speichervorgang liefert `202`, und dieselben Felder kommen im `result` der Job-Fertigmeldung an. |
| `DELETE` | `/session/:id` | Beendet die Sitzung und entfernt ihre Dateien. |

Sitzungen gehören dem Benutzer, der sie erstellt hat, und laufen nach `PDF_EDITOR_SESSION_TTL_HOURS` Inaktivität ab. Aufrufe für Sitzung, Inspect, OCR und Signaturen zählen auf `MAX_AI_JOBS_PER_USER`, führen Sie sie also nacheinander aus. Welche Antworten die Routen bei einem Fehler liefern, steht unter [PDF-Editor-Fehlercodes](/de/api/errors#pdf-editor-codes).

```bash
# 1. Open a session
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf/session \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf"
# {"sessionId":"<id>","inspect":{...}}

# 2. Save edits
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "sessionId=<id>" \
  -F "ops=<edit.json"

# 3. Close the session
curl -X DELETE http://localhost:1349/api/v1/tools/pdf/edit-pdf/session/<id> \
  -H "Authorization: Bearer si_your-api-key"
```

### Das Bearbeitungsdokument {#pdf-editor-ops}

Der Server validiert `ops` gegen das Schema in `packages/shared/src/pdf-editor/ops.ts` (`editDocumentSchema`) und antwortet mit `400`, dem Code `INVALID_OPS` und einem `details`-String, der die ersten Probleme nennt. Optionale Felder übernehmen ihre Standardwerte.

| Feld | Inhalt |
|-------|----------|
| `version` | Immer `1`. |
| `pages` | Die Ausgabeseitenliste in Reihenfolge. Jeder Eintrag hat eine eindeutige `id` und ein `rotate` von `0`, `90`, `180` oder `270` und ist einer von: `{"kind":"source","source":"base","index":N}` (Seite N, nullbasiert, der PDF der Sitzung, oder `source` auf die Asset-ID einer eingefügten PDF gesetzt), `{"kind":"blank","width","height"}` (in Punkt) oder `{"kind":"image","assetId","width","height"}`. Eine optionale `cropBox` legt einen Zuschnitt fest. Eine Quellseite, die in der Liste fehlt, wird gelöscht. |
| `objects` | Alles Hinzugefügte oder Geänderte. Jedes hat eine eindeutige `id`, eine `pageId` aus `pages` und einen `type`. |
| `document` | `formValues` (nach Feldname), `deleteFields`, `redactSearch`, `replaceAll`, `bookmarks`, `metadata`, `pageLabels`, `headerFooter`, `bates`, `watermark` und `attachments`. |
| `export` | `flatten`, `scrubMetadata`, `linearize`, `encrypt` (Passwörter und Berechtigungen) und `digitalSignature` (ein `cert`-Asset, sein Passwort, ein Feld sowie optional Grund, Ort und Kontakt). |

Die Geometrie wird in PDF-Punkten im ungedrehten Seitenraum angegeben, mit dem Ursprung oben links. Farben sind `#rrggbb`. Die `inspect`-Antwort liefert die Textabschnitte, Rahmen und Xrefs, auf denen Sie aufbauen.

Werte für `type` bei Objekten:

| `type` | Zweck |
|--------|---------|
| `textEdit` | Einen vorhandenen Textabschnitt ersetzen: `bbox`, `origin`, `dir`, `originalText`, `text`, `font`, `originalFont`, `size`, `color`. |
| `textBox` | Neuer Text: `rect`, `text`, `font`, `size`, `color`, dazu Ausrichtung, Hintergrund, Rahmen, Drehung und Deckkraft. `mode` ist `content` oder `annotation`. |
| `image` | Ein platziertes Bild: `rect`, `assetId`, Drehung, Deckkraft, Zuschnitt. |
| `whiteout` | Ein gefülltes Rechteck. Es deckt Inhalt ab, ohne ihn zu entfernen. |
| `link` | Ein anklickbares `rect` mit einer `url` (`http`, `https`, `mailto`) oder einem `page`-Ziel. |
| `markup` | `highlight`, `underline`, `strikeout` oder `squiggly` über `quads`. |
| `note`, `ink`, `shape`, `stamp`, `measure` | Native Anmerkungen: Haftnotiz, Freihandstriche, Formen (rect, ellipse, line, arrow, polyline, polygon, cloud), Stempel und Messungen. Anmerkungen haben ein optionales `meta` mit Kommentartext, Antworten und Prüfstatus. |
| `redaction` | Dauerhaftes Entfernen unter `rects`, mit `fill` und optional `overlayText`. |
| `formField` | Ein neues oder ersetztes Formularfeld: Text, Kontrollkästchen, Radio, Combo, Liste, Signatur oder Schaltfläche. |
| `annotPatch`, `annotDelete`, `widgetDelete` | Eine vorhandene Anmerkung oder ein Widget per `xref` ändern oder löschen. |

Schriftarten werden über `family` gewählt: eine Katalog-ID wie `noto-sans`, `noto-serif`, `noto-sans-mono`, `helvetica`, `times` oder `courier`, eine CJK- oder Schriftsystem-Familie oder `original`, um die eingebettete Schriftart eines Textabschnitts weiterzuverwenden, wenn sie den Text abdeckt. Für Seiten, Objekte, die Größe des Bearbeitungsdokuments und hinzugefügte Dateien gelten Limits; siehe die `PDF_EDITOR_*`-Variablen in der [Konfiguration](/de/guide/configuration#processing-limits).

Dieses Dokument fügt auf Seite 1 ein Textfeld hinzu, hebt eine Zeile hervor, schwärzt ein Rechteck und füllt ein Formularfeld:

```json
{
  "version": 1,
  "pages": [{ "id": "p1", "kind": "source", "source": "base", "index": 0, "rotate": 0 }],
  "objects": [
    {
      "id": "t1",
      "pageId": "p1",
      "type": "textBox",
      "rect": { "x0": 72, "y0": 72, "x1": 300, "y1": 100 },
      "text": "Reviewed",
      "font": { "family": "noto-sans" },
      "size": 14,
      "color": "#1f2937"
    },
    {
      "id": "h1",
      "pageId": "p1",
      "type": "markup",
      "subtype": "highlight",
      "quads": [[{ "x": 72, "y": 200 }, { "x": 300, "y": 200 }, { "x": 72, "y": 214 }, { "x": 300, "y": 214 }]],
      "color": "#ffd400",
      "opacity": 0.5
    },
    {
      "id": "r1",
      "pageId": "p1",
      "type": "redaction",
      "rects": [{ "x0": 72, "y0": 300, "x1": 240, "y1": 320 }]
    }
  ],
  "document": { "formValues": { "fullName": "Ada Lovelace" } },
  "export": { "scrubMetadata": true }
}
```

Speicherergebnisse können `warnings` enthalten: Objekte mit einem `code` (zum Beispiel `FONT_FALLBACK`, `TEXT_OVERFLOW`, `SIGNATURE_INVALIDATED`, `REDACT_NO_MATCH`), der betroffenen `objectId` und einer Meldung. Eine Warnung lässt das Speichern nicht scheitern. `replaceSkipped` zählt Suchen-und-Ersetzen-Treffer, die über unterschiedlich formatierten Text hinweg liefen, und `readOnlyFilled` nennt schreibgeschützte Felder, die trotzdem ausgefüllt wurden.

## Dateibibliothek {#file-library}

Dauerhafte Dateispeicherung mit Versionsverlauf.

| Methode | Pfad | Beschreibung |
|--------|------|-------------|
| `POST` | `/api/v1/upload` | Dateien in den Arbeitsbereich hochladen (temporäre Verarbeitung) |
| `POST` | `/api/v1/files/upload` | Dateien in die dauerhafte Dateibibliothek hochladen |
| `POST` | `/api/v1/files/save-result` | Ein Tool-Verarbeitungsergebnis als neue Dateiversion speichern |
| `GET` | `/api/v1/files` | Gespeicherte Dateien auflisten (paginiert, mit Suche) |
| `GET` | `/api/v1/files/:id` | Dateimetadaten + Versionskette abrufen |
| `GET` | `/api/v1/files/:id/download` | Datei herunterladen |
| `GET` | `/api/v1/files/:id/thumbnail` | 300px-JPEG-Thumbnail abrufen |
| `DELETE` | `/api/v1/files` | Dateien und ihre Versionsketten massenhaft löschen (Body: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/download` | Mehrere Dateien als eine ZIP-Datei herunterladen (Body: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/restore` | Gelöschte Dateien und ihre Versionsketten innerhalb einer Stunde nach dem Löschen wiederherstellen (Body: `{ ids: [...] }`) |
| `POST` | `/api/v1/fetch-urls` | Remote-URLs in den Arbeitsbereich abrufen für URL-basierte Importe |
| `POST` | `/api/v1/preview` | Eine browserkompatible WebP-Vorschau erzeugen (für HEIC/HEIF/RAW-Formate) |
| `GET` | `/api/v1/files/:id/preview` | Eine zwischengespeicherte oder erzeugte browserkompatible Vorschau für eine gespeicherte PDF-, Office-Dokument-, Video- oder Audiodatei streamen |
| `POST` | `/api/v1/preview/generate` | Eine On-Demand-MP4- oder -MP3-Vorschau für eine hochgeladene Mediendatei erzeugen, ohne sie zuerst zu speichern |
| `GET` | `/api/v1/download/:jobId/:filename` | Eine verarbeitete Datei aus einem Arbeitsbereich herunterladen |

Um ein Tool-Ergebnis automatisch in der Bibliothek zu speichern, fügen Sie `fileId` als multipart-Formularfeld hinzu, das auf eine vorhandene Bibliotheksdatei verweist. Das verarbeitete Ergebnis wird als neue Version gespeichert.

## Ergebnisfreigabe {#result-sharing}

Ein fertiges Tool-Ergebnis kann über einen öffentlichen Link geteilt werden. Der Link öffnet die Seite `/s/<token>`, die keine App-Shell hat und kein Konto benötigt: Das Token in der URL ist die einzige Anmeldeinformation. Token sind 43-stellige Base64-URL-Werte, die einmal bei der Erstellung zurückgegeben und als SHA-256-Digests gespeichert werden, sodass ein Datenbank-Lesevorgang einen Link nicht wiedergeben kann.

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `POST` | `/api/v1/result-shares` | Auth | Erstellen Sie einen Link für eine fertige Ausgabe, die dem Aufrufer gehört. Körper `{jobId,filename,expiresIn,password?}`; `201` gibt `{id,token,path,expiresAt,passwordProtected,clamped}` zurück |
| `DELETE` | `/api/v1/result-shares/:id` | Auth | Einen Link widerrufen. Ein widerrufener Link wird sofort nicht mehr aufgelöst |
| `GET` | `/api/v1/shares/:token` | Öffentlich | Metadaten auflösen oder `{requiresPassword,expiresAt}`, bis der Link entsperrt ist |
| `POST` | `/api/v1/shares/:token/unlock` | Öffentlich | Überprüfen Sie das Passwort und legen Sie eine stündliche Browsergewährung fest |
| `GET` | `/api/v1/shares/:token/content` | Öffentlich | Stream-Bytes für die Vorschau. Rasterbilder inline, andere Typen erzwungen als Anhang |
| `GET` | `/api/v1/shares/:token/download` | Öffentlich | Streamen Sie Bytes als Anhang |

`expiresIn` ist `1h`, `24h` oder `7d`. Der Ablauf dauert nie länger als die Aufbewahrungsfrist des Ergebnisses, und `clamped: true` gibt an, dass die Frist sie verkürzt hat. Das optionale Passwort ist 4 bis 128 Zeichen lang. Fünf falsche Versuche sperren den Link für fünfzehn Minuten und antworten auf `429` mit `Retry-After`; Ein korrektes Passwort legt einen stündlichen Zuschuss fest, der durch den Ablauf des Links begrenzt ist.

Create antwortet mit `404`, wenn der Auftrag, die Ausgabe oder die verbleibende Aufbewahrung nicht mehr vorhanden ist, und mit `403`, wenn die Freigabe deaktiviert ist. Dies geschieht bei einer Instanz, bei der jeder Besucher derselbe eingeschränkte anonyme Benutzer ist (#778), und bei optionalen Auth-Instanzen, bis sich jemand anmeldet (#132). Unbekannte, widerrufene, abgelaufene und gelöschte Links antworten alle mit `404`, niemals einem anderen Status, der bestätigen würde, dass ein Token vorhanden ist. Ein passwortgeschützter Link antwortet mit `401` aus dem Inhalt und lädt Routen herunter, bis `unlock` erfolgreich ist. `unlock` antwortet mit `401` für ein falsches Passwort, `400` für einen fehlerhaften Text und `404` für einen toten Link. Revoke antwortet mit `404` für einen fehlenden oder fremden Link.

Die Metadaten-, Inhalts- und Download-Routen senden `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` und `X-Robots-Tag: noindex, nofollow`. Die Seite `/s/<token>` legt auch die Meta-Tags `robots` und `referrer` fest. Es ist kein Ratenlimit pro Route festgelegt, daher gilt der globale Limiter.


## API-Schlüssel-Verwaltung {#api-key-management}

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `POST` | `/api/v1/api-keys` | Auth | Neuen Schlüssel generieren - einmal angezeigt |
| `GET` | `/api/v1/api-keys` | Auth | Schlüssel auflisten (Name, id, lastUsedAt - nicht der Rohschlüssel) |
| `DELETE` | `/api/v1/api-keys/:id` | Auth | Schlüssel löschen |

## Teams {#teams}

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `GET` | `/api/v1/teams` | Admin (`teams:manage`) | Teams auflisten |
| `POST` | `/api/v1/teams` | Admin (`teams:manage`) | Team erstellen |
| `PUT` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Team aktualisieren (mindestens ein Feld erforderlich) |
| `DELETE` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Team löschen (Standard-Team oder Teams mit Mitgliedern können nicht gelöscht werden) |

## Einstellungen {#settings}

Die Laufzeitkonfiguration verwendet eine geschlossene Menge erkannter Schlüssel. Zum Lesen ist `settings:read` und zum Schreiben `settings:write` erforderlich; Sicherheits- und Compliance-Schlüssel erfordern zusätzlich `security:manage` bzw. `compliance:manage`. Geheime Einstellungen erfordern die vollständige Administratorberechtigung, während Zugangsdaten und Zustände, die von dedizierten Endpunkten verwaltet werden, hier schreibgeschützt sind. Massenaktualisierungen werden vollständig validiert, bevor ein Wert geschrieben wird.

| Methode | Pfad | Beschreibung |
|--------|------|-------------|
| `GET` | `/api/v1/settings` | Alle Einstellungen abrufen |
| `PUT` | `/api/v1/settings` | Einstellungen massenhaft aktualisieren (JSON-Body mit Schlüssel-Wert-Paaren) |
| `GET` | `/api/v1/settings/:key` | Eine bestimmte Einstellung nach Schlüssel abrufen |

Beispielschlüssel: `disabledTools` (JSON-Array von Tool-IDs), `enableExperimentalTools` (boolescher Wert), `loginAttemptLimit` (Sicherheitsrichtlinie) und `auditRetentionDays` (Compliance-Richtlinie). Unbekannte Schlüssel werden abgelehnt.

## Einstellungen (Preferences) {#preferences}

Benutzerspezifische Einstellungen sind von den Instanzeinstellungen getrennt. Jeder authentifizierte Benutzer kann seine eigene Einstellungs-Map lesen und aktualisieren.

| Methode | Pfad | Beschreibung |
|--------|------|-------------|
| `GET` | `/api/v1/preferences` | Die Einstellungen des aktuellen Benutzers als `{ "preferences": { ... } }` abrufen |
| `PUT` | `/api/v1/preferences` | Einen oder mehrere Einstellungsschlüssel für den aktuellen Benutzer per Upsert setzen |

## Gespeicherte Werkzeugvoreinstellungen {#saved-tool-presets}

Eine Voreinstellung ist ein benanntes Einstellungsobjekt für ein Tool mit einem Gültigkeitsbereich wie die Dateibibliothek: Benutzer können ihre eigenen Zeilen sehen und ändern, und `files:all` erreicht jeden Besitzer. Eine Tool-Seite speichert die vorhandenen Einstellungen und lädt sie wieder in dasselbe Formular, sodass `settings` dasselbe JSON-Objekt ist, das die Tool-Anfrage akzeptiert. Die Größe ist auf 16 KB begrenzt.

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `GET` | `/api/v1/tool-presets?toolId=<id>` | Auth | Listen Sie die Voreinstellungen des Benutzers für ein Werkzeug auf, die neuesten zuerst |
| `POST` | `/api/v1/tool-presets` | Auth | Speichern Sie `{toolId,name,settings}` und geben Sie `{preset}` mit `201` zurück |
| `PATCH` | `/api/v1/tool-presets/:id` | Auth | Benennen Sie die Voreinstellung um, ersetzen Sie ihre Einstellungen oder beides |
| `DELETE` | `/api/v1/tool-presets/:id` | Auth | Eine Voreinstellung löschen und `{ok:true}` zurückgeben |

Namen sind pro Benutzer und Tool eindeutig; ein Duplikat antwortet `409` mit `CONFLICT`. Eine fehlende, fremde oder bereits gelöschte Voreinstellung antwortet `404` mit `NOT_FOUND`, niemals `403`. Die Validierung lehnt eine unbekannte Tool-ID, einen leeren oder mehr als 80 Zeichen langen Namen und eine Nicht-Objekt- oder mehr als 16 KB große Einstellungsnutzlast mit `400` und `VALIDATION_ERROR` ab. Diese Routen verwenden den globalen Limiter und legen kein Limit pro Route fest.


## Rollen {#roles}

Benutzerdefinierte Rollenverwaltung mit granularen Berechtigungen.

Das Erstellen und Ändern von Rollen unterliegt der Berechtigungsbegrenzung: Die vorgeschlagene oder aktuelle Rolle darf dem Akteur im Rang nicht übergeordnet sein, dessen effektive Berechtigungen nicht überschreiten und dessen Tool-Bereich nicht erweitern. API-Schlüsselbereiche werden bei dieser Prüfung berücksichtigt. Das Löschen einer benutzerdefinierten Rolle erfordert außerdem die Berechtigung zum Zuweisen der integrierten Fallback-Rolle `user` für deren Mitglieder.

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `GET` | `/api/v1/roles` | Admin (`audit:read`) | Alle Rollen mit Benutzeranzahl auflisten |
| `POST` | `/api/v1/roles` | Admin (`security:manage`) | Eine benutzerdefinierte Rolle erstellen (`name`, `description`, `permissions`) |
| `PUT` | `/api/v1/roles/:id` | Admin (`security:manage`) | Eine benutzerdefinierte Rolle aktualisieren (integrierte Rollen können nicht geändert werden) |
| `DELETE` | `/api/v1/roles/:id` | Admin (`security:manage`) | Eine benutzerdefinierte Rolle löschen (integrierte Rollen können nicht gelöscht werden; betroffene Benutzer fallen auf die Rolle `user` zurück) |

Verfügbare Berechtigungen (17): `tools:use`, `files:own`, `files:all`, `apikeys:own`, `apikeys:all`, `pipelines:own`, `pipelines:all`, `settings:read`, `settings:write`, `users:manage`, `teams:manage`, `features:manage`, `system:health`, `audit:read`, `compliance:manage`, `webhooks:manage`, `security:manage`.

## Audit-Log {#audit-log}

Nur für Admins verfügbarer Endpunkt zur Überprüfung sicherheitsrelevanter Aktionen.

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `GET` | `/api/v1/audit-log` | Admin (`audit:read`) | Paginiertes Audit-Log mit optionalen Filtern |

Abfrageparameter:

| Parameter | Beschreibung |
|-----------|-------------|
| `page` | Seitennummer (Standard: 1) |
| `limit` | Einträge pro Seite (Standard: 50, max.: 100) |
| `action` | Nach Aktionstyp filtern (z.B. `ROLE_CREATED`, `ROLE_DELETED`) |
| `ip` | Nach Quell-IP-Adresse filtern |
| `from` | Einträge nach diesem ISO-8601-Datum filtern |
| `to` | Einträge vor diesem ISO-8601-Datum filtern |

## Analytics {#analytics}

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `GET` | `/api/v1/config/analytics` | Öffentlich | Die effektive Analytics-Konfiguration abrufen (PostHog-Schlüssel, Sentry-DSN, Abtastrate). Schlüssel, DSN und Instanz-ID sind leer, wenn Analytics deaktiviert ist, entweder durch das Kompilierzeit-Baking oder die Instanzeinstellung `analyticsEnabled`. |
| `POST` | `/api/v1/feedback` | Auth | Explizites Benutzer-Feedback an das konfigurierte PostHog-Projekt als `feedback_submitted` übermitteln. Die Route beachtet das Analytics-Gate, begrenzt die Übermittlungsrate, entfernt Kontaktfelder, sofern `contactOk` nicht true ist, und akzeptiert niemals Dateiinhalte, Dateinamen, Upload-Pfade oder rohen privaten Fehlertext. Wenn Analytics deaktiviert ist, gibt sie `{ "ok": true, "accepted": false }` zurück. |
| `PUT` | `/api/v1/settings` | Admin (`settings:write`) | Den instanzweiten Opt-out setzen. Senden Sie einen JSON-Body `{ "analyticsEnabled": "false" }`, um Analytics für alle zu deaktivieren, oder `"true"`, um es wieder zu aktivieren. |

## Features / KI-Bundles {#features-ai-bundles}

KI-Feature-Bundles verwalten (KI-Modellpakete in der Docker-Umgebung installieren/deinstallieren). Bevorzugen Sie den Tool-Level-Installationsendpunkt, wenn Sie ein Tool aus benutzerdefinierter Automatisierung aktivieren: Einige KI-Tools benötigen mehr als ein gemeinsames Bundle, und dieser Endpunkt überspringt bereits installierte Bundles und reiht nur die fehlenden ein.

OCR ist eine optionale Erweiterung und keine feste Abhängigkeit. Seine `fast` Tesseract-Stufe funktioniert ohne Packung; `POST /api/v1/admin/features/ocr/install` installiert das signierte RapidOCR-Paket für `balanced` und `best` auf Linux amd64 oder arm64. Die genaue OCR-Laufzeit verwendet CPU auf reinen CPU- und NVIDIA-Hosts und erfordert mindestens 4 GiB effektiven Speicher (das konfigurierte Container-cgroup-Limit, andernfalls Hostspeicher). SnapOtter meldet `requiredMemoryBytes`, `effectiveMemoryBytes` und einen `insufficient-memory`-Kompatibilitätsgrund und lehnt eine inkompatible Installation vor dem Download ab. Dieser Speicherbedarf gilt nicht für `fast`. Das Paket muss je nach Ziel zwischen 208 und 234 MiB heruntergeladen und zwischen 409 und 488 MiB installiert werden. Der signierte Index bindet die genauen Größen, die während der Installation erzwungen werden.

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `GET` | `/api/v1/features` | Auth | Alle Feature-Bundles und ihren Installationsstatus auflisten |
| `POST` | `/api/v1/admin/features/:bundleId/install` | Admin (`features:manage`) | Ein Feature-Bundle installieren (asynchron, gibt `jobId` zur Fortschrittsverfolgung zurück) |
| `POST` | `/api/v1/admin/tools/:toolId/features/install` | Admin (`features:manage`) | Jedes von einem Tool benötigte Bundle installieren; gibt den Status queued/skipped pro Bundle zurück |
| `POST` | `/api/v1/admin/features/:bundleId/uninstall` | Admin (`features:manage`) | Ein Feature-Bundle deinstallieren und Modelldateien bereinigen |
| `GET` | `/api/v1/admin/features/disk-usage` | Admin (`features:manage`) | Den gesamten Speicherplatzverbrauch der KI-Modelle abrufen |
| `POST` | `/api/v1/admin/features/import` | Admin (`features:manage`) | Importieren Sie ein Legacy-KI-Bundle (`file`) oder eine signierte Offline-OCR-Version (`index` plus `archive`). |

Ein Air-Gap-OCR-Import muss das signierte `ocr-runtime-index.json` der Version und das passende Plattformarchiv enthalten. SnapOtter wendet dieselben Ed25519-Signatur-, Artefakt-Hash-, Kompatibilitäts-, Extraktions- und Rauchtestprüfungen an, die auch bei der Online-Installation verwendet werden:

```bash
curl -X POST http://localhost:1349/api/v1/admin/features/import \
  -H "Authorization: Bearer <admin-token>" \
  -F "index=@ocr-runtime-index.json" \
  -F "archive=@ocr-linux-amd64-cpu-py312.tar.gz"
```

Verwenden Sie das `linux-arm64-cpu-py312`-Archiv auf arm64. Ein signiertes Artefakt für ein anderes Ziel wird abgelehnt und nicht installiert.

## Admin-Operationen {#admin-operations}

Operative Endpunkte für Observability, Support, Nutzungsberichte und Backup-Status.

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `GET` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Das aktuelle Laufzeit-Log-Level lesen |
| `POST` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Das Laufzeit-Log-Level ändern (`fatal`, `error`, `warn`, `info`, `debug`, `trace` oder `silent`) |
| `GET` | `/api/v1/metrics` | Admin (`system:health`) | Prometheus-Metriken im Textformat |
| `GET` | `/api/v1/admin/support-bundle` | Admin (`system:health`) | Ein redigiertes diagnostisches Support-Bundle-ZIP herunterladen |
| `GET` | `/api/v1/admin/usage` | Admin (`audit:read`) | Daten des Nutzungs-Dashboards, mit optionalem Abfrageparameter `days` |
| `GET` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Metadaten und Aktualitätsstatus des letzten Backups lesen |
| `POST` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Ein abgeschlossenes Backup erfassen (`type`, optional `sizeBytes`, optional `notes`) |

## Enterprise-APIs {#enterprise-apis}

Diese Routen sind durch das zugehörige Enterprise-Feature lizenzgesteuert. Sie erfordern weiterhin die aufgeführte SnapOtter-Berechtigung.

**Vollständiger integrierter Admin** bedeutet, dass der authentifizierte Akteur die Rolle `admin` und den vollständigen effektiven Satz von Admin-Berechtigungen besitzt. Ein API-Schlüsselbereich, der auch nur eine Admin-Berechtigung auslässt, erfüllt die Anforderungen nicht.

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `GET` | `/api/v1/enterprise/audit/export` | Admin (`audit:read`) | Audit-Einträge als JSON oder CSV mit Filtern exportieren |
| `GET` | `/api/v1/enterprise/config/export` | Vollständiger integrierter Admin | Redigierte Instanzkonfiguration, benutzerdefinierte Rollen und Teams exportieren |
| `POST` | `/api/v1/enterprise/config/import` | Vollständiger integrierter Admin | Konfiguration importieren, mit optionalem Probelauf |
| `GET` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Konfigurierte CIDR-Erlaubnisliste lesen |
| `PUT` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | CIDR-Erlaubnisliste mit Selbstsperrungs-Prävention aktualisieren |
| `GET` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Legal Holds für Benutzer und Teams auflisten |
| `PUT` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Einen Legal Hold auf einen Benutzer oder ein Team anwenden oder aufheben |
| `POST` | `/api/v1/enterprise/scim/token` | Vollständiger integrierter Admin | Ein SCIM-Bearer-Token generieren, einmal zurückgegeben |
| `DELETE` | `/api/v1/enterprise/scim/token` | Vollständiger integrierter Admin | Das aktuelle SCIM-Bearer-Token widerrufen |
| `GET` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | SIEM-Weiterleitungskonfiguration lesen |
| `PUT` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | SIEM-Weiterleitungskonfiguration aktualisieren |
| `GET` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Webhook-Ziele auflisten |
| `POST` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Ein Webhook-Ziel erstellen |
| `PUT` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Ein Webhook-Ziel aktualisieren |
| `DELETE` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Ein Webhook-Ziel löschen |
| `POST` | `/api/v1/enterprise/webhooks/:index/test` | Admin (`webhooks:manage`) | Eine Test-Webhook-Nutzlast senden |
| `POST` | `/api/v1/enterprise/users/:id/export` | Admin (`compliance:manage`) | Einen GDPR-Benutzerexport-Job starten |
| `GET` | `/api/v1/enterprise/users/:id/export/:jobId` | Admin (`compliance:manage`) | GDPR-Exportstatus und Download-URL lesen |
| `DELETE` | `/api/v1/enterprise/users/:id/purge` | Admin (`compliance:manage`; Zielberechtigung) | Die Daten eines Benutzers nach Bestätigung dauerhaft löschen |
| `DELETE` | `/api/v1/enterprise/teams/:id/purge` | Admin (`compliance:manage`; Berechtigung für alle Mitglieder) | Die Daten eines Teams nach Bestätigung dauerhaft löschen |
| `GET` | `/api/v1/admin/version` | Admin (`system:health`) | App-, Build-, Node- und Schema-Versionsmetadaten lesen |
| `GET` | `/api/v1/admin/migrations/pending` | Admin (`system:health`) | Verpackte Migrationen mit angewendeten Migrationen vergleichen |
| `GET` | `/api/v1/admin/upgrade-check` | Admin (`system:health`) | Upgrade-Bereitschaftsprüfungen ausführen |

### SCIM 2.0 {#scim-2-0}

SCIM-Discovery-Endpunkte sind öffentlich. Benutzer- und Gruppenendpunkte erfordern das oben generierte SCIM-Bearer-Token. Ältere, nicht versionierte Token sind ungültig und müssen von einem vollständigen integrierten Admin als `so_scim_v2_...`-Token neu ausgestellt werden.

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `GET` | `/api/v1/scim/v2/ServiceProviderConfig` | Öffentlich | SCIM-Server-Fähigkeiten |
| `GET` | `/api/v1/scim/v2/Schemas` | Öffentlich | SCIM-Schema-Discovery |
| `GET` | `/api/v1/scim/v2/ResourceTypes` | Öffentlich | SCIM-Ressourcentyp-Discovery |
| `GET` | `/api/v1/scim/v2/Users` | SCIM-Token | Benutzer auflisten, mit optionalem SCIM-Filter |
| `POST` | `/api/v1/scim/v2/Users` | SCIM-Token | Einen Benutzer erstellen |
| `GET` | `/api/v1/scim/v2/Users/:id` | SCIM-Token | Einen Benutzer abrufen |
| `PUT` | `/api/v1/scim/v2/Users/:id` | SCIM-Token | Einen Benutzer ersetzen |
| `DELETE` | `/api/v1/scim/v2/Users/:id` | SCIM-Token | Einen Benutzer soft deaktivieren |
| `GET` | `/api/v1/scim/v2/Groups` | SCIM-Token | Teams als SCIM-Gruppen auflisten |
| `POST` | `/api/v1/scim/v2/Groups` | SCIM-Token | Ein Team erstellen |
| `GET` | `/api/v1/scim/v2/Groups/:id` | SCIM-Token | Ein Team abrufen |
| `PUT` | `/api/v1/scim/v2/Groups/:id` | SCIM-Token | Ein Team und die Gruppenmitgliedschaft ersetzen |
| `DELETE` | `/api/v1/scim/v2/Groups/:id` | SCIM-Token | Ein Team löschen |

## Meme-Vorlagen {#meme-templates}

Unterstützende API für das Meme-Generator-Tool.

| Methode | Pfad | Zugriff | Beschreibung |
|--------|------|--------|-------------|
| `GET` | `/api/v1/meme-templates` | Auth | Alle verfügbaren Meme-Vorlagen mit Textfeld-Positionen auflisten |
| `GET` | `/api/v1/meme-templates/full/:filename` | Auth | Vollständiges Vorlagenbild bereitstellen |
| `GET` | `/api/v1/meme-templates/thumbs/:filename` | Auth | Vorlagen-Thumbnail bereitstellen |
| `GET` | `/api/v1/meme-templates/fonts/:filename` | Auth | Schriftdatei für das Rendering von Meme-Text bereitstellen |

## Fehlerantworten {#error-responses}

Alle Fehler geben JSON zurück:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

| Status | Bedeutung |
|--------|---------|
| 400 | Ungültige Anfrage / Validierung fehlgeschlagen |
| 401 | Nicht authentifiziert |
| 403 | Unzureichende Berechtigungen |
| 404 | Ressource nicht gefunden |
| 413 | Datei zu groß (siehe `MAX_UPLOAD_SIZE_MB`) |
| 422 | Verarbeitung nach der Validierung fehlgeschlagen |
| 429 | Ratenbegrenzt (siehe `RATE_LIMIT_PER_MIN`) |
| 409 | Erforderliches KI-Feature-Bundle ist nicht installiert (`FEATURE_NOT_INSTALLED`) |
| 500 | Interner Serverfehler |
| 503 | Der Server kann den Upload oder das Ergebnis nicht speichern oder die benötigte Engine nicht ausführen. `code` nennt den Grund. Ein Speicherfehler ist einer von `workspace-cap` (der Upload passt nicht mehr in den verbleibenden Workspace-Speicher), `disk-free-floor` (die Festplatte liegt unter ihrer Mindestmenge an freiem Speicher), `storage-full`, `storage-not-writable`, `storage-write-failed` oder `storage-unavailable` (das lokale Dateisystem oder der S3-Dienst ist nicht erreichbar). `ENGINE_UNAVAILABLE` bedeutet, dass ein Decoder, ffprobe oder qpdf nicht ausgeführt werden konnte. Versuchen Sie es nach kurzer Wartezeit erneut. Ein Speicherfehler verschwindet, wenn Speicher freigegeben wird oder sich der Speicherdienst erholt; `ENGINE_UNAVAILABLE` verschwindet, wenn ein Administrator die Engine repariert oder neu installiert. |
