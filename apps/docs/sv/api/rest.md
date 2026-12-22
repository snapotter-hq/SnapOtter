---
description: "Fullständig REST API-referens. Verktygsslutpunkter, batchbearbetning, pipelines, filbibliotek, autentisering, team och adminåtgärder."
i18n_source_hash: 2be5240e2303
i18n_provenance: human
i18n_output_hash: c3734eecc236
i18n_hash_version: 2
---

# REST API-referens {#rest-api-reference}

Interaktiva API-dokument med exempel på förfrågningar och svar finns på [http://localhost:1349/api/docs](http://localhost:1349/api/docs).

Maskinläsbara specifikationer:
- `/api/v1/openapi.yaml` - OpenAPI 3.1-specifikation
- `/llms.txt` - LLM-vänlig sammanfattning
- `/llms-full.txt` - Fullständiga LLM-vänliga dokument

## Hastighetsgränser {#rate-limits}

Alla operationer går genom den globala hastighetsbegränsaren, så vilken endpoint som helst kan returnera `429` när en klient överskrider sitt fönster, även om operationen inte sätter en egen gräns. Operationer med egen gräns listar också `429` i sina svar. Rubriken `Retry-After` anger när du kan försöka igen.

## Autentisering {#authentication}

Alla slutpunkter kräver autentisering om inte `AUTH_ENABLED=false`.

### Sessionstoken {#session-token}

På en ny installation måste standardkontot `admin` byta lösenord innan verktygsanropet nedan fungerar. Se [Första inloggningen](#first-login).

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

Sessioner löper ut efter 7 dagar (konfigurerbart via `SESSION_DURATION_HOURS`).

### Första inloggningen {#first-login}

Tills standardkontot `admin` har bytt lösenord får dess sessionstoken `403` med felkoden `MUST_CHANGE_PASSWORD` från de flesta endpoints, även vid verktygsanrop och när API-nycklar skapas. Detsamma gäller alla konton vars lösenord en administratör har återställt. Inloggningssvaret markerar detta med `user.mustChangePassword: true`. Byt lösenord med sessionstoken från inloggningen:

```bash
curl -X POST http://localhost:1349/api/auth/change-password \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"admin","newPassword":"<new-password>"}'
```

Sessionen som skickade begäran förblir giltig. Alla andra sessioner för kontot loggas ut och alla dess API-nycklar återkallas. Med `SKIP_MUST_CHANGE_PASSWORD=true` stängs kravet av; det är avsett för CI och utveckling.

### API-nycklar {#api-keys}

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

Nycklar har prefixet `si_` och lagras som scrypt-hashar - den råa nyckeln visas en gång och kan aldrig hämtas igen.

### Autentiseringsslutpunkter {#auth-endpoints}

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `POST` | `/api/auth/login` | Publik | Logga in, hämta sessionstoken |
| `POST` | `/api/auth/logout` | Auth | Förstör aktuell session |
| `GET` | `/api/auth/session` | Auth | Validera aktuell session |
| `POST` | `/api/auth/change-password` | Auth | Byt eget lösenord (ogiltigförklarar alla andra sessioner + API-nycklar) |
| `GET` | `/api/auth/users` | Admin | Lista alla användare |
| `POST` | `/api/auth/register` | Admin (`users:manage`; behörighet för föreslagen roll) | Skapa en ny användare |
| `PUT` | `/api/auth/users/:id` | Admin (`users:manage`; målbehörighet) | Uppdatera användarroll eller team |
| `POST` | `/api/auth/users/:id/reset-password` | Admin (`users:manage`; målbehörighet) | Återställ användarens lösenord |
| `DELETE` | `/api/auth/users/:id` | Admin (`users:manage`; målbehörighet) | Ta bort en användare |
| `GET` | `/api/v1/config/auth` | Publik | Kontrollera om autentisering är aktiverad och vilka SSO-metoder som erbjuds |
| `POST` | `/api/auth/mfa/enroll` | Auth | Starta TOTP MFA-registrering. Kräver enterprise-funktionen `mfa` |
| `POST` | `/api/auth/mfa/verify` | Auth | Bekräfta MFA-registrering med en TOTP-kod |
| `POST` | `/api/auth/mfa/complete` | Publik | Slutför en väntande MFA-inloggningsutmaning |
| `POST` | `/api/auth/mfa/disable` | Auth | Inaktivera MFA för aktuell användare |
| `POST` | `/api/auth/users/:id/mfa/reset` | Admin (`users:manage`; målbehörighet) | Återställ MFA för en användare |
| `GET` | `/api/auth/oidc/login` | Publik | Starta OIDC-inloggning när OIDC är aktiverat |
| `GET` | `/api/auth/oidc/callback` | Publik | OIDC-auktoriseringsåterkallelse |
| `GET` | `/api/auth/saml/metadata` | Publik | SAML SP-metadata-XML när SAML är aktiverat |
| `GET` | `/api/auth/saml/login` | Publik | Starta SAML-inloggning |
| `POST` | `/api/auth/saml/callback` | Publik | SAML assertion consumer service |

När MFA är aktiverat för en användare returnerar `POST /api/auth/login` `{"requiresMfa":true,"mfaToken":"..."}` istället för en sessionstoken. Skicka den `mfaToken` plus en TOTP- eller återställningskod till `/api/auth/mfa/complete`.

`GET /api/v1/config/auth` returns `authEnabled`, `authMode`, `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled`, `toolPresetsEnabled` and `ssoEnforced` on every instance. `authMode` is `required`, `optional`, `disabled` or `sso`, and `breakGlassActive` reports whether an SSO-only instance has its time-limited local recovery window open. `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled` and `toolPresetsEnabled` are false on a no-login instance whose restricted anonymous role withholds the shared file library, saved pipelines, API keys, job history and cancellation, or tool presets. `authOptional` is true when the app stays open without a login and still shows a sign-in entry. OIDC adds `oidcEnabled`, `oidcProviderName` (null when unset) and `oidcLoginUrl` only when OIDC is enabled. SAML adds `samlEnabled`, `samlProviderName` and `samlLoginUrl` only when SAML is enabled and licensed. `defaultCredentialsActive` is present only when authentication is enabled. When authentication is disabled, or when it is optional and nobody has signed in, `anonymousRole` and `anonymousPermissions` describe the synthetic user. `ssoEnforced` stays false unless the instance is licensed for SSO enforcement.

### Behörigheter {#permissions}

| Behörighet | Admin | Användare |
|-----------|:-----:|:----:|
| Använda verktyg | ✓ | ✓ |
| Egna filer/pipelines/API-nycklar | ✓ | ✓ |
| Se alla användares filer/pipelines/nycklar | ✓ | - |
| Skriva inställningar | ✓ | - |
| Hantera användare och team | ✓ | - |
| Hantera varumärkesprofil | ✓ | - |

## Hälsokontroll {#health-check}

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `GET` | `/api/v1/health` | Publik | Grundläggande hälsokontroll. Returnerar `{"status":"healthy","version":"..."}` med 200, eller `{"status":"unhealthy"}` med 503 om databasen inte kan nås. |
| `GET` | `/api/v1/readyz` | Publik | Beredskapssond. Kontrollerar PostgreSQL, Redis, diskutrymme och S3 när det är konfigurerat. Returnerar 503 när instansen inte bör ta emot trafik. |
| `GET` | `/api/v1/admin/health` | Admin (`system:health`) | Detaljerad diagnostik inklusive drifttid, lagringsläge, databasstatus, kötillstånd och GPU-tillgänglighet. |

## Använda verktyg {#using-tools}

Varje verktyg följer samma mönster:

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

`<section>` är en av `image`, `video`, `audio`, `pdf` eller `files`.

- Uppladdning är `multipart/form-data`.
- `settings` är en JSON-sträng med verktygsspecifika alternativ.
- `clientJobId` är ett valfritt formulärfält för anropar-tillhandahållen förloppskorrelation.
- `fileId` är ett valfritt formulärfält som refererar till ett befintligt objekt i filbiblioteket. När det finns sparas den bearbetade utdatan som en ny version och svaret inkluderar `savedFileId`.
- **Snabba verktyg** returnerar vanligtvis 200 JSON: `{"jobId":"...","downloadUrl":"/api/v1/download/<jobId>/<filename>","originalSize":1234,"processedSize":567}`. Hämta den bearbetade filen från `downloadUrl`.
- **Alla köade verktyg** kan returnera 202 JSON om de är långvariga eller överskrider det synkrona väntefönstret: `{"jobId":"...","async":true,"statusUrl":"/api/v1/jobs/<jobId>","progressUrl":"/api/v1/jobs/<jobId>/progress"}`. Headern `Location` innehåller samma `statusUrl`. Anslut till SSE för förlopp eller polla [Jobbstatus](#job-status), ladda sedan ner när det är klart (se [Förloppsspårning](#progress-tracking)).
- **Batch**-rutter returnerar ett ZIP-arkiv som strömmas direkt (med `X-Job-Id`-header) för verktyg som är registrerade i det generiska batchregistret.

## Verktygsreferens {#tools-reference}

### Konverteringsförinställningar {#conversion-presets}

Den delade katalogen innehåller 121 dedikerade slutpunkter för konverteringsförinställningar såsom `jpg-to-png`, `mov-to-mp4`, `m4a-to-mp3`, `pdf-to-jpg` och `excel-to-csv`. Förinställningar är förstklassiga verktygsrutter:

`POST /api/v1/tools/<section>/<presetId>`

Varje förinställning låser utdataformatet och delegerar till ett basverktyg såsom `convert`, `convert-video`, `extract-audio`, `convert-audio`, `image-to-pdf`, `pdf-to-image`, `svg-to-raster` eller `convert-spreadsheet`. Se [Konverteringsförinställningar](/sv/tools/conversion-presets) för den fullständiga rutttabellen och valfria inställningar.

Komprimeringsförinställningar fungerar på samma sätt. `compress-image-to-20kb`, `compress-image-to-50kb`, `compress-image-to-100kb`, `compress-image-to-200kb` och `compress-image-to-500kb` kör `compress`; `compress-pdf-to-100kb`, `compress-pdf-to-200kb`, `compress-pdf-to-500kb`, `compress-pdf-to-1mb` och `compress-pdf-to-2mb` kör `compress-pdf`. Varje förinställning låser `mode` till `targetSize` och `targetSizeKb` till storleken i namnet. De fem sökvägarna `compress-image-to-*kb` är föråldrade men fungerar fortfarande. Anropa `compress` med `{"mode":"targetSize","targetSizeKb":N}` i stället.

### Grundläggande {#essentials}

| Verktygs-ID | Namn | Nyckelinställningar |
|---------|------|-------------|
| `resize` | Ändra storlek | `width`, `height` (pixlar, eller en fysisk storlek när `unit` är `cm`/`mm`/`in`), `unit` (`px`/`cm`/`mm`/`in`), `dpi` (1-2400, standard 300), `fit` (cover/contain/fill/inside/outside), `percentage`, `withoutEnlargement`, `preset` (23 canvas-ID:n för sociala medier), `background` (hexfärg för utfyllnad vid contain) |
| `crop` | Beskär | `left`, `top`, `width`, `height`, `unit` (px/procent) |
| `document-scanner` | Skanna dokument | `corners` (percent), `mode` (color/grayscale/black-white), `maxDimension` |
| `rotate` | Rotera och vänd | `angle`, `horizontal` (bool), `vertical` (bool), `transparent` (bool; endast PNG/WebP/AVIF/TIFF/JXL, JPEG/GIF förblir svarta) |
| `convert` | Konvertera | `format` (jpg/png/webp/avif/tiff/gif/heic/heif), `quality` |
| `compress` | Komprimera | `mode` (quality/targetSize), `quality` (1–100), `targetSizeKb` |
| `signature-for-forms` | Signatur för formulär | `width`, `height`, `background` (white/transparent), `format` (png/jpeg), `maxSizeKb`, `threshold` (1-254) |

### Optimering {#optimization}

| Verktygs-ID | Namn | Nyckelinställningar |
|---------|------|-------------|
| `optimize-for-web` | Optimera för webben | `format` (webp/jpeg/avif/png), `quality`, `maxWidth`, `maxHeight`, `progressive`, `stripMetadata` |
| `optimize-svg` | Optimera SVG | `precision` (0-8), `multipass` (bool), `removeMetadata` (bool), `pretty` (bool) |
| `strip-metadata` | Ta bort metadata | - |
| `edit-metadata` | Redigera metadata | `title`, `description`, `author`, `copyright`, `keywords`, `gps` (lat/lon), `dateTime` |
| `image-dpi` | Ange bild-DPI | `dpi` (1-2400, förval 72/96/150/300/600), `mode` (metadataOnly/resample) |
| `bulk-rename` | Massomdöp | `pattern` (stöder `{n}`, `{date}`, `{original}`), `startIndex`, `padding` |
| `image-to-pdf` | Bild till PDF | `pageSize` (A4/Letter/...), `orientation`, `margin`, `targetSize` ({value, unit}) |
| `favicon` | Favicon-generator | `padding`, `backgroundColor`, `borderRadius` - genererar alla standardstorlekar |

### Justeringar {#adjustments}

| Verktygs-ID | Namn | Nyckelinställningar |
|---------|------|-------------|
| `adjust-colors` | Justera färger | `brightness`, `contrast`, `exposure`, `saturation`, `temperature`, `tint`, `hue`, `sharpness`, `red`, `green`, `blue`, `effect` (none/grayscale/sepia/invert) |
| `sharpening` | Skärpa | `method` (adaptive/unsharp-mask/high-pass), `sigma`, `m1`, `m2`, `x1`, `y2`, `y3`, `amount`, `radius`, `threshold`, `strength`, `kernelSize` (3/5), `denoise` (off/light/medium/strong) |
| `replace-color` | Ersätt färg | `sourceColor`, `targetColor` (ersättning), `makeTransparent`, `tolerance` |
| `color-blindness` | Simulering av färgblindhet | `simulationType` (protanopia/deuteranopia/tritanopia/protanomaly/deuteranomaly/tritanomaly/achromatopsia/blueConeMonochromacy, standard "deuteranomaly") |
| `duotone` | Duoton | `shadow` (hex), `highlight` (hex), `intensity` (0-100) |
| `pixelate` | Pixelera | `blockSize` (2-128), `region` ({left, top, width, height} för partiell pixelering) |
| `vignette` | Vinjett | `strength` (0.1-1), `color` (hex), `radius`, `softness`, `roundness`, `centerX`, `centerY` |

### AI-verktyg {#ai-tools}

Alla AI-verktyg körs på din hårdvara: CPU som standard, eller NVIDIA CUDA när en stödd NVIDIA-GPU är tillgänglig. Intel/AMD iGPU-acceleration via VA-API, Quick Sync eller OpenCL stöds inte för AI-inferens idag. Ingen internetanslutning krävs.

| Verktygs-ID | Namn | AI-modell | Nyckelinställningar |
|---------|------|---------|-------------|
| `remove-background` | Ta bort bakgrund | rembg (BiRefNet / U2-Net) | Fas 1: `model`, `edgeRefine` (0-3), `decontaminate`. Fas 2 (`/api/v1/tools/image/remove-background/effects`), `/batch` och pipelines: `backgroundType` (transparent/color/gradient/blur, samt image på `/effects`), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurEnabled`, `blurIntensity`, `shadowEnabled`, `shadowOpacity`, `outputFormat` (png/webp/avif) |
| `remove-gif-background` | Ta bort GIF-bakgrund | rembg, bild för bild | `model`, `outputFormat` (webp/gif/apng), `backgroundType` (transparent/color/gradient/blur/image), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurIntensity` (0-100), `shadowEnabled`, `shadowOpacity` (0-100), `edgeRefine` (0-3), `decontaminate` |
| `upscale` | Bilduppskalning | RealESRGAN | `scale` (2/4), `model`, `faceEnhance`, `denoise`, `format`, `quality` |
| `erase-object` | Objektsudd | LaMa (ONNX) | Mask skickas som andra fildel (fältnamn `mask`), `format`, `quality` |
| `ocr` | OCR / Textextraktion | Tesseract (snabb); RapidOCR + PP-OCR ONNX (balanserad/bäst) | `quality` (snabb/balanserad/bäst), `language`, `enhance` |
| `blur-faces` | Ansikts-/PII-oskärpa | MediaPipe | `blurRadius`, `sensitivity` |
| `smart-crop` | Smart beskärning | MediaPipe + Sharp | `mode` (subject/face/trim), `strategy` (attention/entropy), `width`, `height`, `padding`, `facePreset` (closeup/head-shoulders/upper-body/half-body), `sensitivity`, `threshold`, `padToSquare`, `padColor`, `targetSize`, `quality` |
| `remove-text-watermark` | Ta bort textvattenstämpel | LaMa (ONNX) + Tesseract / RapidOCR | `regions`, `detect`, `sensitivity`, `padding`, `detector` (fast/balanced/best), `language`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `product-photo-finish` | Slutbehandla produktfoto | rembg (BiRefNet) + Sharp | `margin`, `liftStrength`, `backdrop` (keep/color), `backgroundColor`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `image-enhancement` | Bildförbättring | Analysbaserad | `mode` (auto/exposure/contrast/color/sharpness), `strength` |
| `enhance-faces` | Ansiktsförbättring | GFPGAN / CodeFormer | `model` (gfpgan/codeformer), `strength`, `sensitivity`, `centerFace` |
| `colorize` | AI-färgläggning | DDColor | `intensity`, `model` |
| `alt-text` | AI Alt Text | Salesforce BLIP | `length` (short/medium/detailed), `style` (neutral/descriptive) |
| `noise-removal` | Brusreducering | Nivåindelad brusreducering | `tier` (quick/balanced/quality/maximum), `strength`, `detailPreservation`, `colorNoise`, `format`, `quality` |
| `red-eye-removal` | Borttagning av röda ögon | Ansiktslandmärke + färganalys | `sensitivity`, `strength` |
| `restore-photo` | Fotorestaurering | Flerstegspipeline | `mode` (auto/light/heavy), `scratchRemoval`, `faceEnhancement`, `fidelity`, `denoise`, `denoiseStrength`, `colorize` |
| `passport-photo` | Passfoto | MediaPipe-landmärken | Tvåfasflöde. Analys använder multipart `file`; generering använder JSON med `countryCode`, `bgColor`, `printLayout` (none/4x6/a4), landmärken, bilddimensioner |
| `content-aware-resize` | Innehållsmedveten storleksändring | Seam carving (caire) | `width`, `height`, `protectFaces`, `blurRadius`, `sobelThreshold`, `square` |
| `transparency-fixer` | PNG-transparensfixare | BiRefNet HR-matting | `defringe` (0-100), `outputFormat` (png/webp) |
| `background-replace` | Ersätt bakgrund | rembg (BiRefNet) | `backgroundType` (color/gradient), `color` (hex), `gradientColor1`, `gradientColor2`, `gradientAngle`, `feather` (0-20), `format` (png/webp) |
| `blur-background` | Gör bakgrund oskarp | rembg (BiRefNet) | `intensity` (1-100), `feather` (0-20), `format` (png/webp) |
| `ai-canvas-expand` | AI-utökning av arbetsyta | LaMa (outpainting) | `extendTop`, `extendRight`, `extendBottom`, `extendLeft` (px), `tier` (fast/balanced/high), `format`, `quality` |

### Vattenstämpel och överlägg {#watermark-overlay}

| Verktygs-ID | Namn | Nyckelinställningar |
|---------|------|-------------|
| `watermark-text` | Textvattenstämpel | `text`, `font`, `fontSize`, `color`, `opacity`, `position`, `rotation`, `tile` |
| `watermark-image` | Bildvattenstämpel | `opacity`, `position`, `scale` - andra filen är vattenstämpeln |
| `text-overlay` | Textöverlägg | `text`, `font`, `fontSize`, `color`, `x`, `y`, `background`, `padding`, `borderRadius` |
| `compose` | Bildkomposition | `x`, `y`, `opacity`, `blend` - andra filen läggs som lager överst |
| `meme-generator` | Memgenerator | `templateId`, `textLayout` (top-bottom/top-only/bottom-only/center/side-by-side), `textBoxes` ([{id, text}]), `fontFamily` (anton/arial-black/comic-sans/montserrat/bebas-neue/permanent-marker/roboto), `fontSize`, `textColor`, `strokeColor`, `textAlign`, `allCaps`. Stöder mallläge (JSON-kropp med `templateId`) eller anpassat bildläge (multipart med fil). |
| `annotate` | Annotera bild | Valfri andra `file` med transparent PNG-överlägg eller deklarativa `annotations` (`arrow`, `rect`, `ellipse`, `line`, `text`, `blur`), `format` (auto/png/jpeg/webp/avif/tiff), `quality` (1-100) |

### Verktyg {#utilities}

| Verktygs-ID | Namn | Nyckelinställningar |
|---------|------|-------------|
| `info` | Bildinfo | - (returnerar bredd, höjd, format, storlek, kanaler, hasAlpha, DPI, EXIF) |
| `compare` | Bildjämförelse | `mode` (side-by-side/overlay/diff), `diffThreshold` - andra filen är jämförelsemålet |
| `find-duplicates` | Hitta dubbletter | `threshold` (perceptuellt hash-avstånd, standard 8) - flerfil |
| `color-palette` | Färgpalett | `count` (antal dominanta färger), `format` (hex/rgb) |
| `qr-generate` | QR-kodgenerator | `data`, `size`, `margin`, `colorDark`, `colorLight`, `errorCorrectionLevel`, `dotStyle`, `cornerStyle`, `logo` (valfri fil) |
| `barcode-read` | Streckkodsläsare | - (identifierar automatiskt QR, EAN, Code128, DataMatrix, osv.) |
| `image-to-base64` | Bild till Base64 | `format` (data-uri/plain), `mimeType` |
| `html-to-image` | HTML till bild | `url`, `format` (png/jpg/webp), `quality`, `fullPage`, `devicePreset` (desktop/tablet/mobile/custom), `viewportWidth`, `viewportHeight` |
| `histogram` | Histogram | `scale` (linear/log) - returnerar RGB-histogramdiagram + statistik per kanal |
| `lqip-placeholder` | LQIP-platshållare | `width` (4-64), `blur`, `strategy` (blur/pixelate/solid), `format` (webp/png/jpeg), `quality` |
| `barcode-generate` | Streckkodsgenerator | `text`, `type` (code128/ean13/upca/code39/itf14/datamatrix), `scale` (1-8), `includeText` (bool). JSON-kropp, ingen filuppladdning. |
| `aspect-ratio-calculator` | Bildförhållanderäknare | `width`, `height`, `newWidth`, `newHeight`, `round` (bool). JSON-kropp, ingen filuppladdning; ger det saknade värdet. |

### Layout och komposition {#layout-composition}

| Verktygs-ID | Namn | Nyckelinställningar |
|---------|------|-------------|
| `collage` | Kollage / rutnät | `template`, `gap`, `backgroundColor`, `borderRadius` - flerfil |
| `stitch` | Sy ihop / kombinera | `direction` (horizontal/vertical/grid), `gap`, `backgroundColor`, `alignment` - flerfil |
| `split` | Bilddelning | `mode` (grid/rows/cols), `rows`, `cols`, `tileWidth`, `tileHeight` |
| `multi-photo-extract` | Extrahera foton | `backgroundTolerance` (1-255), `minArea` (0.1-50, percent of page), `maxPhotos` (1-50), `padding` (0-200 px), `outputFormat` (png/jpg/webp), `quality` (1-100) |
| `border` | Ram och kant | `width`, `color`, `style` (solid/gradient/pattern), `borderRadius`, `padding`, `shadow` |
| `beautify` | Försköna skärmbild | `backgroundType` (solid/linear-gradient/radial-gradient/image/transparent), `gradientStops`, `padding`, `borderRadius`, `shadowPreset`, `frame` (none/macos-light/macos-dark/windows-light/windows-dark/browser-light/browser-dark/iphone/macbook/ipad/...), `socialPreset` (none/twitter/linkedin/instagram-square/instagram-story/facebook/producthunt), `watermarkText`, `outputFormat` |
| `mockup-generator` | Mockupgenerator | `template` (iphone/ipad/macbook/phone-tilted/monitor/poster-frame/poster-angled/mug/tshirt/custom), `customCorners`, `fit` (cover/contain/stretch), `backgroundType`, `padding`, `shadowPreset`, `outputFormat` |
| `circle-crop` | Cirkelbeskärning | `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `rounded-crop` | Rundad beskärning | `shape` (rounded-square/squircle), `cornerRadius` (0-50, procent av den kortare sidan), `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `image-pad` | Bildutfyllnad | `target` (16:9/9:16/1:1/4:3/3:4/custom), `ratioW`, `ratioH`, `background` (color/transparent/blur), `color` (hex), `padding` (0-50%) |
| `sprite-sheet` | Sprite-ark | `columns` (1-16), `padding`, `background` (hex), `format` (png/webp/jpeg), `quality` - flerfil (2-64 bilder) |

### Format och konvertering {#format-conversion}

| Verktygs-ID | Namn | Nyckelinställningar |
|---------|------|-------------|
| `svg-to-raster` | SVG till raster | `format` (png/jpeg/webp/avif/tiff/gif/heif), `width`, `height`, `scale`, `dpi`, `background` |
| `vectorize` | Bild till SVG | `colorMode` (bw/color), `threshold`, `colorPrecision`, `filterSpeckle`, `pathMode` (none/polygon/spline) |
| `gif-tools` | GIF-verktyg | `mode` (resize/optimize/speed/reverse/extract/rotate), `width`, `height`, `percentage`, `colors` (2/4/16/256), `dither`, `effort`, `speedFactor`, `extractMode` (single/range/all), `frameNumber`, `frameStart`, `frameEnd`, `extractFormat` (png/webp), `angle` (90/180/270), `flipH`, `flipV`, `loop` |
| `gif-webp` | GIF/WebP-konverterare | `quality` (1-100), `lossless` (bool), `resizePercent` (10-100) |

### Videoverktyg {#video-tools}

| Verktygs-ID | Namn | Nyckelinställningar |
|---------|------|-------------|
| `convert-video` | Konvertera video | `format` (mp4/mov/webm/avi/mkv), `quality` (high/balanced/small) |
| `compress-video` | Komprimera video | `mode` (quality/targetSize), `quality` (light/balanced/strong), `resolution` (original/1080p/720p/480p), `targetSizeKb` |
| `trim-video` | Trimma video | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS`, `precise` (bool, bildrutenoggrann klippning) |
| `mute-video` | Tysta video | - |
| `video-to-gif` | Video till GIF | `fps` (1-30), `width`, `startS`, `durationS` (max 60s) |
| `resize-video` | Ändra storlek på video | `width`, `height`, `preset` (custom/2160p/1440p/1080p/720p/480p/360p) |
| `crop-video` | Beskär video | `width`, `height`, `x`, `y` |
| `rotate-video` | Rotera video | `transform` (cw90/ccw90/180/hflip/vflip) |
| `change-fps` | Ändra FPS | `fps` (1-120) |
| `interpolate-video` | Interpolera video | `mode` (fps/multiplier), `fps` (1-240), `multiplier` (2/4), `quality` (standard/high) |
| `upscale-video` | Uppskala video | `scale` (2/4) |
| `video-color` | Videofärg | `brightness`, `contrast`, `saturation`, `gamma` |
| `video-speed` | Videohastighet | `factor` (0.25-4), `keepPitch` (bool) |
| `reverse-video` | Baklänges video | - (högst 5 minuter som standard; `REVERSE_VIDEO_MAX_DURATION_S`) |
| `video-loudnorm` | Normalisera ljud | - (EBU R128) |
| `aspect-pad` | Bildförhållandeutfyllnad | `target` (16:9/9:16/1:1/4:5/4:3/3:4/custom), `ratioW`, `ratioH`, `fill` (pad/blur/crop), `color` (hex), `blur` (2-50) |
| `blur-pad` | Oskärpeutfyllnad | `target` (16:9/9:16/1:1/4:3/3:4), `blur` (2-50) |
| `watermark-video` | Vattenstämpla video | `text`, `position`, `fontSize`, `opacity`, `color` |
| `stabilize-video` | Stabilisera video | `smoothing` (5-60, i bildrutor) |
| `gif-to-video` | GIF till video | `format` (mp4/webm/mov) |
| `video-to-webp` | Video till WebP | `fps`, `width`, `quality`, `loop` (bool) |
| `video-to-avif` | Video till AVIF | `fps` (1-30), `width` (64-1280), `startS`, `durationS` (max 60 s), `quality` (1-100), `loop` (bool) |
| `video-to-frames` | Video till bildrutor | `mode` (all/nth/timestamps), `n`, `timestamps`, `format` (png/jpg) |
| `merge-videos` | Slå ihop videor | - (flerfil, normaliserad till första videons upplösning) |
| `replace-audio` | Ersätt ljud | - (video + ljudfil, två filer) |
| `burn-subtitles` | Bränn in undertexter | `fontSize` (8-72) - video + undertextfil |
| `embed-subtitles` | Bädda in undertexter | `language` (ISO 639-2/B-kod) - video + undertextfil |
| `extract-subtitles` | Extrahera undertexter | - (ger SRT) |
| `convert-subtitles` | Konvertera undertexter | `format` (srt/vtt/ass), `encoding` (auto/utf-8/windows-1252/windows-1250/windows-1251/windows-1256/iso-8859-2/gb18030/big5/shift_jis/euc-kr) |
| `images-to-video` | Bilder till video | `secondsPerImage` (0.5-10), `resolution` (1080p/720p/square), `fps` - flerfil |
| `video-metadata` | Rensa videometadata | - |
| `auto-subtitles` | Automatiska undertexter (AI) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `format` (srt/vtt) |
| `extract-audio` | Extrahera ljud | `format` (mp3/wav/m4a/ogg) |

### Ljudverktyg {#audio-tools}

| Verktygs-ID | Namn | Nyckelinställningar |
|---------|------|-------------|
| `convert-audio` | Konvertera ljud | `format` (mp3/wav/ogg/flac/m4a), `mode` (bitrate/targetSize), `bitrateKbps` (32-320), `targetSizeKb`, `sampleRate` |
| `trim-audio` | Trimma ljud | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS` |
| `volume-adjust` | Justera volym | `gainDb` (-30 till 30) |
| `normalize-audio` | Normalisera ljud | - (EBU R128, -16 LUFS) |
| `fade-audio` | Tona ljud | `fadeInS` (0-30), `fadeOutS` (0-30); minst en av dem måste vara över 0 |
| `reverse-audio` | Baklänges ljud | - |
| `audio-speed` | Ljudhastighet | `factor` (0.25-4) |
| `pitch-shift` | Tonhöjdsändring | `semitones` (-12 till 12) |
| `audio-channels` | Ljudkanaler | `mode` (stereo-to-mono/mono-to-stereo/swap) |
| `silence-removal` | Ta bort tystnad | `thresholdDb` (-80 till -20), `minSilenceS` (0.1-5) |
| `noise-reduction` | Brusreducering | `strength` (light/medium/strong) |
| `merge-audio` | Slå ihop ljud | `format` (mp3/wav/flac/m4a) - flerfil |
| `split-audio` | Dela ljud | `mode` (time/parts/silence), `segmentS`, `parts`, `thresholdDb`, `minSilenceS` |
| `ringtone-maker` | Ringsignalskapare | `startS`, `durationS` (1-30) |
| `waveform-image` | Vågformsbild | `width`, `height`, `color` (hex) |
| `waveform-to-audio` | Vågform till ljud | `duration` (0.5-120), `carrier` (tone/noise), `frequency` (40-12000), `gainDb` (-30 to 24), `channelMode` (mono/stereo) |
| `audio-metadata` | Ljudmetadata | `strip` (bool), `title`, `artist`, `album` |
| `transcribe-audio` | Transkribera ljud (AI) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `outputFormat` (txt/srt/vtt) |
| `stem-separation` | Stemseparering (AI) | `mode` (two-stem/four-stem), `model` (htdemucs/htdemucs_ft), `outputFormat` (mp3/wav/flac) |

### Dokumentverktyg {#document-tools}

| Verktygs-ID | Namn | Nyckelinställningar |
|---------|------|-------------|
| `merge-pdf` | Slå ihop PDF:er | - (flerfil, upp till 20 PDF:er) |
| `split-pdf` | Dela PDF | `mode` (range/every), `range`, `everyN` (1-500) |
| `compress-pdf` | Komprimera PDF | `mode` (quality/targetSize), `quality` (1-100), `targetSizeKb` |
| `rotate-pdf` | Rotera PDF | `angle` (90/180/270), `range` (sidintervall) |
| `extract-pages` | Extrahera sidor | `range` (qpdf-syntax, t.ex. "1-5,8,10-z") |
| `remove-pages` | Ta bort sidor | `pages` (qpdf-intervall att ta bort) |
| `organize-pdf` | Ordna PDF | `order` (qpdf-sidordning, t.ex. "3,1,2,5-z") |
| `multi-tool-pdf` | PDF-multiverktyg | `items` (sidplan, `[{doc, page, rot}]`, upp till 1200 sidor), `pageCounts` - flerfil (upp till 20 PDF:er) |
| `protect-pdf` | Skydda PDF | `userPassword`, `ownerPassword` (AES-256) |
| `unlock-pdf` | Lås upp PDF | `password` |
| `repair-pdf` | Reparera PDF | - |
| `linearize-pdf` | Webboptimera PDF | - (linjärisera för snabb webbvisning) |
| `grayscale-pdf` | Gråskala-PDF | - |
| `pdfa-convert` | Konvertera till PDF/A | - (arkiverings-PDF/A-2) |
| `crop-pdf` | Beskär PDF | `mode` (uniform/sides/region), `margin` (0-2000 punkter), `top`/`right`/`bottom`/`left`, `x`/`y`/`width`/`height` |
| `resize-pdf-pages` | Ändra storlek på PDF-sidor | `pageSize` (`4x6in`, `100x150mm`, `a4`, `a5`, `a6`, `letter`, `legal`, `custom`), `width`, `height`, `unit` (`in`, `mm`), `keepOrientation` |
| `nup-pdf` | N-up PDF | `perSheet` (2/3/4/8/9/12/16), `border` (standard: true), `margin` (punkter, 0-72, standard 0) |
| `booklet-pdf` | Häftes-PDF | `perSheet` (2/4/6/8) |
| `watermark-pdf` | Vattenstämpla PDF | `text`, `position`, `fontSize`, `opacity`, `rotation` |
| `pdf-page-numbers` | PDF-sidnummer | `position` (bl/bc/br/tl/tc/tr), `fontSize` |
| `flatten-pdf` | Platta ut PDF | - (fixerar formulär och kommentarer) |
| `fill-pdf-form` | Fyll i PDF-formulär | `fields` (object), `flatten` (bool) |
| `redact-pdf` | Redigera bort i PDF | `terms` (string[]), `areas` (`{page,x,y,w,h}[]`), `fill` (black/white), `caseSensitive` (bool) |
| `annotate-pdf` | Kommentera PDF | `items` (`{page,x,y,w,h}`) |
| `edit-pdf` | PDF Editor | Anpassad multipart-rutt med PDF `file` (och `password` när den är krypterad) eller en redigerar-`sessionId`, plus ett `ops`-redigeringsdokument som JSON |
| `sign-pdf` | Signera PDF | Anpassad multipart-rutt med PDF `file`, signaturfiler `sig0`, `sig1` och `placements` JSON-array |
| `pdf-to-text` | PDF till text | - |
| `pdf-to-excel` | PDF till Excel | `mode` (tables/text), `output` (xlsx/csv), `pages` |
| `pdf-to-word` | PDF till Word | - |
| `extract-pdf-images` | Extrahera bilder från PDF | `pages` (all/range), `minSize`, `format` (original/png/jpg) |
| `pdf-to-markdown` | PDF till Markdown | - (ger en `.md`-fil) |
| `pdf-metadata` | PDF-metadata | `title`, `author`, `subject`, `keywords`, `stripAll` |
| `convert-document` | Konvertera dokument | `format` (docx/odt/rtf/txt) |
| `convert-presentation` | Konvertera presentation | `format` (pptx/odp) |
| `convert-spreadsheet` | Konvertera kalkylark | `format` (xlsx/ods/csv) |
| `excel-to-pdf` | Excel till PDF | - |
| `word-to-pdf` | Word till PDF | - |
| `unlock-office` | Lås upp Office-fil | `password` (valfritt) |
| `powerpoint-to-pdf` | PowerPoint till PDF | - |
| `html-to-pdf` | HTML till PDF | - (fjärresurser inaktiverade) |
| `docx-to-markdown` | Word till Markdown | - (ZIP när dokumentet innehåller bilder) |
| `markdown-to-docx` | Markdown till Word | - |
| `markdown-to-html` | Markdown till HTML | - |
| `markdown-to-pdf` | Markdown till PDF | - (fjärresurser inaktiverade) |
| `epub-convert` | Konvertera EPUB | `format` (pdf/docx/html/md) |
| `to-epub` | Konvertera till EPUB | - (accepterar .docx, .md, .html, .txt) |
| `ocr-pdf` | PDF OCR (AI) | `quality` (fast/balanced/best), `language` (auto/en/de/fr/es/zh/ja/ko), `pages` |
| `pdf-to-image` | PDF till bild | `pages` (all/range), `format`, `dpi`, `quality` |
| `pdf-to-jpg` | PDF till JPG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-png` | PDF till PNG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-tiff` | PDF till TIFF | `pages`, `dpi`, `quality`, `colorMode` |

### Filverktyg {#file-tools}

| Verktygs-ID | Namn | Nyckelinställningar |
|---------|------|-------------|
| `chart-maker` | Diagramskapare | `kind` (bar/line/pie), `title`, `width`, `height` |
| `csv-excel` | CSV till Excel | `sheet` (kalkylbladsnummer för XLSX-indata) - dubbelriktad |
| `csv-json` | CSV till JSON | `pretty` (bool) - dubbelriktad |
| `csv-to-sql` | CSV / Excel till SQL | `tableName`, `dialect` (postgres/mysql/sqlite), `createTable` (bool), `rowsPerInsert` (1-1000), `sheet` (XLSX-blad) |
| `json-xml` | JSON till XML | `pretty` (bool) - dubbelriktad |
| `split-csv` | Dela CSV | `rowsPerFile` (1-1000000), `keepHeader` (bool) |
| `merge-csvs` | Slå ihop CSV:er | - (flerfil, matchande kolumner) |
| `merge-text` | Sammanfoga textfiler | `separator` (blank-line/rule/filename-heading) - flerfil, 2-50 filer |
| `yaml-json` | YAML / JSON | - (dubbelriktad) |
| `xml-to-csv` | XML till CSV | - (hittar automatiskt upprepade element) |
| `convert-font` | Konvertera typsnitt | `format` (ttf, otf, woff, woff2) |
| `convert-case` | Ändra skiftläge | `text`, `mode` (upper/lower/sentence/title/capitalized/inverse/alternating/camel/pascal/snake/kebab), `locale` (BCP 47-tagg). JSON-kropp, ingen filuppladdning; ger den konverterade texten. |
| `proportion-calculator` | Proportionsräknare | `a`, `b`, `c`, `mode` (direct/inverse). JSON-kropp, ingen filuppladdning; ger det saknade värdet. |
| `base64` | Base64-koda / avkoda | `text`, `mode` (encode/decode), `urlSafe` (bool). JSON-kropp, ingen filuppladdning; ger den konverterade texten. |
| `excel-to-csv` | Excel till CSV | dedikerad konverteringsförinställning som backas upp av `convert-spreadsheet` |
| `otf-to-ttf` | OTF till TTF | dedikerad konverteringsförinställning som backas upp av `convert-font` |
| `woff-to-ttf` | WOFF till TTF | dedikerad konverteringsförinställning som backas upp av `convert-font` |
| `woff2-to-ttf` | WOFF2 till TTF | dedikerad konverteringsförinställning som backas upp av `convert-font` |
| `ttf-to-woff2` | TTF till WOFF2 | dedikerad konverteringsförinställning som backas upp av `convert-font` |
| `create-zip` | Skapa ZIP | - (flerfil, 2-50 filer) |
| `extract-zip` | Extrahera ZIP | - (bombskyddad) |

### HTML till bild {#html-to-image}

Fånga en webbsida som en bild. Till skillnad från andra verktyg accepterar denna slutpunkt `application/json` istället för multipart-formulärdata (ingen filuppladdning behövs).

**Slutpunkt:** `POST /api/v1/tools/image/html-to-image`

**Content-Type:** `application/json`

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `url` | string | (obligatorisk) | URL att fånga (endast http/https) |
| `format` | string | `"png"` | Utdataformat: `jpg`, `png`, `webp` |
| `quality` | number | `90` | Kvalitet 1-100 (endast JPG/WebP) |
| `fullPage` | boolean | `false` | Fånga hela den rullningsbara sidan |
| `devicePreset` | string | `"desktop"` | `desktop`, `tablet`, `mobile`, `custom` |
| `viewportWidth` | number | `1280` | Anpassad visningsområdesbredd 320-3840 |
| `viewportHeight` | number | `720` | Anpassad visningsområdeshöjd 320-2160 |
| `clientJobId` | string | (genereras) | Ditt eget jobb-ID, så att du kan öppna förloppsströmmen innan svaret kommer |

**Exempel:**

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/html-to-image \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://snapotter.com", "format": "png", "devicePreset": "desktop"}'
```

**Svar:**

```json
{
  "jobId": "uuid",
  "downloadUrl": "/api/v1/download/{jobId}/screenshot.png",
  "originalSize": 0,
  "processedSize": 54321
}
```

Fångsten körs som ett jobb i kön. Blir den klar inom det synkrona väntefönstret får du resultatet ovan med `200`. En långsammare fångst svarar `202` med `{"jobId":"...","async":true}`; följ den enligt [Förloppsspårning](#progress-tracking). Till och med 2.3.0 väntade den här slutpunkten alltid och svarade `200`, så skript som bara hanterar `200` bör även hantera `202`.

### Verktygsunderrutter {#tool-sub-routes}

Vissa verktyg exponerar ytterligare slutpunkter utöver den vanliga `POST /api/v1/tools/<section>/<toolId>`:

| Metod | Sökväg | Beskrivning |
|--------|------|-------------|
| `GET` | `/api/v1/tools/popular` | Returnera populära verktygs-ID:n, med återgång till en kurerad standardlista när användningsdata är gles |
| `POST` | `/api/v1/tools/image/remove-background/effects` | Applicera bakgrundseffekter (color/gradient/blur/shadow) utan att köra AI på nytt. Använder cachad mask från den ursprungliga borttagningen. |
| `POST` | `/api/v1/tools/image/edit-metadata/inspect` | Läs befintlig EXIF/IPTC/XMP-metadata från en bild |
| `POST` | `/api/v1/tools/image/strip-metadata/inspect` | Inspektera metadatafält innan borttagning |
| `POST` | `/api/v1/tools/image/passport-photo/analyze` | Fas 1: AI-ansiktsdetektering + bakgrundsborttagning. Returnerar ansiktslandmärken och cachad data. |
| `POST` | `/api/v1/tools/image/passport-photo/generate` | Fas 2: Beskär, ändra storlek och panelindela med cachad analys. Ingen ny AI-körning. |
| `POST` | `/api/v1/tools/image/gif-tools/info` | Hämta GIF-metadata (antal bildrutor, dimensioner, varaktighet) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/info` | Hämta PDF-metadata (antal sidor, dimensioner) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/preview` | Generera en förhandsvisning av en specifik PDF-sida |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/info` | Hämta PDF-metadata för den dedikerade JPG-förinställningen |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/preview` | Generera en förhandsvisning av en PDF-sida med JPG-förinställning |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/info` | Hämta PDF-metadata för den dedikerade PNG-förinställningen |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/preview` | Generera en förhandsvisning av en PDF-sida med PNG-förinställning |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/info` | Hämta PDF-metadata för den dedikerade TIFF-förinställningen |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/preview` | Generera en förhandsvisning av en PDF-sida med TIFF-förinställning |
| `POST` | `/api/v1/tools/image/svg-to-raster/batch` | Batchkonvertera flera SVG:er till raster |
| `POST` | `/api/v1/tools/image/image-enhancement/analyze` | Analysera bildkvalitet och returnera förbättringsrekommendationer |
| `POST` | `/api/v1/tools/image/optimize-for-web/preview` | Lättviktsförhandsvisning för live-parameterjustering. Returnerar optimerad bild med storleksheaders. |

## Batchbearbetning {#batch-processing}

Applicera ett generiskt batchaktiverat verktyg på flera filer samtidigt. Returnerar ett ZIP-arkiv. Anpassade flerfils- eller flerstegsrutter, såsom PDF-signering och PDF-till-bild-förinställningsrutter, använder sitt eget slutpunktskontrakt istället för den generiska `/batch`-rutten.

Verktyget `ocr-pdf` stöder den här generiska `/batch`-rutten.

```bash example
curl -X POST http://localhost:1349/api/v1/tools/image/compress/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F "files=@c.jpg" \
  -F 'settings={"quality":80}'
```

Samtidighet styrs av `CONCURRENT_JOBS` (standard: automatiskt identifierad från CPU-kärnor). `MAX_BATCH_SIZE` begränsar antalet filer per batch (standard: 100; sätt 0 för obegränsat).

## Pipelines {#pipelines}

### Kör en pipeline {#execute-a-pipeline}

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

Varje stegs utdata är nästa stegs indata. Pipelines tillåter 20 steg som standard, konfigurerbart via `MAX_PIPELINE_STEPS`. Sätt `MAX_PIPELINE_STEPS=0` för att ta bort gränsen.

### Spara och hantera pipelines {#save-and-manage-pipelines}

| Metod | Sökväg | Beskrivning |
|--------|------|-------------|
| `POST` | `/api/v1/pipeline/save` | Spara en namngiven pipeline (`name`, `description`, `steps[]`) |
| `GET` | `/api/v1/pipeline/list` | Lista sparade pipelines (admins ser alla; användare ser sina egna) |
| `GET` | `/api/v1/pipeline/:id` | Läs en sparad pipeline (ägare, admin eller en äldre pipeline utan ägare) |
| `PUT` | `/api/v1/pipeline/:id` | Uppdatera en pipelines namn, beskrivning och steg (ägare eller admin) |
| `DELETE` | `/api/v1/pipeline/:id` | Ta bort (ägare eller admin) |
| `GET` | `/api/v1/pipeline/tools` | Lista verktygs-ID:n som är giltiga för pipeline-steg, med namn, modalitet och accepterade indata när verktyget har katalogmetadata |

## Förloppsspårning {#progress-tracking}

Långvariga jobb, köade verktyg, batchjobb och pipelines sänder realtidsförlopp via Server-Sent Events. Strömmen kräver autentisering precis som alla andra endpoints: skicka en sessionstoken eller API-nyckel i `Authorization`-headern (en webbläsare kan använda sessionskakan). Bara jobbets ägare, en användare med `files:all` eller, för ett installationsjobb för en funktion, en användare med `features:manage` kan läsa den. Alla andra får `404`.

```bash
# Connect to the SSE stream (jobId is in the JSON response body from the tool endpoint)
curl -N http://localhost:1349/api/v1/jobs/<jobId>/progress \
  -H "Authorization: Bearer <token>"
```

Händelseformat:
```
data: {"jobId":"...","type":"single","phase":"processing","stage":"Upscaling","percent":42}
data: {"jobId":"...","type":"single","phase":"complete","percent":100,"result":{"downloadUrl":"/api/v1/download/..."}}
data: {"jobId":"...","type":"batch","status":"processing","completedFiles":2,"totalFiles":5,"failedFiles":0,"errors":[]}
data: {"jobId":"...","type":"batch","status":"failed","completedFiles":0,"totalFiles":5,"failedFiles":5,"errors":[{"filename":"","error":"FFmpeg is not available: Check FFMPEG_PATH"}],"code":"ENGINE_UNAVAILABLE","details":"Check FFMPEG_PATH"}
data: {"jobId":"...","type":"batch","status":"completed","completedFiles":5,"totalFiles":5,"failedFiles":0,"errors":[],"result":{"downloadUrl":"/api/v1/download/...","fileResults":{}}}
```

När ett batchjobb avbryts efter att några filer blivit klara paketerar workern de färdiga filerna och stänger strömmen med en terminal `status: "completed"`-frame som bär den partiella ZIP-filen i `result`. Samma jobb läses tillbaka som `status: "canceled"` från `GET /api/v1/jobs/:jobId`. Den skillnaden är avsiktlig: strömmen återanvänder completed-vokabulären så att klienter som väntar på ett terminalt resultat ändå laddar ner det som producerats, och jobb-endpointen är den enda platsen där du skiljer ett avbrutet batchjobb från ett som körts klart. Behandla en `completed`-frame som "klart, ladda ner `result` om det finns", inte som "varje fil är klar".

Du kan begära avbrytning av ett köat eller körande jobb med `POST /api/v1/jobs/:jobId/cancel`. Svaret är `{"canceled":true|false}`.

### Jobbstatus {#job-status}

`GET /api/v1/jobs/:jobId` returnerar ett jobbs sparade tillstånd utan att hålla en anslutning öppen. Fråga efter det efter ett `202`-svar, eller fall tillbaka på det när strömmen bryts. Samma åtkomstregler som för förloppsströmmen gäller.

On a restricted no-login instance, job history (`GET /api/v1/jobs`), job status, cancellation, restore, input download, and the progress stream (`GET /api/v1/jobs/:jobId/progress`) return `403` with code `JOB_CONTROL_DISABLED`. A `202` answer carries a per-job token in its `progressUrl`; following that URL keeps the visitor's own run streaming without sharing another visitor's job. The output download (`GET /api/v1/download/:jobId/:filename`) stays open by its unguessable job id.

```bash
curl http://localhost:1349/api/v1/jobs/<jobId> \
  -H "Authorization: Bearer <token>"
# Returns: {"jobId":"...","status":"completed","createdAt":"...","progress":{"percent":100},"result":{"downloadUrl":"/api/v1/download/..."},"progressUrl":"/api/v1/jobs/.../progress"}
```

`status` är en av `queued`, `processing`, `completed`, `failed` eller `canceled`. Ett misslyckat jobb innehåller `error.message` och, när den finns, `error.code`. Ett avbrutet jobb kan ändå ha ett partiellt `result`, till exempel en ZIP med de filer som blev klara, så läs `result` när det finns. Förloppsströmmen rapporterar samma jobb som `status: "completed"` med samma `result` (se [Förloppsspårning](#progress-tracking)), så läs `status` här, inte från strömmen, när du behöver veta om batchjobbet avbröts.

## Signatur Handoff {#signature-handoff}

Verktyget `sign-pdf` kan ta en signatur från en telefon. Skapa en överlämningssession för signeringsjobbet, återge `/sign/<token>` som en QR-kod och polla tills telefonen laddar upp en PNG. Skrivbordsrutterna behöver sessionstoken; de två allmänna vägarna tar endast handoff-token.

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `POST` | `/api/v1/tools/pdf/sign-pdf/handoff` | Auth | Skapa en session från en `jobId`. Returnerar sessions-ID, token, mobilsökväg och utgång med `201`. |
| `GET` | `/api/v1/tools/pdf/sign-pdf/handoff/:sessionId?jobId=...` | Auth | Kontrollera sessionen. Returnerar statusen pending, eller ready med signaturen. Endast skaparen som kontrollerar samma jobb kan läsa det. |
| `GET` | `/api/v1/sign-pdf-handoff/:token` | Publik | Telefonen kollar länken. Returnerar statusen pending eller used och utgången. |
| `POST` | `/api/v1/sign-pdf-handoff/:token/signature` | Publik | Ladda upp en PNG-signatur, upp till 1 MB. Returnerar `{"ok":true}`. |

Token är hela kapaciteten telefonen får. Den är giltig en gång, löper ut efter fem minuter och når inga dokument, jobbrader eller användardata. En länk accepterar en uppladdning; den första omröstningen som hittar signaturen förbrukar den. `404` betyder att länken aldrig har funnits, `409` betyder att den redan användes och `410` betyder att den har löpt ut. En uppladdning som inte är PNG får `415`, en saknad eller ogiltig bild får `400` och en uppladdning över 1 MB får `413`. Dessa rutter sätter ingen gräns per rutt; den globala begränsningen gäller fortfarande.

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

[PDF Editor](/sv/guide/pdf-editor) arbetar utifrån ett redigeringsdokument: ett enda JSON-objekt som listar sidordningen och varje ändring. Servern tillämpar det på PDF-filen och returnerar resultatet. Du kan använda samma rutter som webbredigeraren. Varje rutt kräver samma autentisering som de andra verktygen och ligger under `/api/v1/tools/pdf/edit-pdf`.

För en enstaka redigering utan bilder, infogade PDF-filer eller certifikat kan du hoppa över sessionen och skicka `file` och `ops` till `POST /api/v1/tools/pdf/edit-pdf` i en enda förfrågan.

### Sessionsflöde {#pdf-editor-session-flow}

Sökvägarna nedan är relativa till `/api/v1/tools/pdf/edit-pdf`.

| Metod | Sökväg | Beskrivning |
|--------|------|-------------|
| `POST` | `/session` | Multipart `file`, valfria `password` och `fileId` (en biblioteksfil). Returnerar `{"sessionId", "inspect"}` med dokumentets sidor, textavsnitt, kommentarer, formulärfält och disposition för de första sidorna. En stor fil returnerar `202` med en `jobId`; läs samma svar från `/session/:id/inspect-result/:jobId` när jobbet är klart. |
| `GET` | `/session/:id/inspect?from=0&to=19` | Sidinformation för ett nollbaserat intervall, högst 20 sidor per anrop. |
| `POST` | `/session/:id/assets` | Multipart med `kind` först, sedan `file`. `kind` är `image`, `pdf` (sidor att infoga), `cert` (en `.p12` eller `.pfx`, högst 100 KB) eller `attachment`. Returnerar `{"assetId"}`; en `pdf` returnerar även sin `inspect`. Hänvisa till id:t från redigeringsdokumentet. |
| `GET` | `/session/:id/signatures` | Digitala signaturer som redan finns i filen: undertecknare, tid, `intact`, `modifiedAfter`, `coversWholeDocument`. `trusted` är alltid `false`; inget kontrolleras online. |
| `POST` | `/session/:id/ocr` | JSON `{"language":"eng"}`. Kör OCR, ersätter sessionens PDF med det sökbara resultatet och returnerar `{"ocr", "inspect"}`. |
| `GET` | `/session/:id/source` | Sessionens aktuella PDF (dekrypterad om du angav lösenordet). |
| `GET` | `/fonts/:fontId/:style` | En medföljande typsnittsfil för redigeraren. |
| `POST` | `/` | Spara: `sessionId` (eller `file` och `password`), `ops` och eventuellt `clientJobId`, `fileId` och `saveMode`. Returnerar den vanliga verktygsnyttolasten plus `warnings`, `replaceSkipped` och `readOnlyFilled`; en längre sparning returnerar `202` och samma fält kommer i jobbets slutförandes `result`. |
| `DELETE` | `/session/:id` | Avsluta sessionen och ta bort dess filer. |

Sessioner tillhör användaren som skapade dem och löper ut efter `PDF_EDITOR_SESSION_TTL_HOURS` av inaktivitet. Anrop för session, inspektion, OCR och signaturer räknas mot `MAX_AI_JOBS_PER_USER`, så kör dem ett i taget. Se [felkoder för PDF-redigeraren](/sv/api/errors#pdf-editor-codes) för vad rutterna returnerar när något går fel.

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

### Redigeringsdokumentet {#pdf-editor-ops}

Servern validerar `ops` mot schemat i `packages/shared/src/pdf-editor/ops.ts` (`editDocumentSchema`) och svarar `400` med koden `INVALID_OPS` och en `details`-sträng som anger de första problemen. Valfria fält får sina standardvärden.

| Fält | Innehåll |
|-------|----------|
| `version` | Alltid `1`. |
| `pages` | Utdatans sidlista, i ordning. Varje post har ett unikt `id` och en `rotate` på `0`, `90`, `180` eller `270`, och är en av: `{"kind":"source","source":"base","index":N}` (sida N, nollbaserad, i sessionens PDF, eller `source` satt till tillgångs-id:t för en infogad PDF), `{"kind":"blank","width","height"}` (i punkter) eller `{"kind":"image","assetId","width","height"}`. En valfri `cropBox` anger ett beskärningsområde. En källsida som utelämnas ur listan tas bort. |
| `objects` | Allt som lagts till eller ändrats. Varje har ett unikt `id`, ett `pageId` från `pages` och en `type`. |
| `document` | `formValues` (efter fältnamn), `deleteFields`, `redactSearch`, `replaceAll`, `bookmarks`, `metadata`, `pageLabels`, `headerFooter`, `bates`, `watermark` och `attachments`. |
| `export` | `flatten`, `scrubMetadata`, `linearize`, `encrypt` (lösenord och behörigheter) och `digitalSignature` (en `cert`-tillgång, dess lösenord, ett fält och valfria skäl, plats och kontakt). |

Geometrin anges i PDF-punkter i den oroterade sidans rum, med origo uppe till vänster. Färger anges som `#rrggbb`. Svaret från `inspect` ger dig de textavsnitt, rutor och xref-nummer du kan bygga på.

Värden för objektets `type`:

| `type` | Syfte |
|--------|---------|
| `textEdit` | Ersätt ett befintligt textavsnitt: `bbox`, `origin`, `dir`, `originalText`, `text`, `font`, `originalFont`, `size`, `color`. |
| `textBox` | Ny text: `rect`, `text`, `font`, `size`, `color`, plus justering, bakgrund, kantlinje, rotation och opacitet. `mode` är `content` eller `annotation`. |
| `image` | En placerad bild: `rect`, `assetId`, rotation, opacitet, beskärning. |
| `whiteout` | En fylld rektangel. Täcker innehåll utan att ta bort det. |
| `link` | Ett klickbart `rect` med en `url` (`http`, `https`, `mailto`) eller ett `page`-mål. |
| `markup` | `highlight`, `underline`, `strikeout` eller `squiggly` över `quads`. |
| `note`, `ink`, `shape`, `stamp`, `measure` | Inbyggda kommentarer: klisterlapp, frihandsstreck, former (rect, ellipse, line, arrow, polyline, polygon, cloud), stämplar och mått. Kommentarer tar en valfri `meta` med kommentarstext, svar och granskningsstatus. |
| `redaction` | Permanent borttagning under `rects`, med `fill` och valfri `overlayText`. |
| `formField` | Ett nytt eller ersatt formulärfält: text, checkbox, radio, combo, list, signature eller button. |
| `annotPatch`, `annotDelete`, `widgetDelete` | Ändra eller ta bort en befintlig kommentar eller widget via `xref`. |

Typsnitt väljs med `family`: ett katalog-id som `noto-sans`, `noto-serif`, `noto-sans-mono`, `helvetica`, `times` eller `courier`, en CJK- eller skriftfamilj, eller `original` för att återanvända ett avsnitts inbäddade typsnitt när det täcker texten. Gränser gäller för sidor, objekt, redigeringsdokumentets storlek och tillagda filer; se `PDF_EDITOR_*`-variablerna i [Konfiguration](/sv/guide/configuration#processing-limits).

Det här dokumentet lägger till en textruta, markerar en rad, maskerar en rektangel och fyller i ett formulärfält på sida 1:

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

Sparresultat kan innehålla `warnings`: objekt med en `code` (till exempel `FONT_FALLBACK`, `TEXT_OVERFLOW`, `SIGNATURE_INVALIDATED`, `REDACT_NO_MATCH`), det `objectId` det gäller och ett meddelande. En varning gör inte att sparningen misslyckas. `replaceSkipped` räknar sök-och-ersätt-träffar som korsade text med olika format, och `readOnlyFilled` namnger skrivskyddade fält som fylldes i ändå.

## Filbibliotek {#file-library}

Persistent fillagring med versionshistorik.

| Metod | Sökväg | Beskrivning |
|--------|------|-------------|
| `POST` | `/api/v1/upload` | Ladda upp filer till arbetsytan (tillfällig bearbetning) |
| `POST` | `/api/v1/files/upload` | Ladda upp filer till det persistenta filbiblioteket |
| `POST` | `/api/v1/files/save-result` | Spara ett verktygsbearbetningsresultat som en ny filversion |
| `GET` | `/api/v1/files` | Lista sparade filer (sidindelat, med sökning) |
| `GET` | `/api/v1/files/:id` | Hämta filmetadata + versionskedja |
| `GET` | `/api/v1/files/:id/download` | Ladda ner fil |
| `GET` | `/api/v1/files/:id/thumbnail` | Hämta 300px JPEG-miniatyr |
| `DELETE` | `/api/v1/files` | Massradera filer och deras versionskedjor (kropp: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/download` | Ladda ner flera filer som en ZIP (kropp: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/restore` | Återställ borttagna filer och deras versionskedjor inom en timme efter borttagningen (kropp: `{ ids: [...] }`) |
| `POST` | `/api/v1/fetch-urls` | Hämta fjärr-URL:er till arbetsytan för URL-baserade importer |
| `POST` | `/api/v1/preview` | Generera en webbläsarkompatibel WebP-förhandsvisning (för HEIC/HEIF/RAW-format) |
| `GET` | `/api/v1/files/:id/preview` | Strömma en cachad eller genererad webbläsarkompatibel förhandsvisning för en sparad PDF, ett Office-dokument, en video- eller ljudfil |
| `POST` | `/api/v1/preview/generate` | Generera en on-demand MP4- eller MP3-förhandsvisning för en uppladdad mediefil utan att spara den först |
| `GET` | `/api/v1/download/:jobId/:filename` | Ladda ner en bearbetad fil från en arbetsyta |

För att automatiskt spara ett verktygsresultat till biblioteket, inkludera `fileId` som ett multipart-formulärfält som refererar till en befintlig biblioteksfil. Det bearbetade resultatet sparas som en ny version.

## Resultatdelning {#result-sharing}

Ett färdigt verktygsresultat kan delas med en offentlig länk. Länken öppnar sidan `/s/<token>`, som inte har något app-skal och inte behöver något konto: token i URL:en är den enda referensen. Tokens är 43-tecken base64url-värden, returneras en gång vid skapandet och lagras som SHA-256-sammandrag, så en databasläsning kan inte spela upp en länk igen.

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `POST` | `/api/v1/result-shares` | Auth | Skapa en länk för en färdig utgång som den som ringer äger. Kropp `{jobId,filename,expiresIn,password?}`; `201` returnerar `{id,token,path,expiresAt,passwordProtected,clamped}` |
| `DELETE` | `/api/v1/result-shares/:id` | Auth | Återkalla en länk. En återkallad länk slutar lösas omedelbart |
| `GET` | `/api/v1/shares/:token` | Publik | Lös metadata, eller `{requiresPassword,expiresAt}` tills länken är upplåst |
| `POST` | `/api/v1/shares/:token/unlock` | Publik | Kontrollera lösenordet och ställ in ett webbläsarbidrag varje timme |
| `GET` | `/api/v1/shares/:token/content` | Publik | Strömma byte för förhandsgranskningen. Rasterbilder inline, andra typer tvingade till en bilaga |
| `GET` | `/api/v1/shares/:token/download` | Publik | Streama bytes som en bilaga |

`expiresIn` är `1h`, `24h` eller `7d`. Förfallotiden överlever aldrig resultatets bevarandedeadline, och `clamped: true` säger att tidsfristen förkortade den. Det valfria lösenordet är 4 till 128 tecken. Fem felaktiga försök låser länken i femton minuter och svarar `429` med `Retry-After`; ett korrekt lösenord sätter ett timbidrag som begränsas av länkens utgång.

Skapa svarar med `404` när jobbet, utdata eller kvarvarande retention är borta och `403` när delning är inaktiverat. Det händer på en instans vars varje besökare är samma begränsade anonyma användare (#778), och på valfria instanser tills någon loggar in (#132). Okända, återkallade, utgångna och svepande länkar svarar alla med `404`, aldrig en annan status som skulle bekräfta att en token existerade. En lösenordsskyddad länk svarar med `401` från innehållet och nedladdningsvägarna tills `unlock` lyckas. `unlock` svarar med `401` för ett fel lösenord, `400` för en felaktig kropp och `404` för en död länk. Revoke svarar med `404` för en saknad eller främmande länk.

Metadata, innehåll och nedladdningsvägar skickar `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` och `X-Robots-Tag: noindex, nofollow`. Sidan `/s/<token>` ställer också in metataggar för `robots` och `referrer`. Ingen hastighetsgräns per rutt är inställd, så den globala begränsningen gäller.


## Hantering av API-nycklar {#api-key-management}

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `POST` | `/api/v1/api-keys` | Auth | Generera ny nyckel - visas en gång |
| `GET` | `/api/v1/api-keys` | Auth | Lista nycklar (name, id, lastUsedAt - inte den råa nyckeln) |
| `DELETE` | `/api/v1/api-keys/:id` | Auth | Ta bort nyckel |

## Team {#teams}

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `GET` | `/api/v1/teams` | Admin (`teams:manage`) | Lista team |
| `POST` | `/api/v1/teams` | Admin (`teams:manage`) | Skapa team |
| `PUT` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Uppdatera team (minst ett fält krävs) |
| `DELETE` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Ta bort team (kan inte ta bort standardteamet eller team med medlemmar) |

## Inställningar {#settings}

Körtidskonfigurationen använder en sluten uppsättning kända nycklar. Läsning kräver `settings:read` och skrivning kräver `settings:write`; säkerhets- och efterlevnadsnycklar kräver dessutom `security:manage` eller `compliance:manage`. Hemliga inställningar kräver fullständig administratörsbehörighet, medan autentiseringsuppgifter och tillstånd som hanteras av särskilda slutpunkter är skrivskyddade här. Massuppdateringar valideras innan något värde skrivs.

| Metod | Sökväg | Beskrivning |
|--------|------|-------------|
| `GET` | `/api/v1/settings` | Hämta alla inställningar |
| `PUT` | `/api/v1/settings` | Massuppdatera inställningar (JSON-kropp med nyckel-värde-par) |
| `GET` | `/api/v1/settings/:key` | Hämta en specifik inställning via nyckel |

Representativa nycklar: `disabledTools` (JSON-array med verktygs-ID:n), `enableExperimentalTools` (booleskt värde), `loginAttemptLimit` (säkerhetspolicy) och `auditRetentionDays` (efterlevnadspolicy). Okända nycklar avvisas.

## Inställningar (per användare) {#preferences}

Per-användarinställningar är separata från instansinställningar. Alla autentiserade användare kan läsa och uppdatera sin egen inställningskarta.

| Metod | Sökväg | Beskrivning |
|--------|------|-------------|
| `GET` | `/api/v1/preferences` | Hämta den aktuella användarens inställningar som `{ "preferences": { ... } }` |
| `PUT` | `/api/v1/preferences` | Infoga eller uppdatera en eller flera inställningsnycklar för den aktuella användaren |

## Sparade verktygsförinställningar {#saved-tool-presets}

En förinställning är ett namngivet inställningsobjekt för ett verktyg, med omfattning som filbiblioteket: användare ser och ändrar sina egna rader och `files:all` når varje ägare. En verktygssida sparar inställningarna den har och laddar tillbaka dem till samma formulär, så `settings` är samma JSON-objekt som verktygsbegäran accepterar. Den är begränsad till 16 KB.

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `GET` | `/api/v1/tool-presets?toolId=<id>` | Auth | Lista användarens förinställningar för ett verktyg, det senaste först |
| `POST` | `/api/v1/tool-presets` | Auth | Spara `{toolId,name,settings}` och returnera `{preset}` med `201` |
| `PATCH` | `/api/v1/tool-presets/:id` | Auth | Byt namn på förinställningen, ersätt dess inställningar eller båda |
| `DELETE` | `/api/v1/tool-presets/:id` | Auth | Ta bort en förinställning och returnera `{ok:true}` |

Namnen är unika per användare och verktyg; en dubblett svarar `409` med `CONFLICT`. En saknad, främmande eller redan raderad förinställning svarar `404` med `NOT_FOUND`, aldrig `403`. Validering avvisar ett okänt verktygs-ID, ett tomt namn eller namn på över 80 tecken, och en nyttolast av icke-objekt eller över 16 KB med `400` och `VALIDATION_ERROR`. Dessa rutter använder den globala begränsningen och anger ingen gräns per rutt.


## Roller {#roles}

Anpassad rollhantering med granulära behörigheter.

Skapande och ändring av roller begränsas av behörighetsinneslutning: den föreslagna eller aktuella rollen får inte överordnas aktören, överskrida aktörens effektiva behörigheter eller bredda aktörens verktygsomfång. API-nyckelomfång ingår i denna kontroll. Att ta bort en anpassad roll kräver även behörighet att tilldela den inbyggda reservrollen `user` som används för dess medlemmar.

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `GET` | `/api/v1/roles` | Admin (`audit:read`) | Lista alla roller med antal användare |
| `POST` | `/api/v1/roles` | Admin (`security:manage`) | Skapa en anpassad roll (`name`, `description`, `permissions`) |
| `PUT` | `/api/v1/roles/:id` | Admin (`security:manage`) | Uppdatera en anpassad roll (kan inte ändra inbyggda roller) |
| `DELETE` | `/api/v1/roles/:id` | Admin (`security:manage`) | Ta bort en anpassad roll (kan inte ta bort inbyggda roller; berörda användare återgår till `user`-rollen) |

Tillgängliga behörigheter (17): `tools:use`, `files:own`, `files:all`, `apikeys:own`, `apikeys:all`, `pipelines:own`, `pipelines:all`, `settings:read`, `settings:write`, `users:manage`, `teams:manage`, `features:manage`, `system:health`, `audit:read`, `compliance:manage`, `webhooks:manage`, `security:manage`.

## Granskningslogg {#audit-log}

Slutpunkt endast för admin för granskning av säkerhetsrelevanta åtgärder.

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `GET` | `/api/v1/audit-log` | Admin (`audit:read`) | Sidindelad granskningslogg med valfria filter |

Frågeparametrar:

| Parameter | Beskrivning |
|-----------|-------------|
| `page` | Sidnummer (standard: 1) |
| `limit` | Poster per sida (standard: 50, max: 100) |
| `action` | Filtrera efter åtgärdstyp (t.ex. `ROLE_CREATED`, `ROLE_DELETED`) |
| `ip` | Filtrera efter käll-IP-adress |
| `from` | Filtrera poster efter detta ISO 8601-datum |
| `to` | Filtrera poster före detta ISO 8601-datum |

## Analys {#analytics}

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `GET` | `/api/v1/config/analytics` | Publik | Hämta den effektiva analyskonfigurationen (PostHog-nyckel, Sentry DSN, samplingsfrekvens). Nycklar, DSN och instans-ID är tomma när analys är avstängt, antingen från kompileringstidsbakningen eller instansens `analyticsEnabled`-inställning. |
| `POST` | `/api/v1/feedback` | Auth | Skicka explicit användarfeedback till det konfigurerade PostHog-projektet som `feedback_submitted`. Rutten respekterar analysgrindpunkten, begränsar antalet inskick, tar bort kontaktfält om inte `contactOk` är true, och accepterar aldrig filinnehåll, filnamn, uppladdningssökvägar eller rå privat feltext. När analys är inaktiverad returnerar den `{ "ok": true, "accepted": false }`. |
| `PUT` | `/api/v1/settings` | Admin (`settings:write`) | Ställ in den instansomfattande opt-outen. Skicka en JSON-kropp `{ "analyticsEnabled": "false" }` för att stänga av analys för alla, eller `"true"` för att slå på den igen. |

## Funktioner / AI-buntar {#features-ai-bundles}

Hantera AI-funktionsbuntar (installera/avinstallera AI-modellpaket i Docker-miljön). Föredra slutpunkten för installation på verktygsnivå när du aktiverar ett verktyg från anpassad automatisering: vissa AI-verktyg behöver mer än en delad bunt, och denna slutpunkt hoppar över redan installerade buntar och köar endast de saknade.

OCR är en valfri förbättring snarare än ett hårt beroende. Dess `fast` Tesseract-nivå fungerar utan ett paket; `POST /api/v1/admin/features/ocr/install` installerar det signerade RapidOCR-paketet för `balanced` och `best` på Linux amd64 eller arm64. Den exakta OCR-körtiden använder CPU på endast CPU- och NVIDIA-värdar och kräver minst 4 GiB effektivt minne (den konfigurerade behållarens cgroup-gräns, annars värdminne). SnapOtter rapporterar `requiredMemoryBytes`, `effectiveMemoryBytes` och en `insufficient-memory`-kompatibilitetsskäl och avvisar en inkompatibel installation före nedladdning. Detta minneskrav gäller inte för `fast`. Paketet är cirka 208-234 MiB att ladda ner och 409-488 MiB installerat, beroende på målet; det signerade indexet binder de exakta storlekarna som tillämpas under installationen.

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `GET` | `/api/v1/features` | Auth | Lista alla funktionsbuntar och deras installationsstatus |
| `POST` | `/api/v1/admin/features/:bundleId/install` | Admin (`features:manage`) | Installera en funktionsbunt (asynkron, returnerar `jobId` för förloppsspårning) |
| `POST` | `/api/v1/admin/tools/:toolId/features/install` | Admin (`features:manage`) | Installera varje bunt som ett verktyg kräver; returnerar köad/överhoppad status per bunt |
| `POST` | `/api/v1/admin/features/:bundleId/uninstall` | Admin (`features:manage`) | Avinstallera en funktionsbunt och rensa upp modellfiler |
| `GET` | `/api/v1/admin/features/disk-usage` | Admin (`features:manage`) | Hämta total diskanvändning för AI-modeller |
| `POST` | `/api/v1/admin/features/import` | Admin (`features:manage`) | Importera ett äldre AI-paket (`file`) eller en signerad offline OCR-version (`index` plus `archive`) |

En luftgap OCR-import måste innehålla releasens signerade `ocr-runtime-index.json` och det matchande plattformsarkivet. SnapOtter tillämpar samma Ed25519-signatur, artefakthash, kompatibilitet, extraktion och röktestkontroller som används av onlineinstallation:

```bash
curl -X POST http://localhost:1349/api/v1/admin/features/import \
  -H "Authorization: Bearer <admin-token>" \
  -F "index=@ocr-runtime-index.json" \
  -F "archive=@ocr-linux-amd64-cpu-py312.tar.gz"
```

Använd `linux-arm64-cpu-py312`-arkivet på arm64. En signerad artefakt för ett annat mål avvisas istället för att installeras.

## Adminåtgärder {#admin-operations}

Driftsslutpunkter för observerbarhet, support, användningsrapportering och backupstatus.

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `GET` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Läs den aktuella körtidsloggnivån |
| `POST` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Ändra körtidsloggnivån (`fatal`, `error`, `warn`, `info`, `debug`, `trace` eller `silent`) |
| `GET` | `/api/v1/metrics` | Admin (`system:health`) | Prometheus-mätvärden i textformat |
| `GET` | `/api/v1/admin/support-bundle` | Admin (`system:health`) | Ladda ner en redigerad diagnostisk support-bunt-ZIP |
| `GET` | `/api/v1/admin/usage` | Admin (`audit:read`) | Data för användningsdashboarden, med valfri `days`-frågeparameter |
| `GET` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Läs metadata för senaste backup och färskhetsstatus |
| `POST` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Registrera en slutförd backup (`type`, valfri `sizeBytes`, valfri `notes`) |

## Enterprise-API:er {#enterprise-apis}

Dessa rutter är licensgrindade av sin relaterade enterprise-funktion. De kräver fortfarande den angivna SnapOtter-behörigheten.

**Inbyggd administratör med full behörighet** betyder att den autentiserade aktören har rollen `admin` och hela den effektiva uppsättningen administratörsbehörigheter. Ett API-nyckelomfång som saknar någon administratörsbehörighet kvalificerar inte.

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `GET` | `/api/v1/enterprise/audit/export` | Admin (`audit:read`) | Exportera granskningsposter som JSON eller CSV med filter |
| `GET` | `/api/v1/enterprise/config/export` | Inbyggd administratör med full behörighet | Exportera redigerad instanskonfiguration, anpassade roller och team |
| `POST` | `/api/v1/enterprise/config/import` | Inbyggd administratör med full behörighet | Importera konfiguration, med valfri torrkörning |
| `GET` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Läs konfigurerad CIDR-tillåtningslista |
| `PUT` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Uppdatera CIDR-tillåtningslista med förhindrande av självutlåsning |
| `GET` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Lista rättsliga spärrar för användare och team |
| `PUT` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Applicera eller häv en rättslig spärr på en användare eller ett team |
| `POST` | `/api/v1/enterprise/scim/token` | Inbyggd administratör med full behörighet | Generera en SCIM-bärartoken, returneras en gång |
| `DELETE` | `/api/v1/enterprise/scim/token` | Inbyggd administratör med full behörighet | Återkalla den aktuella SCIM-bärartoken |
| `GET` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | Läs SIEM-vidarebefordringskonfiguration |
| `PUT` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | Uppdatera SIEM-vidarebefordringskonfiguration |
| `GET` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Lista webhook-destinationer |
| `POST` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Skapa en webhook-destination |
| `PUT` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Uppdatera en webhook-destination |
| `DELETE` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Ta bort en webhook-destination |
| `POST` | `/api/v1/enterprise/webhooks/:index/test` | Admin (`webhooks:manage`) | Skicka en test-webhook-nyttolast |
| `POST` | `/api/v1/enterprise/users/:id/export` | Admin (`compliance:manage`) | Starta ett GDPR-användarexportjobb |
| `GET` | `/api/v1/enterprise/users/:id/export/:jobId` | Admin (`compliance:manage`) | Läs GDPR-exportstatus och nedladdnings-URL |
| `DELETE` | `/api/v1/enterprise/users/:id/purge` | Admin (`compliance:manage`; målbehörighet) | Rensa permanent en användares data efter bekräftelse |
| `DELETE` | `/api/v1/enterprise/teams/:id/purge` | Admin (`compliance:manage`; behörighet över alla medlemmar) | Rensa permanent ett teams data efter bekräftelse |
| `GET` | `/api/v1/admin/version` | Admin (`system:health`) | Läs metadata för app-, build-, Node- och schemaversion |
| `GET` | `/api/v1/admin/migrations/pending` | Admin (`system:health`) | Jämför paketerade migreringar med tillämpade migreringar |
| `GET` | `/api/v1/admin/upgrade-check` | Admin (`system:health`) | Kör kontroller av uppgraderingsberedskap |

### SCIM 2.0 {#scim-2-0}

SCIM-upptäcktsslutpunkter är publika. Användar- och gruppslutpunkter kräver SCIM-bärartoken som genererades ovan. Äldre oversionerade token är ogiltiga och måste utfärdas på nytt som `so_scim_v2_...`-token av en inbyggd administratör med full behörighet.

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `GET` | `/api/v1/scim/v2/ServiceProviderConfig` | Publik | SCIM-serverfunktioner |
| `GET` | `/api/v1/scim/v2/Schemas` | Publik | SCIM-schemaupptäckt |
| `GET` | `/api/v1/scim/v2/ResourceTypes` | Publik | SCIM-resurstypsupptäckt |
| `GET` | `/api/v1/scim/v2/Users` | SCIM-token | Lista användare, med valfritt SCIM-filter |
| `POST` | `/api/v1/scim/v2/Users` | SCIM-token | Skapa en användare |
| `GET` | `/api/v1/scim/v2/Users/:id` | SCIM-token | Hämta en användare |
| `PUT` | `/api/v1/scim/v2/Users/:id` | SCIM-token | Ersätt en användare |
| `DELETE` | `/api/v1/scim/v2/Users/:id` | SCIM-token | Mjukt inaktivera en användare |
| `GET` | `/api/v1/scim/v2/Groups` | SCIM-token | Lista team som SCIM-grupper |
| `POST` | `/api/v1/scim/v2/Groups` | SCIM-token | Skapa ett team |
| `GET` | `/api/v1/scim/v2/Groups/:id` | SCIM-token | Hämta ett team |
| `PUT` | `/api/v1/scim/v2/Groups/:id` | SCIM-token | Ersätt ett team och gruppmedlemskap |
| `DELETE` | `/api/v1/scim/v2/Groups/:id` | SCIM-token | Ta bort ett team |

## Memmallar {#meme-templates}

Stödjande API för memgeneratorverktyget.

| Metod | Sökväg | Åtkomst | Beskrivning |
|--------|------|--------|-------------|
| `GET` | `/api/v1/meme-templates` | Auth | Lista alla tillgängliga memmallar med textrutepositioner |
| `GET` | `/api/v1/meme-templates/full/:filename` | Auth | Servera mallbild i full storlek |
| `GET` | `/api/v1/meme-templates/thumbs/:filename` | Auth | Servera mallminiatyr |
| `GET` | `/api/v1/meme-templates/fonts/:filename` | Auth | Servera typsnittsfil som används för rendering av memtext |

## Felsvar {#error-responses}

Alla fel returnerar JSON:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

| Status | Betydelse |
|--------|---------|
| 400 | Ogiltig förfrågan / validering misslyckades |
| 401 | Inte autentiserad |
| 403 | Otillräckliga behörigheter |
| 404 | Resurs hittades inte |
| 413 | Filen för stor (se `MAX_UPLOAD_SIZE_MB`) |
| 422 | Bearbetning misslyckades efter validering |
| 429 | Hastighetsbegränsad (se `RATE_LIMIT_PER_MIN`) |
| 409 | Nödvändig AI-funktionsbunt är inte installerad (`FEATURE_NOT_INSTALLED`) |
| 500 | Internt serverfel |
| 503 | Servern kan inte lagra uppladdningen eller resultatet, eller kan inte köra motorn den behöver. `code` anger vilket. Ett lagringsfel är ett av `workspace-cap` (uppladdningen får inte plats i det återstående lagringsutrymmet för arbetsytan), `disk-free-floor` (disken ligger under gränsen för ledigt utrymme), `storage-full`, `storage-not-writable`, `storage-write-failed` eller `storage-unavailable` (det lokala filsystemet eller S3-tjänsten går inte att nå). `ENGINE_UNAVAILABLE` betyder att en avkodare, ffprobe eller qpdf inte kunde köras. Försök igen efter en kort stund. Ett lagringsfel försvinner när utrymme frigörs eller lagringstjänsten återhämtar sig; `ENGINE_UNAVAILABLE` försvinner när en administratör reparerar eller installerar om motorn. |
