---
description: "Referensi REST API lengkap. Endpoint tool, pemrosesan batch, pipeline, pustaka file, autentikasi, tim, dan operasi admin."
i18n_source_hash: 2be5240e2303
i18n_provenance: human
i18n_output_hash: 02fb36cbf236
i18n_hash_version: 2
---

# Referensi REST API {#rest-api-reference}

Dokumentasi API interaktif dengan contoh request/response tersedia di [http://localhost:1349/api/docs](http://localhost:1349/api/docs).

Spesifikasi yang dapat dibaca mesin:
- `/api/v1/openapi.yaml` - Spesifikasi OpenAPI 3.1
- `/llms.txt` - Ringkasan ramah LLM
- `/llms-full.txt` - Dokumentasi lengkap ramah LLM

## Batas laju {#rate-limits}

Setiap operasi berada di balik pembatas laju global, jadi endpoint mana pun dapat mengembalikan `429` saat klien melewati jendelanya, bahkan jika operasi tidak menetapkan batasnya sendiri. Operasi dengan batas sendiri juga mencantumkan `429` di responsnya. Header `Retry-After` menunjukkan kapan harus mencoba lagi.

## Autentikasi {#authentication}

Semua endpoint memerlukan autentikasi kecuali `AUTH_ENABLED=false`.

### Token Sesi {#session-token}

Pada instalasi baru, akun bawaan `admin` harus mengganti kata sandinya sebelum panggilan tool di bawah dapat berjalan. Lihat [Login pertama](#first-login).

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

Sesi kedaluwarsa setelah 7 hari (dapat dikonfigurasi melalui `SESSION_DURATION_HOURS`).

### Login pertama {#first-login}

Sampai akun bawaan `admin` mengganti kata sandinya, token sesinya mendapat `403` dengan kode galat `MUST_CHANGE_PASSWORD` dari sebagian besar endpoint, termasuk panggilan tool dan pembuatan kunci API. Hal yang sama berlaku untuk akun mana pun yang kata sandinya telah direset oleh admin. Respons login menandainya dengan `user.mustChangePassword: true`. Ganti kata sandi menggunakan token sesi dari login:

```bash
curl -X POST http://localhost:1349/api/auth/change-password \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"admin","newPassword":"<new-password>"}'
```

Sesi yang mengirim permintaan tetap berlaku. Semua sesi lain untuk akun tersebut dikeluarkan dan semua kunci API-nya dicabut. Mengatur `SKIP_MUST_CHANGE_PASSWORD=true` mematikan persyaratan ini; ini ditujukan untuk CI dan pengembangan.

### Kunci API {#api-keys}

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

Kunci diberi awalan `si_` dan disimpan sebagai hash scrypt - kunci mentah ditampilkan sekali dan tidak pernah dapat diambil kembali.

### Endpoint Autentikasi {#auth-endpoints}

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `POST` | `/api/auth/login` | Publik | Login, dapatkan token sesi |
| `POST` | `/api/auth/logout` | Auth | Hancurkan sesi saat ini |
| `GET` | `/api/auth/session` | Auth | Validasi sesi saat ini |
| `POST` | `/api/auth/change-password` | Auth | Ubah kata sandi sendiri (membatalkan semua sesi lain + kunci API) |
| `GET` | `/api/auth/users` | Admin | Daftar semua pengguna |
| `POST` | `/api/auth/register` | Admin (`users:manage`; otoritas peran yang diusulkan) | Buat pengguna baru |
| `PUT` | `/api/auth/users/:id` | Admin (`users:manage`; otoritas target) | Perbarui peran atau tim pengguna |
| `POST` | `/api/auth/users/:id/reset-password` | Admin (`users:manage`; otoritas target) | Atur ulang kata sandi pengguna |
| `DELETE` | `/api/auth/users/:id` | Admin (`users:manage`; otoritas target) | Hapus pengguna |
| `GET` | `/api/v1/config/auth` | Publik | Periksa apakah autentikasi diaktifkan dan metode SSO mana yang tersedia |
| `POST` | `/api/auth/mfa/enroll` | Auth | Mulai pendaftaran TOTP MFA. Memerlukan fitur enterprise `mfa` |
| `POST` | `/api/auth/mfa/verify` | Auth | Konfirmasi pendaftaran MFA dengan kode TOTP |
| `POST` | `/api/auth/mfa/complete` | Publik | Selesaikan tantangan login MFA yang tertunda |
| `POST` | `/api/auth/mfa/disable` | Auth | Nonaktifkan MFA untuk pengguna saat ini |
| `POST` | `/api/auth/users/:id/mfa/reset` | Admin (`users:manage`; otoritas target) | Atur ulang MFA untuk seorang pengguna |
| `GET` | `/api/auth/oidc/login` | Publik | Mulai login OIDC ketika OIDC diaktifkan |
| `GET` | `/api/auth/oidc/callback` | Publik | Callback otorisasi OIDC |
| `GET` | `/api/auth/saml/metadata` | Publik | XML metadata SP SAML ketika SAML diaktifkan |
| `GET` | `/api/auth/saml/login` | Publik | Mulai login SAML |
| `POST` | `/api/auth/saml/callback` | Publik | Layanan konsumen asersi SAML |

Ketika MFA diaktifkan untuk seorang pengguna, `POST /api/auth/login` mengembalikan `{"requiresMfa":true,"mfaToken":"..."}` alih-alih token sesi. Kirim `mfaToken` tersebut ditambah kode TOTP atau kode pemulihan ke `/api/auth/mfa/complete`.

`GET /api/v1/config/auth` returns `authEnabled`, `authMode`, `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled`, `toolPresetsEnabled` and `ssoEnforced` on every instance. `authMode` is `required`, `optional`, `disabled` or `sso`, and `breakGlassActive` reports whether an SSO-only instance has its time-limited local recovery window open. `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled` and `toolPresetsEnabled` are false on a no-login instance whose restricted anonymous role withholds the shared file library, saved pipelines, API keys, job history and cancellation, or tool presets. `authOptional` is true when the app stays open without a login and still shows a sign-in entry. OIDC adds `oidcEnabled`, `oidcProviderName` (null when unset) and `oidcLoginUrl` only when OIDC is enabled. SAML adds `samlEnabled`, `samlProviderName` and `samlLoginUrl` only when SAML is enabled and licensed. `defaultCredentialsActive` is present only when authentication is enabled. When authentication is disabled, or when it is optional and nobody has signed in, `anonymousRole` and `anonymousPermissions` describe the synthetic user. `ssoEnforced` stays false unless the instance is licensed for SSO enforcement.

### Izin {#permissions}

| Izin | Admin | Pengguna |
|-----------|:-----:|:----:|
| Gunakan tool | ✓ | ✓ |
| File/pipeline/kunci API milik sendiri | ✓ | ✓ |
| Lihat file/pipeline/kunci semua pengguna | ✓ | - |
| Tulis pengaturan | ✓ | - |
| Kelola pengguna & tim | ✓ | - |
| Kelola branding | ✓ | - |

## Pemeriksaan Kesehatan {#health-check}

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `GET` | `/api/v1/health` | Publik | Pemeriksaan kesehatan dasar. Mengembalikan `{"status":"healthy","version":"..."}` dengan 200, atau `{"status":"unhealthy"}` dengan 503 jika basis data tidak dapat dijangkau. |
| `GET` | `/api/v1/readyz` | Publik | Probe kesiapan. Memeriksa PostgreSQL, Redis, ruang disk, dan S3 ketika dikonfigurasi. Mengembalikan 503 ketika instans tidak seharusnya menerima lalu lintas. |
| `GET` | `/api/v1/admin/health` | Admin (`system:health`) | Diagnostik terperinci termasuk waktu aktif, mode penyimpanan, status basis data, keadaan antrean, dan ketersediaan GPU. |

## Menggunakan Tool {#using-tools}

Setiap tool mengikuti pola yang sama:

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

`<section>` adalah salah satu dari `image`, `video`, `audio`, `pdf`, atau `files`.

- Unggahan bersifat `multipart/form-data`.
- `settings` adalah string JSON dengan opsi spesifik tool.
- `clientJobId` adalah field formulir opsional untuk korelasi progres yang disediakan pemanggil.
- `fileId` adalah field formulir opsional yang mereferensikan item pustaka file yang sudah ada. Ketika hadir, keluaran yang diproses disimpan sebagai versi baru dan response menyertakan `savedFileId`.
- **Tool cepat** biasanya mengembalikan JSON 200: `{"jobId":"...","downloadUrl":"/api/v1/download/<jobId>/<filename>","originalSize":1234,"processedSize":567}`. Ambil file yang diproses dari `downloadUrl`.
- **Setiap tool yang diantrekan** dapat mengembalikan JSON 202 jika berjalan lama atau melampaui jendela tunggu sinkron: `{"jobId":"...","async":true,"statusUrl":"/api/v1/jobs/<jobId>","progressUrl":"/api/v1/jobs/<jobId>/progress"}`. Header `Location` membawa `statusUrl` yang sama. Sambungkan ke SSE untuk progres, atau polling [Status job](#job-status), lalu unduh setelah selesai (lihat [Pelacakan Progres](#progress-tracking)).
- **Batch** mengembalikan arsip ZIP yang dialirkan secara langsung (dengan header `X-Job-Id`) untuk tool yang terdaftar di registri batch generik.

## Referensi Tool {#tools-reference}

### Preset Konversi {#conversion-presets}

Katalog bersama menyertakan 121 endpoint preset konversi khusus seperti `jpg-to-png`, `mov-to-mp4`, `m4a-to-mp3`, `pdf-to-jpg`, dan `excel-to-csv`. Preset adalah rute tool kelas satu:

`POST /api/v1/tools/<section>/<presetId>`

Setiap preset mengunci format keluaran dan mendelegasikan ke tool dasar seperti `convert`, `convert-video`, `extract-audio`, `convert-audio`, `image-to-pdf`, `pdf-to-image`, `svg-to-raster`, atau `convert-spreadsheet`. Lihat [Preset Konversi](/id/tools/conversion-presets) untuk tabel rute lengkap dan pengaturan opsional.

Preset kompresi bekerja dengan cara yang sama. `compress-image-to-20kb`, `compress-image-to-50kb`, `compress-image-to-100kb`, `compress-image-to-200kb` dan `compress-image-to-500kb` menjalankan `compress`; `compress-pdf-to-100kb`, `compress-pdf-to-200kb`, `compress-pdf-to-500kb`, `compress-pdf-to-1mb` dan `compress-pdf-to-2mb` menjalankan `compress-pdf`. Masing-masing mengunci `mode` ke `targetSize` dan `targetSizeKb` ke ukuran yang tertera pada namanya. Kelima path `compress-image-to-*kb` sudah deprecated tetapi masih berfungsi. Panggil `compress` dengan `{"mode":"targetSize","targetSizeKb":N}` sebagai gantinya.

### Esensial {#essentials}

| ID Tool | Nama | Pengaturan utama |
|---------|------|-------------|
| `resize` | Resize | `width`, `height` (piksel, atau ukuran fisik saat `unit` adalah `cm`/`mm`/`in`), `unit` (`px`/`cm`/`mm`/`in`), `dpi` (1-2400, default 300), `fit` (cover/contain/fill/inside/outside), `percentage`, `withoutEnlargement`, `preset` (23 ID kanvas media sosial), `background` (warna padding hex untuk contain) |
| `crop` | Crop | `left`, `top`, `width`, `height`, `unit` (px/persen) |
| `document-scanner` | Pindai Dokumen | `corners` (percent), `mode` (color/grayscale/black-white), `maxDimension` |
| `rotate` | Rotate & Flip | `angle`, `horizontal` (bool), `vertical` (bool), `transparent` (bool; hanya PNG/WebP/AVIF/TIFF/JXL, JPEG/GIF tetap hitam) |
| `convert` | Convert | `format` (jpg/png/webp/avif/tiff/gif/heic/heif), `quality` |
| `compress` | Compress | `mode` (quality/targetSize), `quality` (1–100), `targetSizeKb` |
| `signature-for-forms` | Tanda Tangan untuk Formulir | `width`, `height`, `background` (white/transparent), `format` (png/jpeg), `maxSizeKb`, `threshold` (1-254) |

### Optimasi {#optimization}

| ID Tool | Nama | Pengaturan utama |
|---------|------|-------------|
| `optimize-for-web` | Optimize for Web | `format` (webp/jpeg/avif/png), `quality`, `maxWidth`, `maxHeight`, `progressive`, `stripMetadata` |
| `optimize-svg` | Optimasi SVG | `precision` (0-8), `multipass` (bool), `removeMetadata` (bool), `pretty` (bool) |
| `strip-metadata` | Strip Metadata | - |
| `edit-metadata` | Edit Metadata | `title`, `description`, `author`, `copyright`, `keywords`, `gps` (lat/lon), `dateTime` |
| `image-dpi` | Atur DPI Gambar | `dpi` (1-2400, preset 72/96/150/300/600), `mode` (metadataOnly/resample) |
| `bulk-rename` | Bulk Rename | `pattern` (mendukung `{n}`, `{date}`, `{original}`), `startIndex`, `padding` |
| `image-to-pdf` | Image to PDF | `pageSize` (A4/Letter/...), `orientation`, `margin`, `targetSize` ({value, unit}) |
| `favicon` | Favicon Generator | `padding`, `backgroundColor`, `borderRadius` - menghasilkan semua ukuran standar |

### Penyesuaian {#adjustments}

| ID Tool | Nama | Pengaturan utama |
|---------|------|-------------|
| `adjust-colors` | Adjust Colors | `brightness`, `contrast`, `exposure`, `saturation`, `temperature`, `tint`, `hue`, `sharpness`, `red`, `green`, `blue`, `effect` (none/grayscale/sepia/invert) |
| `sharpening` | Sharpening | `method` (adaptive/unsharp-mask/high-pass), `sigma`, `m1`, `m2`, `x1`, `y2`, `y3`, `amount`, `radius`, `threshold`, `strength`, `kernelSize` (3/5), `denoise` (off/light/medium/strong) |
| `replace-color` | Replace Color | `sourceColor`, `targetColor` (pengganti), `makeTransparent`, `tolerance` |
| `color-blindness` | Color Blindness Simulation | `simulationType` (protanopia/deuteranopia/tritanopia/protanomaly/deuteranomaly/tritanomaly/achromatopsia/blueConeMonochromacy, default "deuteranomaly") |
| `duotone` | Duotone | `shadow` (hex), `highlight` (hex), `intensity` (0-100) |
| `pixelate` | Pixelate | `blockSize` (2-128), `region` ({left, top, width, height} untuk pikselasi parsial) |
| `vignette` | Vignette | `strength` (0.1-1), `color` (hex), `radius`, `softness`, `roundness`, `centerX`, `centerY` |

### Tool AI {#ai-tools}

Semua tool AI berjalan di perangkat keras Anda: CPU secara default, atau NVIDIA CUDA ketika GPU NVIDIA yang didukung tersedia. Akselerasi iGPU Intel/AMD melalui VA-API, Quick Sync, atau OpenCL saat ini tidak didukung untuk inferensi AI. Tidak memerlukan internet.

| ID Tool | Nama | Model AI | Pengaturan utama |
|---------|------|---------|-------------|
| `remove-background` | Remove Background | rembg (BiRefNet / U2-Net) | Fase 1: `model`, `edgeRefine` (0-3), `decontaminate`. Fase 2 (`/api/v1/tools/image/remove-background/effects`), `/batch`, dan pipeline: `backgroundType` (transparent/color/gradient/blur, ditambah image pada `/effects`), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurEnabled`, `blurIntensity`, `shadowEnabled`, `shadowOpacity`, `outputFormat` (png/webp/avif) |
| `remove-gif-background` | Hapus Latar Belakang GIF | rembg, frame demi frame | `model`, `outputFormat` (webp/gif/apng), `backgroundType` (transparent/color/gradient/blur/image), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurIntensity` (0-100), `shadowEnabled`, `shadowOpacity` (0-100), `edgeRefine` (0-3), `decontaminate` |
| `upscale` | Image Upscaling | RealESRGAN | `scale` (2/4), `model`, `faceEnhance`, `denoise`, `format`, `quality` |
| `erase-object` | Object Eraser | LaMa (ONNX) | Mask dikirim sebagai bagian file kedua (fieldname `mask`), `format`, `quality` |
| `ocr` | OCR / Ekstraksi Teks | Tesseract (cepat); RapidOCR + PP-OCR ONNX (seimbang/terbaik) | `quality` (cepat/seimbang/terbaik), `language`, `enhance` |
| `blur-faces` | Face / PII Blur | MediaPipe | `blurRadius`, `sensitivity` |
| `smart-crop` | Smart Crop | MediaPipe + Sharp | `mode` (subject/face/trim), `strategy` (attention/entropy), `width`, `height`, `padding`, `facePreset` (closeup/head-shoulders/upper-body/half-body), `sensitivity`, `threshold`, `padToSquare`, `padColor`, `targetSize`, `quality` |
| `remove-text-watermark` | Hapus Watermark Teks | LaMa (ONNX) + Tesseract / RapidOCR | `regions`, `detect`, `sensitivity`, `padding`, `detector` (fast/balanced/best), `language`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `product-photo-finish` | Penyelesaian Foto Produk | rembg (BiRefNet) + Sharp | `margin`, `liftStrength`, `backdrop` (keep/color), `backgroundColor`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `image-enhancement` | Image Enhancement | Berbasis analisis | `mode` (auto/exposure/contrast/color/sharpness), `strength` |
| `enhance-faces` | Face Enhancement | GFPGAN / CodeFormer | `model` (gfpgan/codeformer), `strength`, `sensitivity`, `centerFace` |
| `colorize` | AI Colorization | DDColor | `intensity`, `model` |
| `alt-text` | AI Alt Text | Salesforce BLIP | `length` (short/medium/detailed), `style` (neutral/descriptive) |
| `noise-removal` | Noise Removal | Denoising bertingkat | `tier` (quick/balanced/quality/maximum), `strength`, `detailPreservation`, `colorNoise`, `format`, `quality` |
| `red-eye-removal` | Red Eye Removal | Landmark wajah + analisis warna | `sensitivity`, `strength` |
| `restore-photo` | Photo Restoration | Pipeline multi-langkah | `mode` (auto/light/heavy), `scratchRemoval`, `faceEnhancement`, `fidelity`, `denoise`, `denoiseStrength`, `colorize` |
| `passport-photo` | Passport Photo | Landmark MediaPipe | Alur dua fase. Analyze menggunakan multipart `file`; generate menggunakan JSON dengan `countryCode`, `bgColor`, `printLayout` (none/4x6/a4), landmark, dimensi gambar |
| `content-aware-resize` | Content-Aware Resize | Seam carving (caire) | `width`, `height`, `protectFaces`, `blurRadius`, `sobelThreshold`, `square` |
| `transparency-fixer` | PNG Transparency Fixer | BiRefNet HR-matting | `defringe` (0-100), `outputFormat` (png/webp) |
| `background-replace` | Background Replace | rembg (BiRefNet) | `backgroundType` (color/gradient), `color` (hex), `gradientColor1`, `gradientColor2`, `gradientAngle`, `feather` (0-20), `format` (png/webp) |
| `blur-background` | Blur Background | rembg (BiRefNet) | `intensity` (1-100), `feather` (0-20), `format` (png/webp) |
| `ai-canvas-expand` | AI Canvas Expand | LaMa (outpainting) | `extendTop`, `extendRight`, `extendBottom`, `extendLeft` (px), `tier` (fast/balanced/high), `format`, `quality` |

### Watermark & Overlay {#watermark-overlay}

| ID Tool | Nama | Pengaturan utama |
|---------|------|-------------|
| `watermark-text` | Text Watermark | `text`, `font`, `fontSize`, `color`, `opacity`, `position`, `rotation`, `tile` |
| `watermark-image` | Image Watermark | `opacity`, `position`, `scale` - file kedua adalah watermark |
| `text-overlay` | Text Overlay | `text`, `font`, `fontSize`, `color`, `x`, `y`, `background`, `padding`, `borderRadius` |
| `compose` | Image Composition | `x`, `y`, `opacity`, `blend` - file kedua dilapiskan di atas |
| `meme-generator` | Meme Generator | `templateId`, `textLayout` (top-bottom/top-only/bottom-only/center/side-by-side), `textBoxes` ([{id, text}]), `fontFamily` (anton/arial-black/comic-sans/montserrat/bebas-neue/permanent-marker/roboto), `fontSize`, `textColor`, `strokeColor`, `textAlign`, `allCaps`. Mendukung mode template (body JSON dengan `templateId`) atau mode gambar kustom (multipart dengan file). |
| `annotate` | Anotasi Gambar | Overlay PNG transparan opsional (`file` kedua) atau `annotations` deklaratif (`arrow`, `rect`, `ellipse`, `line`, `text`, `blur`), `format` (auto/png/jpeg/webp/avif/tiff), `quality` (1-100) |

### Utilitas {#utilities}

| ID Tool | Nama | Pengaturan utama |
|---------|------|-------------|
| `info` | Image Info | - (mengembalikan width, height, format, size, channels, hasAlpha, DPI, EXIF) |
| `compare` | Image Compare | `mode` (side-by-side/overlay/diff), `diffThreshold` - file kedua adalah target perbandingan |
| `find-duplicates` | Find Duplicates | `threshold` (jarak perceptual hash, default 8) - multi-file |
| `color-palette` | Color Palette | `count` (jumlah warna dominan), `format` (hex/rgb) |
| `qr-generate` | QR Code Generator | `data`, `size`, `margin`, `colorDark`, `colorLight`, `errorCorrectionLevel`, `dotStyle`, `cornerStyle`, `logo` (file opsional) |
| `barcode-read` | Barcode Reader | - (mendeteksi otomatis QR, EAN, Code128, DataMatrix, dll.) |
| `image-to-base64` | Image to Base64 | `format` (data-uri/plain), `mimeType` |
| `html-to-image` | HTML to Image | `url`, `format` (png/jpg/webp), `quality`, `fullPage`, `devicePreset` (desktop/tablet/mobile/custom), `viewportWidth`, `viewportHeight` |
| `histogram` | Histogram | `scale` (linear/log) - mengembalikan grafik histogram RGB + statistik per kanal |
| `lqip-placeholder` | LQIP Placeholder | `width` (4-64), `blur`, `strategy` (blur/pixelate/solid), `format` (webp/png/jpeg), `quality` |
| `barcode-generate` | Barcode Generator | `text`, `type` (code128/ean13/upca/code39/itf14/datamatrix), `scale` (1-8), `includeText` (bool). Body JSON, tanpa unggah file. |
| `aspect-ratio-calculator` | Kalkulator rasio aspek | `width`, `height`, `newWidth`, `newHeight`, `round` (bool). Body JSON, tanpa unggah file; mengembalikan nilai yang hilang. |

### Tata Letak & Komposisi {#layout-composition}

| ID Tool | Nama | Pengaturan utama |
|---------|------|-------------|
| `collage` | Collage / Grid | `template`, `gap`, `backgroundColor`, `borderRadius` - multi-file |
| `stitch` | Stitch / Combine | `direction` (horizontal/vertical/grid), `gap`, `backgroundColor`, `alignment` - multi-file |
| `split` | Image Splitting | `mode` (grid/rows/cols), `rows`, `cols`, `tileWidth`, `tileHeight` |
| `multi-photo-extract` | Ekstrak foto | `backgroundTolerance` (1-255), `minArea` (0.1-50, percent of page), `maxPhotos` (1-50), `padding` (0-200 px), `outputFormat` (png/jpg/webp), `quality` (1-100) |
| `border` | Border & Frame | `width`, `color`, `style` (solid/gradient/pattern), `borderRadius`, `padding`, `shadow` |
| `beautify` | Beautify Screenshot | `backgroundType` (solid/linear-gradient/radial-gradient/image/transparent), `gradientStops`, `padding`, `borderRadius`, `shadowPreset`, `frame` (none/macos-light/macos-dark/windows-light/windows-dark/browser-light/browser-dark/iphone/macbook/ipad/...), `socialPreset` (none/twitter/linkedin/instagram-square/instagram-story/facebook/producthunt), `watermarkText`, `outputFormat` |
| `mockup-generator` | Generator Mockup | `template` (iphone/ipad/macbook/phone-tilted/monitor/poster-frame/poster-angled/mug/tshirt/custom), `customCorners`, `fit` (cover/contain/stretch), `backgroundType`, `padding`, `shadowPreset`, `outputFormat` |
| `circle-crop` | Circle Crop | `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `rounded-crop` | Potong Membulat | `shape` (rounded-square/squircle), `cornerRadius` (0-50, persen dari sisi terpendek), `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `image-pad` | Image Pad | `target` (16:9/9:16/1:1/4:3/3:4/custom), `ratioW`, `ratioH`, `background` (color/transparent/blur), `color` (hex), `padding` (0-50%) |
| `sprite-sheet` | Sprite Sheet | `columns` (1-16), `padding`, `background` (hex), `format` (png/webp/jpeg), `quality` - multi-file (2-64 gambar) |

### Format & Konversi {#format-conversion}

| ID Tool | Nama | Pengaturan utama |
|---------|------|-------------|
| `svg-to-raster` | SVG to Raster | `format` (png/jpeg/webp/avif/tiff/gif/heif), `width`, `height`, `scale`, `dpi`, `background` |
| `vectorize` | Image to SVG | `colorMode` (bw/color), `threshold`, `colorPrecision`, `filterSpeckle`, `pathMode` (none/polygon/spline) |
| `gif-tools` | GIF Tools | `mode` (resize/optimize/speed/reverse/extract/rotate), `width`, `height`, `percentage`, `colors` (2/4/16/256), `dither`, `effort`, `speedFactor`, `extractMode` (single/range/all), `frameNumber`, `frameStart`, `frameEnd`, `extractFormat` (png/webp), `angle` (90/180/270), `flipH`, `flipV`, `loop` |
| `gif-webp` | GIF/WebP Converter | `quality` (1-100), `lossless` (bool), `resizePercent` (10-100) |

### Tool Video {#video-tools}

| ID Tool | Nama | Pengaturan utama |
|---------|------|-------------|
| `convert-video` | Convert Video | `format` (mp4/mov/webm/avi/mkv), `quality` (high/balanced/small) |
| `compress-video` | Compress Video | `mode` (quality/targetSize), `quality` (light/balanced/strong), `resolution` (original/1080p/720p/480p), `targetSizeKb` |
| `trim-video` | Trim Video | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS`, `precise` (bool, potongan akurat per frame) |
| `mute-video` | Mute Video | - |
| `video-to-gif` | Video to GIF | `fps` (1-30), `width`, `startS`, `durationS` (maks 60d) |
| `resize-video` | Resize Video | `width`, `height`, `preset` (custom/2160p/1440p/1080p/720p/480p/360p) |
| `crop-video` | Crop Video | `width`, `height`, `x`, `y` |
| `rotate-video` | Rotate Video | `transform` (cw90/ccw90/180/hflip/vflip) |
| `change-fps` | Change FPS | `fps` (1-120) |
| `interpolate-video` | Interpolasi Video | `mode` (fps/multiplier), `fps` (1-240), `multiplier` (2/4), `quality` (standard/high) |
| `upscale-video` | Perbesar Video | `scale` (2/4) |
| `video-color` | Video Color | `brightness`, `contrast`, `saturation`, `gamma` |
| `video-speed` | Video Speed | `factor` (0.25-4), `keepPitch` (bool) |
| `reverse-video` | Reverse Video | - (maks 5 menit secara default; `REVERSE_VIDEO_MAX_DURATION_S`) |
| `video-loudnorm` | Normalize Audio | - (EBU R128) |
| `aspect-pad` | Aspect Pad | `target` (16:9/9:16/1:1/4:5/4:3/3:4/custom), `ratioW`, `ratioH`, `fill` (pad/blur/crop), `color` (hex), `blur` (2-50) |
| `blur-pad` | Blur Pad | `target` (16:9/9:16/1:1/4:3/3:4), `blur` (2-50) |
| `watermark-video` | Watermark Video | `text`, `position`, `fontSize`, `opacity`, `color` |
| `stabilize-video` | Stabilize Video | `smoothing` (5-60, dalam frame) |
| `gif-to-video` | GIF to Video | `format` (mp4/webm/mov) |
| `video-to-webp` | Video to WebP | `fps`, `width`, `quality`, `loop` (bool) |
| `video-to-avif` | Video ke AVIF | `fps` (1-30), `width` (64-1280), `startS`, `durationS` (maks 60d), `quality` (1-100), `loop` (bool) |
| `video-to-frames` | Video to Frames | `mode` (all/nth/timestamps), `n`, `timestamps`, `format` (png/jpg) |
| `merge-videos` | Merge Videos | - (multi-file, dinormalisasi ke resolusi video pertama) |
| `replace-audio` | Replace Audio | - (file video + audio, dua file) |
| `burn-subtitles` | Burn Subtitles | `fontSize` (8-72) - file video + subtitle |
| `embed-subtitles` | Embed Subtitles | `language` (kode ISO 639-2/B) - file video + subtitle |
| `extract-subtitles` | Extract Subtitles | - (menghasilkan SRT) |
| `convert-subtitles` | Konversi Subtitle | `format` (srt/vtt/ass), `encoding` (auto/utf-8/windows-1252/windows-1250/windows-1251/windows-1256/iso-8859-2/gb18030/big5/shift_jis/euc-kr) |
| `images-to-video` | Images to Video | `secondsPerImage` (0.5-10), `resolution` (1080p/720p/square), `fps` - multi-file |
| `video-metadata` | Clean Video Metadata | - |
| `auto-subtitles` | Auto Subtitles (AI) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `format` (srt/vtt) |
| `extract-audio` | Extract Audio | `format` (mp3/wav/m4a/ogg) |

### Tool Audio {#audio-tools}

| ID Tool | Nama | Pengaturan utama |
|---------|------|-------------|
| `convert-audio` | Convert Audio | `format` (mp3/wav/ogg/flac/m4a), `mode` (bitrate/targetSize), `bitrateKbps` (32-320), `targetSizeKb`, `sampleRate` |
| `trim-audio` | Trim Audio | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS` |
| `volume-adjust` | Volume Adjust | `gainDb` (-30 hingga 30) |
| `normalize-audio` | Normalize Audio | - (EBU R128, -16 LUFS) |
| `fade-audio` | Fade Audio | `fadeInS` (0-30), `fadeOutS` (0-30); setidaknya salah satu harus di atas 0 |
| `reverse-audio` | Reverse Audio | - |
| `audio-speed` | Audio Speed | `factor` (0.25-4) |
| `pitch-shift` | Pitch Shift | `semitones` (-12 hingga 12) |
| `audio-channels` | Audio Channels | `mode` (stereo-to-mono/mono-to-stereo/swap) |
| `silence-removal` | Silence Removal | `thresholdDb` (-80 hingga -20), `minSilenceS` (0.1-5) |
| `noise-reduction` | Noise Reduction | `strength` (light/medium/strong) |
| `merge-audio` | Merge Audio | `format` (mp3/wav/flac/m4a) - multi-file |
| `split-audio` | Split Audio | `mode` (time/parts/silence), `segmentS`, `parts`, `thresholdDb`, `minSilenceS` |
| `ringtone-maker` | Ringtone Maker | `startS`, `durationS` (1-30) |
| `waveform-image` | Waveform Image | `width`, `height`, `color` (hex) |
| `waveform-to-audio` | Gelombang ke Audio | `duration` (0.5-120), `carrier` (tone/noise), `frequency` (40-12000), `gainDb` (-30 to 24), `channelMode` (mono/stereo) |
| `audio-metadata` | Audio Metadata | `strip` (bool), `title`, `artist`, `album` |
| `transcribe-audio` | Transcribe Audio (AI) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `outputFormat` (txt/srt/vtt) |
| `stem-separation` | Pemisahan stem (AI) | `mode` (two-stem/four-stem), `model` (htdemucs/htdemucs_ft), `outputFormat` (mp3/wav/flac) |

### Tool Dokumen {#document-tools}

| ID Tool | Nama | Pengaturan utama |
|---------|------|-------------|
| `merge-pdf` | Merge PDFs | - (multi-file, hingga 20 PDF) |
| `split-pdf` | Split PDF | `mode` (range/every), `range`, `everyN` (1-500) |
| `compress-pdf` | Compress PDF | `mode` (quality/targetSize), `quality` (1-100), `targetSizeKb` |
| `rotate-pdf` | Rotate PDF | `angle` (90/180/270), `range` (rentang halaman) |
| `extract-pages` | Extract Pages | `range` (sintaks qpdf, mis. "1-5,8,10-z") |
| `remove-pages` | Remove Pages | `pages` (rentang qpdf yang akan dihapus) |
| `organize-pdf` | Organize PDF | `order` (urutan halaman qpdf, mis. "3,1,2,5-z") |
| `multi-tool-pdf` | Alat Serbaguna PDF | `items` (rencana halaman, `[{doc, page, rot}]`, hingga 1200 halaman), `pageCounts` - multi-file (hingga 20 PDF) |
| `protect-pdf` | Protect PDF | `userPassword`, `ownerPassword` (AES-256) |
| `unlock-pdf` | Unlock PDF | `password` |
| `repair-pdf` | Repair PDF | - |
| `linearize-pdf` | Web-Optimize PDF | - (linearisasi untuk penayangan web cepat) |
| `grayscale-pdf` | Grayscale PDF | - |
| `pdfa-convert` | PDF/A Convert | - (PDF/A-2 arsip) |
| `crop-pdf` | Crop PDF | `mode` (uniform/sides/region), `margin` (0-2000 poin), `top`/`right`/`bottom`/`left`, `x`/`y`/`width`/`height` |
| `resize-pdf-pages` | Ubah Ukuran Halaman PDF | `pageSize` (`4x6in`, `100x150mm`, `a4`, `a5`, `a6`, `letter`, `legal`, `custom`), `width`, `height`, `unit` (`in`, `mm`), `keepOrientation` |
| `nup-pdf` | N-up PDF | `perSheet` (2/3/4/8/9/12/16), `border` (default: true), `margin` (poin, 0-72, default 0) |
| `booklet-pdf` | Booklet PDF | `perSheet` (2/4/6/8) |
| `watermark-pdf` | Watermark PDF | `text`, `position`, `fontSize`, `opacity`, `rotation` |
| `pdf-page-numbers` | PDF Page Numbers | `position` (bl/bc/br/tl/tc/tr), `fontSize` |
| `flatten-pdf` | Flatten PDF | - (memanggang formulir dan anotasi) |
| `fill-pdf-form` | Isi Formulir PDF | `fields` (object), `flatten` (bool) |
| `redact-pdf` | Redact PDF | `terms` (string[]), `areas` (`{page,x,y,w,h}[]`), `fill` (black/white), `caseSensitive` (bool) |
| `annotate-pdf` | Anotasi PDF | `items` (`{page,x,y,w,h}`) |
| `edit-pdf` | PDF Editor | Rute multipart kustom dengan PDF `file` (dan `password` bila terenkripsi) atau `sessionId` editor, ditambah JSON dokumen edit `ops` |
| `sign-pdf` | Sign PDF | Rute multipart kustom dengan PDF `file`, file tanda tangan `sig0`, `sig1`, dan array JSON `placements` |
| `pdf-to-text` | PDF to Text | - |
| `pdf-to-excel` | PDF ke Excel | `mode` (tables/text), `output` (xlsx/csv), `pages` |
| `pdf-to-word` | PDF to Word | - |
| `extract-pdf-images` | Ekstrak Gambar dari PDF | `pages` (all/range), `minSize`, `format` (original/png/jpg) |
| `pdf-to-markdown` | PDF ke Markdown | - (mengembalikan file `.md`) |
| `pdf-metadata` | PDF Metadata | `title`, `author`, `subject`, `keywords`, `stripAll` |
| `convert-document` | Convert Document | `format` (docx/odt/rtf/txt) |
| `convert-presentation` | Convert Presentation | `format` (pptx/odp) |
| `convert-spreadsheet` | Convert Spreadsheet | `format` (xlsx/ods/csv) |
| `excel-to-pdf` | Excel to PDF | - |
| `word-to-pdf` | Word to PDF | - |
| `unlock-office` | Buka Kunci File Office | `password` (opsional) |
| `powerpoint-to-pdf` | PowerPoint to PDF | - |
| `html-to-pdf` | HTML to PDF | - (sumber daya jarak jauh dinonaktifkan) |
| `docx-to-markdown` | Word ke Markdown | - (ZIP jika dokumen berisi gambar) |
| `markdown-to-docx` | Markdown to Word | - |
| `markdown-to-html` | Markdown to HTML | - |
| `markdown-to-pdf` | Markdown to PDF | - (sumber daya jarak jauh dinonaktifkan) |
| `epub-convert` | Convert EPUB | `format` (pdf/docx/html/md) |
| `to-epub` | Convert to EPUB | - (menerima .docx, .md, .html, .txt) |
| `ocr-pdf` | PDF OCR (AI) | `quality` (fast/balanced/best), `language` (auto/en/de/fr/es/zh/ja/ko), `pages` |
| `pdf-to-image` | PDF to Image | `pages` (all/range), `format`, `dpi`, `quality` |
| `pdf-to-jpg` | PDF to JPG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-png` | PDF to PNG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-tiff` | PDF to TIFF | `pages`, `dpi`, `quality`, `colorMode` |

### Tool File {#file-tools}

| ID Tool | Nama | Pengaturan utama |
|---------|------|-------------|
| `chart-maker` | Chart Maker | `kind` (bar/line/pie), `title`, `width`, `height` |
| `csv-excel` | CSV to Excel | `sheet` (nomor lembar kerja untuk input XLSX) - dua arah |
| `csv-json` | CSV to JSON | `pretty` (bool) - dua arah |
| `csv-to-sql` | CSV / Excel ke SQL | `tableName`, `dialect` (postgres/mysql/sqlite), `createTable` (bool), `rowsPerInsert` (1-1000), `sheet` (lembar kerja XLSX) |
| `json-xml` | JSON to XML | `pretty` (bool) - dua arah |
| `split-csv` | Split CSV | `rowsPerFile` (1-1000000), `keepHeader` (bool) |
| `merge-csvs` | Merge CSVs | - (multi-file, kolom yang cocok) |
| `merge-text` | Gabung File Teks | `separator` (blank-line/rule/filename-heading) - multi-file, 2-50 file |
| `yaml-json` | YAML / JSON | - (dua arah) |
| `xml-to-csv` | XML to CSV | - (menemukan elemen berulang secara otomatis) |
| `convert-font` | Konversi Font | `format` (ttf, otf, woff, woff2) |
| `convert-case` | Ubah Huruf Besar/Kecil | `text`, `mode` (upper/lower/sentence/title/capitalized/inverse/alternating/camel/pascal/snake/kebab), `locale` (tag BCP 47). Body JSON, tanpa unggah file; mengembalikan teks hasil konversi. |
| `proportion-calculator` | Kalkulator Perbandingan | `a`, `b`, `c`, `mode` (direct/inverse). Body JSON, tanpa unggah file; mengembalikan nilai yang hilang. |
| `base64` | Encode / Decode Base64 | `text`, `mode` (encode/decode), `urlSafe` (bool). Body JSON, tanpa unggah file; mengembalikan teks hasil konversi. |
| `excel-to-csv` | Excel to CSV | preset konversi khusus yang didukung oleh `convert-spreadsheet` |
| `otf-to-ttf` | OTF to TTF | preset konversi khusus yang didukung oleh `convert-font` |
| `woff-to-ttf` | WOFF to TTF | preset konversi khusus yang didukung oleh `convert-font` |
| `woff2-to-ttf` | WOFF2 to TTF | preset konversi khusus yang didukung oleh `convert-font` |
| `ttf-to-woff2` | TTF to WOFF2 | preset konversi khusus yang didukung oleh `convert-font` |
| `create-zip` | Create ZIP | - (multi-file, 2-50 file) |
| `extract-zip` | Extract ZIP | - (terlindungi dari bomb) |

### HTML to Image {#html-to-image}

Tangkap halaman web sebagai gambar. Tidak seperti tool lain, endpoint ini menerima `application/json` alih-alih data formulir multipart (tidak perlu unggah file).

**Endpoint:** `POST /api/v1/tools/image/html-to-image`

**Content-Type:** `application/json`

| Parameter | Tipe | Default | Deskripsi |
|-----------|------|---------|-------------|
| `url` | string | (wajib) | URL untuk ditangkap (hanya http/https) |
| `format` | string | `"png"` | Format keluaran: `jpg`, `png`, `webp` |
| `quality` | number | `90` | Kualitas 1-100 (hanya JPG/WebP) |
| `fullPage` | boolean | `false` | Tangkap seluruh halaman yang dapat digulir |
| `devicePreset` | string | `"desktop"` | `desktop`, `tablet`, `mobile`, `custom` |
| `viewportWidth` | number | `1280` | Lebar viewport kustom 320-3840 |
| `viewportHeight` | number | `720` | Tinggi viewport kustom 320-2160 |
| `clientJobId` | string | (dibuat otomatis) | ID job milik Anda, agar Anda bisa membuka stream progres sebelum jawaban tiba |

**Contoh:**

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/html-to-image \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://snapotter.com", "format": "png", "devicePreset": "desktop"}'
```

**Response:**

```json
{
  "jobId": "uuid",
  "downloadUrl": "/api/v1/download/{jobId}/screenshot.png",
  "originalSize": 0,
  "processedSize": 54321
}
```

Penangkapan berjalan sebagai job dalam antrean. Jika selesai dalam jendela tunggu sinkron, Anda menerima hasil di atas dengan `200`. Penangkapan yang lebih lambat menjawab `202` dengan `{"jobId":"...","async":true}`; ikuti seperti dijelaskan di [Pelacakan Progres](#progress-tracking). Hingga versi 2.3.0 endpoint ini selalu menunggu dan menjawab `200`, jadi skrip yang hanya menangani `200` juga perlu menangani `202`.

### Sub-Rute Tool {#tool-sub-routes}

Beberapa tool mengekspos endpoint tambahan di luar `POST /api/v1/tools/<section>/<toolId>` standar:

| Method | Path | Deskripsi |
|--------|------|-------------|
| `GET` | `/api/v1/tools/popular` | Mengembalikan ID tool populer, kembali ke daftar default terkurasi ketika data penggunaan minim |
| `POST` | `/api/v1/tools/image/remove-background/effects` | Terapkan efek latar belakang (color/gradient/blur/shadow) tanpa menjalankan ulang AI. Menggunakan mask yang di-cache dari penghapusan awal. |
| `POST` | `/api/v1/tools/image/edit-metadata/inspect` | Baca metadata EXIF/IPTC/XMP yang ada dari sebuah gambar |
| `POST` | `/api/v1/tools/image/strip-metadata/inspect` | Periksa field metadata sebelum penghapusan |
| `POST` | `/api/v1/tools/image/passport-photo/analyze` | Fase 1: Deteksi wajah AI + penghapusan latar belakang. Mengembalikan landmark wajah dan data yang di-cache. |
| `POST` | `/api/v1/tools/image/passport-photo/generate` | Fase 2: Crop, resize, dan tile menggunakan analisis yang di-cache. Tanpa menjalankan ulang AI. |
| `POST` | `/api/v1/tools/image/gif-tools/info` | Dapatkan metadata GIF (jumlah frame, dimensi, durasi) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/info` | Dapatkan metadata PDF (jumlah halaman, dimensi) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/preview` | Hasilkan pratinjau halaman PDF tertentu |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/info` | Dapatkan metadata PDF untuk preset JPG khusus |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/preview` | Hasilkan pratinjau halaman PDF preset JPG |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/info` | Dapatkan metadata PDF untuk preset PNG khusus |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/preview` | Hasilkan pratinjau halaman PDF preset PNG |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/info` | Dapatkan metadata PDF untuk preset TIFF khusus |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/preview` | Hasilkan pratinjau halaman PDF preset TIFF |
| `POST` | `/api/v1/tools/image/svg-to-raster/batch` | Konversi batch beberapa SVG ke raster |
| `POST` | `/api/v1/tools/image/image-enhancement/analyze` | Analisis kualitas gambar dan kembalikan rekomendasi peningkatan |
| `POST` | `/api/v1/tools/image/optimize-for-web/preview` | Pratinjau ringan untuk penyetelan parameter secara langsung. Mengembalikan gambar yang dioptimalkan dengan header ukuran. |

## Pemrosesan Batch {#batch-processing}

Terapkan tool generik yang mendukung batch ke beberapa file sekaligus. Mengembalikan arsip ZIP. Rute multi-file atau multi-langkah kustom, seperti penandatanganan PDF dan rute preset PDF-ke-gambar, menggunakan kontrak endpoint sendiri alih-alih rute `/batch` generik.

Tool `ocr-pdf` mendukung rute `/batch` generik ini.

```bash example
curl -X POST http://localhost:1349/api/v1/tools/image/compress/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F "files=@c.jpg" \
  -F 'settings={"quality":80}'
```

Konkurensi dikendalikan oleh `CONCURRENT_JOBS` (default: dideteksi otomatis dari inti CPU). `MAX_BATCH_SIZE` membatasi jumlah file per batch (default: 100; setel 0 untuk tanpa batas).

## Pipeline {#pipelines}

### Menjalankan pipeline {#execute-a-pipeline}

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

Keluaran setiap langkah adalah masukan langkah berikutnya. Pipeline mengizinkan 20 langkah secara default, dapat dikonfigurasi melalui `MAX_PIPELINE_STEPS`. Setel `MAX_PIPELINE_STEPS=0` untuk menghapus batas.

### Menyimpan dan mengelola pipeline {#save-and-manage-pipelines}

| Method | Path | Deskripsi |
|--------|------|-------------|
| `POST` | `/api/v1/pipeline/save` | Simpan pipeline bernama (`name`, `description`, `steps[]`) |
| `GET` | `/api/v1/pipeline/list` | Daftar pipeline tersimpan (admin melihat semua; pengguna melihat milik sendiri) |
| `GET` | `/api/v1/pipeline/:id` | Baca pipeline tersimpan (pemilik, admin, atau pipeline lama tanpa pemilik) |
| `PUT` | `/api/v1/pipeline/:id` | Perbarui nama, deskripsi, dan langkah pipeline (pemilik atau admin) |
| `DELETE` | `/api/v1/pipeline/:id` | Hapus (pemilik atau admin) |
| `GET` | `/api/v1/pipeline/tools` | Daftar ID tool yang valid untuk langkah pipeline, dengan nama, modalitas, dan input yang diterima jika tool memiliki metadata katalog |

## Pelacakan Progres {#progress-tracking}

Job yang berjalan lama, tool yang diantrekan, job batch, dan pipeline memancarkan progres real-time melalui Server-Sent Events. Aliran ini memerlukan autentikasi seperti endpoint lainnya: kirim token sesi atau kunci API di header `Authorization` (browser dapat mengandalkan cookie sesi). Hanya pemilik job, pengguna dengan `files:all`, atau, untuk job instalasi fitur, pengguna dengan `features:manage` yang dapat membacanya. Selain itu akan mendapat `404`.

```bash
# Connect to the SSE stream (jobId is in the JSON response body from the tool endpoint)
curl -N http://localhost:1349/api/v1/jobs/<jobId>/progress \
  -H "Authorization: Bearer <token>"
```

Format event:
```
data: {"jobId":"...","type":"single","phase":"processing","stage":"Upscaling","percent":42}
data: {"jobId":"...","type":"single","phase":"complete","percent":100,"result":{"downloadUrl":"/api/v1/download/..."}}
data: {"jobId":"...","type":"batch","status":"processing","completedFiles":2,"totalFiles":5,"failedFiles":0,"errors":[]}
data: {"jobId":"...","type":"batch","status":"failed","completedFiles":0,"totalFiles":5,"failedFiles":5,"errors":[{"filename":"","error":"FFmpeg is not available: Check FFMPEG_PATH"}],"code":"ENGINE_UNAVAILABLE","details":"Check FFMPEG_PATH"}
data: {"jobId":"...","type":"batch","status":"completed","completedFiles":5,"totalFiles":5,"failedFiles":0,"errors":[],"result":{"downloadUrl":"/api/v1/download/...","fileResults":{}}}
```

Saat job batch dibatalkan setelah sebagian file selesai, worker mengemas file yang sudah selesai dan menutup aliran dengan frame terminal `status: "completed"` yang membawa ZIP parsial sebagai `result`. Job yang sama terbaca sebagai `status: "canceled"` dari `GET /api/v1/jobs/:jobId`. Perbedaan ini disengaja: aliran memakai ulang kosakata completed agar klien yang menunggu hasil terminal tetap mengunduh apa yang sudah dihasilkan, dan endpoint job adalah satu-satunya tempat untuk membedakan batch yang dibatalkan dari batch yang berjalan sampai tuntas. Perlakukan frame `completed` sebagai "selesai, unduh `result` jika ada", bukan "semua file selesai".

Anda dapat meminta pembatalan untuk job yang diantrekan atau sedang berjalan dengan `POST /api/v1/jobs/:jobId/cancel`. Response-nya adalah `{"canceled":true|false}`.

### Status job {#job-status}

`GET /api/v1/jobs/:jobId` mengembalikan status job yang tersimpan tanpa membiarkan koneksi tetap terbuka. Poll setelah respons `202`, atau gunakan sebagai cadangan saat aliran terputus. Aturan aksesnya sama dengan aliran progres.

On a restricted no-login instance, job history (`GET /api/v1/jobs`), job status, cancellation, restore, input download, and the progress stream (`GET /api/v1/jobs/:jobId/progress`) return `403` with code `JOB_CONTROL_DISABLED`. A `202` answer carries a per-job token in its `progressUrl`; following that URL keeps the visitor's own run streaming without sharing another visitor's job. The output download (`GET /api/v1/download/:jobId/:filename`) stays open by its unguessable job id.

```bash
curl http://localhost:1349/api/v1/jobs/<jobId> \
  -H "Authorization: Bearer <token>"
# Returns: {"jobId":"...","status":"completed","createdAt":"...","progress":{"percent":100},"result":{"downloadUrl":"/api/v1/download/..."},"progressUrl":"/api/v1/jobs/.../progress"}
```

`status` adalah salah satu dari `queued`, `processing`, `completed`, `failed`, atau `canceled`. Job yang gagal menyertakan `error.message`, ditambah `error.code` jika ada. Job yang dibatalkan tetap dapat membawa `result` parsial, misalnya ZIP berisi file yang sudah selesai, jadi baca `result` setiap kali ada. Aliran progres melaporkan job yang sama sebagai `status: "completed"` dengan `result` yang sama (lihat [Pelacakan Progres](#progress-tracking)), jadi baca `status` di sini, bukan dari aliran, saat Anda perlu tahu apakah batch dibatalkan.

## Penyerahan Tanda Tangan {#signature-handoff}

Alat `sign-pdf` dapat mengambil tanda tangan dari telepon. Buat sesi handoff untuk pekerjaan penandatanganan, render `/sign/<token>` sebagai kode QR, dan polling hingga ponsel mengunggah PNG. Rute desktop memerlukan token sesi; kedua jalur umum hanya mengambil token serah terima.

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `POST` | `/api/v1/tools/pdf/sign-pdf/handoff` | Auth | Buat sesi dari `jobId`. Mengembalikan ID sesi, token, jalur seluler, dan kedaluwarsa dengan `201`. |
| `GET` | `/api/v1/tools/pdf/sign-pdf/handoff/:sessionId?jobId=...` | Auth | Periksa sesinya. Mengembalikan status pending, atau ready dengan tanda tangan. Hanya pencipta yang memeriksa pekerjaan yang sama yang dapat membacanya. |
| `GET` | `/api/v1/sign-pdf-handoff/:token` | Publik | Telepon memeriksa tautannya. Mengembalikan status pending atau used dan masa berlakunya. |
| `POST` | `/api/v1/sign-pdf-handoff/:token/signature` | Publik | Unggah satu tanda tangan PNG, maksimal 1 MB. Mengembalikan `{"ok":true}`. |

Tokennya adalah keseluruhan kemampuan yang didapat ponsel. Ini berlaku sekali, habis masa berlakunya setelah lima menit, dan tidak mencapai dokumen, baris pekerjaan, atau data pengguna. Sebuah tautan menerima satu unggahan; jajak pendapat pertama yang menemukan tanda tangan akan mengkonsumsinya. `404` berarti tautan tidak pernah ada, `409` berarti sudah digunakan, dan `410` berarti kedaluwarsa. Unggahan non-PNG mendapat `415`, gambar yang hilang atau tidak valid mendapat `400`, dan unggahan lebih dari 1 MB mendapat `413`. Rute-rute ini tidak menetapkan batasan tarif per rute; pembatas global masih berlaku.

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

[PDF Editor](/id/guide/pdf-editor) bekerja dari sebuah dokumen edit: satu objek JSON yang mencantumkan urutan halaman dan setiap perubahan. Server menerapkannya ke PDF dan mengembalikan hasilnya. Anda dapat memakai rute yang sama dengan editor web. Setiap rute memerlukan auth yang sama dengan tool lain dan berada di bawah `/api/v1/tools/pdf/edit-pdf`.

Untuk satu kali edit tanpa gambar, PDF sisipan, atau sertifikat, lewati sesi dan kirim `file` dan `ops` ke `POST /api/v1/tools/pdf/edit-pdf` dalam satu permintaan.

### Alur sesi {#pdf-editor-session-flow}

Path di bawah ini relatif terhadap `/api/v1/tools/pdf/edit-pdf`.

| Method | Path | Deskripsi |
|--------|------|-------------|
| `POST` | `/session` | Multipart `file`, opsional `password` dan `fileId` (file pustaka). Mengembalikan `{"sessionId", "inspect"}` berisi halaman, rentang teks, anotasi, kolom formulir, dan outline dokumen untuk halaman pertama. File besar mengembalikan `202` dengan `jobId`; baca isi yang sama dari `/session/:id/inspect-result/:jobId` saat job selesai. |
| `GET` | `/session/:id/inspect?from=0&to=19` | Detail halaman untuk rentang berbasis nol, paling banyak 20 halaman per panggilan. |
| `POST` | `/session/:id/assets` | Multipart dengan `kind` lebih dulu, lalu `file`. `kind` adalah `image`, `pdf` (halaman untuk disisipkan), `cert` (file `.p12` atau `.pfx`, paling besar 100 KB), atau `attachment`. Mengembalikan `{"assetId"}`; `pdf` juga mengembalikan `inspect`-nya. Rujuk id tersebut dari dokumen edit. |
| `GET` | `/session/:id/signatures` | Tanda tangan digital yang sudah ada di file: penanda tangan, waktu, `intact`, `modifiedAfter`, `coversWholeDocument`. `trusted` selalu `false`; tidak ada yang diperiksa secara online. |
| `POST` | `/session/:id/ocr` | JSON `{"language":"eng"}`. Menjalankan OCR, mengganti PDF sesi dengan hasil yang dapat dicari, dan mengembalikan `{"ocr", "inspect"}`. |
| `GET` | `/session/:id/source` | PDF sesi saat ini (didekripsi jika Anda memberikan password). |
| `GET` | `/fonts/:fontId/:style` | File font editor bawaan. |
| `POST` | `/` | Simpan: `sessionId` (atau `file` dan `password`), `ops`, dan opsional `clientJobId`, `fileId`, dan `saveMode`. Mengembalikan payload tool yang biasa ditambah `warnings`, `replaceSkipped`, dan `readOnlyFilled`; penyimpanan yang lebih lama mengembalikan `202` dan kolom yang sama tiba di `result` penyelesaian job. |
| `DELETE` | `/session/:id` | Mengakhiri sesi dan menghapus file-nya. |

Sesi dimiliki pengguna yang membuatnya dan kedaluwarsa setelah `PDF_EDITOR_SESSION_TTL_HOURS` tanpa aktivitas. Panggilan sesi, inspect, OCR, dan tanda tangan dihitung dalam `MAX_AI_JOBS_PER_USER`, jadi jalankan satu per satu. Lihat [kode error PDF Editor](/id/api/errors#pdf-editor-codes) untuk respons rute saat terjadi masalah.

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

### Dokumen edit {#pdf-editor-ops}

Server memvalidasi `ops` terhadap skema di `packages/shared/src/pdf-editor/ops.ts` (`editDocumentSchema`) dan menjawab `400` dengan kode `INVALID_OPS` serta string `details` yang menyebutkan masalah pertama. Kolom opsional memakai nilai defaultnya.

| Kolom | Isi |
|-------|----------|
| `version` | Selalu `1`. |
| `pages` | Daftar halaman keluaran, berurutan. Setiap entri punya `id` unik dan `rotate` bernilai `0`, `90`, `180`, atau `270`, dan berupa salah satu dari: `{"kind":"source","source":"base","index":N}` (halaman N, berbasis nol, dari PDF sesi, atau `source` diatur ke id aset PDF sisipan), `{"kind":"blank","width","height"}` (dalam poin) atau `{"kind":"image","assetId","width","height"}`. `cropBox` opsional menetapkan pemangkasan. Halaman sumber yang tidak ada di daftar akan dihapus. |
| `objects` | Semua yang ditambahkan atau diubah. Masing-masing punya `id` unik, `pageId` dari `pages`, dan `type`. |
| `document` | `formValues` (menurut nama kolom), `deleteFields`, `redactSearch`, `replaceAll`, `bookmarks`, `metadata`, `pageLabels`, `headerFooter`, `bates`, `watermark`, dan `attachments`. |
| `export` | `flatten`, `scrubMetadata`, `linearize`, `encrypt` (password dan izin) dan `digitalSignature` (aset `cert`, passwordnya, sebuah kolom, serta alasan, lokasi, dan kontak opsional). |

Geometri memakai poin PDF dalam ruang halaman tanpa rotasi, dengan titik asal di kiri atas. Warna berformat `#rrggbb`. Respons `inspect` memberi Anda span, kotak, dan xref sebagai dasar penyusunan.

Nilai `type` objek:

| `type` | Kegunaan |
|--------|---------|
| `textEdit` | Mengganti satu span teks yang ada: `bbox`, `origin`, `dir`, `originalText`, `text`, `font`, `originalFont`, `size`, `color`. |
| `textBox` | Teks baru: `rect`, `text`, `font`, `size`, `color`, ditambah perataan, latar belakang, border, rotasi, dan opasitas. `mode` adalah `content` atau `annotation`. |
| `image` | Gambar yang ditempatkan: `rect`, `assetId`, rotasi, opasitas, pemangkasan. |
| `whiteout` | Persegi panjang berisi warna. Menutupi konten tanpa menghapusnya. |
| `link` | `rect` yang dapat diklik dengan `url` (`http`, `https`, `mailto`) atau target `page`. |
| `markup` | `highlight`, `underline`, `strikeout`, atau `squiggly` di atas `quads`. |
| `note`, `ink`, `shape`, `stamp`, `measure` | Anotasi bawaan: catatan tempel, goresan bebas, bentuk (rect, ellipse, line, arrow, polyline, polygon, cloud), stempel, dan pengukuran. Anotasi menerima `meta` opsional berisi teks komentar, balasan, dan status tinjauan. |
| `redaction` | Penghapusan permanen di bawah `rects`, dengan `fill` dan `overlayText` opsional. |
| `formField` | Kolom formulir baru atau pengganti: text, checkbox, radio, combo, list, signature, atau button. |
| `annotPatch`, `annotDelete`, `widgetDelete` | Mengubah atau menghapus anotasi atau widget yang ada berdasarkan `xref`. |

Font dipilih berdasarkan `family`: id katalog seperti `noto-sans`, `noto-serif`, `noto-sans-mono`, `helvetica`, `times`, atau `courier`, keluarga CJK atau aksara lain, atau `original` untuk memakai ulang font tersemat sebuah span bila mencakup teksnya. Batas berlaku untuk halaman, objek, ukuran dokumen edit, dan file tambahan; lihat variabel `PDF_EDITOR_*` di [Configuration](/id/guide/configuration#processing-limits).

Dokumen ini menambahkan kotak teks, menyorot satu baris, meredaksi sebuah persegi panjang, dan mengisi kolom formulir di halaman 1:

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

Hasil penyimpanan dapat menyertakan `warnings`: objek dengan `code` (misalnya `FONT_FALLBACK`, `TEXT_OVERFLOW`, `SIGNATURE_INVALIDATED`, `REDACT_NO_MATCH`), `objectId` yang bersangkutan, dan sebuah pesan. Peringatan tidak menggagalkan penyimpanan. `replaceSkipped` menghitung kecocokan cari-dan-ganti yang melintasi teks dengan gaya berbeda, dan `readOnlyFilled` menyebutkan kolom hanya-baca yang tetap diisi.

## Pustaka File {#file-library}

Penyimpanan file persisten dengan riwayat versi.

| Method | Path | Deskripsi |
|--------|------|-------------|
| `POST` | `/api/v1/upload` | Unggah file ke ruang kerja (pemrosesan sementara) |
| `POST` | `/api/v1/files/upload` | Unggah file ke pustaka file persisten |
| `POST` | `/api/v1/files/save-result` | Simpan hasil pemrosesan tool sebagai versi file baru |
| `GET` | `/api/v1/files` | Daftar file tersimpan (berhalaman, dengan pencarian) |
| `GET` | `/api/v1/files/:id` | Dapatkan metadata file + rantai versi |
| `GET` | `/api/v1/files/:id/download` | Unduh file |
| `GET` | `/api/v1/files/:id/thumbnail` | Dapatkan thumbnail JPEG 300px |
| `DELETE` | `/api/v1/files` | Hapus massal file dan rantai versinya (body: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/download` | Unduh beberapa file sebagai satu ZIP (body: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/restore` | Pulihkan file yang dihapus dan rantai versinya dalam satu jam setelah penghapusan (body: `{ ids: [...] }`) |
| `POST` | `/api/v1/fetch-urls` | Ambil URL jarak jauh ke dalam ruang kerja untuk impor berbasis URL |
| `POST` | `/api/v1/preview` | Hasilkan pratinjau WebP yang kompatibel dengan peramban (untuk format HEIC/HEIF/RAW) |
| `GET` | `/api/v1/files/:id/preview` | Alirkan pratinjau yang di-cache atau dihasilkan yang kompatibel dengan peramban untuk file PDF, dokumen office, video, atau audio tersimpan |
| `POST` | `/api/v1/preview/generate` | Hasilkan pratinjau MP4 atau MP3 sesuai permintaan untuk file media yang diunggah tanpa menyimpannya terlebih dahulu |
| `GET` | `/api/v1/download/:jobId/:filename` | Unduh file yang diproses dari ruang kerja |

Untuk menyimpan otomatis hasil tool ke pustaka, sertakan `fileId` sebagai field formulir multipart yang mereferensikan file pustaka yang sudah ada. Hasil yang diproses akan disimpan sebagai versi baru.

## Pembagian Hasil {#result-sharing}

Hasil alat yang sudah jadi dapat dibagikan melalui tautan publik. Tautan tersebut membuka halaman `/s/<token>`, yang tidak memiliki shell aplikasi dan tidak memerlukan akun: token di URL adalah satu-satunya kredensial. Token adalah nilai base64url 43 karakter, dikembalikan satu kali saat pembuatan dan disimpan sebagai intisari SHA-256, sehingga pembacaan database tidak dapat memutar ulang tautan.

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `POST` | `/api/v1/result-shares` | Auth | Buat tautan untuk satu keluaran selesai yang dimiliki penelepon. Tubuh `{jobId,filename,expiresIn,password?}`; `201` mengembalikan `{id,token,path,expiresAt,passwordProtected,clamped}` |
| `DELETE` | `/api/v1/result-shares/:id` | Auth | Cabut tautan. Tautan yang dicabut akan segera berhenti diselesaikan |
| `GET` | `/api/v1/shares/:token` | Publik | Selesaikan metadata, atau `{requiresPassword,expiresAt}` hingga tautan tidak terkunci |
| `POST` | `/api/v1/shares/:token/unlock` | Publik | Periksa kata sandi dan atur izin browser setiap jam |
| `GET` | `/api/v1/shares/:token/content` | Publik | Streaming byte untuk pratinjau. Gambar raster sebaris, jenis lainnya dipaksa untuk dilampirkan |
| `GET` | `/api/v1/shares/:token/download` | Publik | Streaming byte sebagai lampiran |

`expiresIn` adalah `1h`, `24h`, atau `7d`. Masa berlakunya tidak pernah melebihi batas waktu penyimpanan hasil, dan `clamped: true` mengatakan batas waktu tersebut memperpendeknya. Kata sandi opsional adalah 4 hingga 128 karakter. Lima upaya salah mengunci tautan selama lima belas menit dan menjawab `429` dengan `Retry-After`; kata sandi yang benar menetapkan pemberian per jam yang dibatasi oleh masa berlaku tautan.

Buat respons dengan `404` ketika pekerjaan, output, atau sisa retensi hilang, dan `403` ketika berbagi dinonaktifkan. Itu terjadi pada sebuah instance yang setiap pengunjungnya adalah pengguna anonim terbatas yang sama (#778), dan pada instance autentikasi opsional hingga seseorang masuk (#132). Tautan yang tidak dikenal, dicabut, kedaluwarsa, dan disapu semuanya merespons dengan `404`, tidak pernah ada status berbeda yang akan mengonfirmasi keberadaan token. Tautan yang dilindungi kata sandi merespons dengan `401` dari konten dan rute unduhan hingga `unlock` berhasil. `unlock` merespons dengan `401` untuk kata sandi yang salah, `400` untuk format badan salah, dan `404` untuk tautan mati. Cabut respons dengan `404` untuk tautan yang hilang atau asing.

Metadata, konten, dan rute pengunduhan mengirimkan `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, dan `X-Robots-Tag: noindex, nofollow`. Halaman `/s/<token>` juga menyetel tag meta `robots` dan `referrer`. Tidak ada batasan tarif per rute yang ditetapkan, sehingga batasan global berlaku.


## Manajemen Kunci API {#api-key-management}

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `POST` | `/api/v1/api-keys` | Auth | Hasilkan kunci baru - ditampilkan sekali |
| `GET` | `/api/v1/api-keys` | Auth | Daftar kunci (name, id, lastUsedAt - bukan kunci mentah) |
| `DELETE` | `/api/v1/api-keys/:id` | Auth | Hapus kunci |

## Tim {#teams}

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `GET` | `/api/v1/teams` | Admin (`teams:manage`) | Daftar tim |
| `POST` | `/api/v1/teams` | Admin (`teams:manage`) | Buat tim |
| `PUT` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Perbarui tim (setidaknya satu field diperlukan) |
| `DELETE` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Hapus tim (tidak dapat menghapus tim default atau tim dengan anggota) |

## Pengaturan {#settings}

Konfigurasi runtime menggunakan kumpulan tertutup kunci yang dikenali. Pembacaan memerlukan `settings:read` dan penulisan memerlukan `settings:write`; kunci keamanan dan kepatuhan juga masing-masing memerlukan `security:manage` atau `compliance:manage`. Pengaturan rahasia memerlukan wewenang admin penuh, sedangkan kredensial dan status yang dikelola endpoint khusus hanya dapat dibaca di sini. Pembaruan massal divalidasi sebelum nilai apa pun ditulis.

| Method | Path | Deskripsi |
|--------|------|-------------|
| `GET` | `/api/v1/settings` | Dapatkan semua pengaturan |
| `PUT` | `/api/v1/settings` | Perbarui pengaturan secara massal (body JSON dengan pasangan kunci-nilai) |
| `GET` | `/api/v1/settings/:key` | Dapatkan pengaturan tertentu berdasarkan kunci |

Kunci representatif: `disabledTools` (array JSON berisi ID alat), `enableExperimentalTools` (boolean), `loginAttemptLimit` (kebijakan keamanan), dan `auditRetentionDays` (kebijakan kepatuhan). Kunci yang tidak dikenal ditolak.

## Preferensi {#preferences}

Preferensi per pengguna terpisah dari pengaturan instans. Setiap pengguna terautentikasi dapat membaca dan memperbarui peta preferensi mereka sendiri.

| Method | Path | Deskripsi |
|--------|------|-------------|
| `GET` | `/api/v1/preferences` | Dapatkan preferensi pengguna saat ini sebagai `{ "preferences": { ... } }` |
| `PUT` | `/api/v1/preferences` | Upsert satu atau lebih kunci preferensi untuk pengguna saat ini |

## Preset Alat Tersimpan {#saved-tool-presets}

Preset adalah objek pengaturan bernama untuk satu alat, yang memiliki cakupan seperti pustaka file: pengguna melihat dan mengubah baris mereka sendiri, dan `files:all` menjangkau setiap pemilik. Halaman alat menyimpan pengaturan yang dimilikinya dan memuatnya kembali ke bentuk yang sama, jadi `settings` adalah objek JSON yang sama dengan yang diterima permintaan alat. Ini dibatasi hingga 16 KB.

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `GET` | `/api/v1/tool-presets?toolId=<id>` | Auth | Buat daftar preset pengguna untuk satu alat, yang terbaru terlebih dahulu |
| `POST` | `/api/v1/tool-presets` | Auth | Simpan `{toolId,name,settings}` dan kembalikan `{preset}` dengan `201` |
| `PATCH` | `/api/v1/tool-presets/:id` | Auth | Ganti nama preset, ganti pengaturannya, atau keduanya |
| `DELETE` | `/api/v1/tool-presets/:id` | Auth | Hapus preset dan kembalikan `{ok:true}` |

Nama bersifat unik untuk setiap pengguna dan alat; jawaban duplikat `409` dengan `CONFLICT`. Jawaban preset yang hilang, asing, atau sudah dihapus `404` dengan `NOT_FOUND`, tidak pernah `403`. Validasi menolak ID alat yang tidak diketahui, nama kosong atau lebih dari 80 karakter, dan payload pengaturan non-objek atau lebih dari 16 KB dengan `400` dan `VALIDATION_ERROR`. Rute-rute ini menggunakan pembatas global dan tidak menetapkan batasan per rute.


## Peran {#roles}

Manajemen peran kustom dengan izin terperinci.

Pembuatan dan perubahan peran dibatasi oleh pembatasan otoritas: peran yang diusulkan atau saat ini tidak boleh melampaui peringkat aktor, melebihi izin efektif aktor, atau memperluas cakupan alat aktor. Cakupan kunci API turut diperiksa dalam validasi ini. Menghapus peran kustom juga memerlukan otoritas untuk menetapkan peran bawaan cadangan `user` yang digunakan bagi anggotanya.

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `GET` | `/api/v1/roles` | Admin (`audit:read`) | Daftar semua peran dengan jumlah pengguna |
| `POST` | `/api/v1/roles` | Admin (`security:manage`) | Buat peran kustom (`name`, `description`, `permissions`) |
| `PUT` | `/api/v1/roles/:id` | Admin (`security:manage`) | Perbarui peran kustom (tidak dapat mengubah peran bawaan) |
| `DELETE` | `/api/v1/roles/:id` | Admin (`security:manage`) | Hapus peran kustom (tidak dapat menghapus peran bawaan; pengguna terdampak kembali ke peran `user`) |

Izin yang tersedia (17): `tools:use`, `files:own`, `files:all`, `apikeys:own`, `apikeys:all`, `pipelines:own`, `pipelines:all`, `settings:read`, `settings:write`, `users:manage`, `teams:manage`, `features:manage`, `system:health`, `audit:read`, `compliance:manage`, `webhooks:manage`, `security:manage`.

## Log Audit {#audit-log}

Endpoint khusus admin untuk meninjau tindakan yang relevan dengan keamanan.

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `GET` | `/api/v1/audit-log` | Admin (`audit:read`) | Log audit berhalaman dengan filter opsional |

Parameter query:

| Parameter | Deskripsi |
|-----------|-------------|
| `page` | Nomor halaman (default: 1) |
| `limit` | Entri per halaman (default: 50, maks: 100) |
| `action` | Filter berdasarkan tipe tindakan (mis. `ROLE_CREATED`, `ROLE_DELETED`) |
| `ip` | Filter berdasarkan alamat IP sumber |
| `from` | Filter entri setelah tanggal ISO 8601 ini |
| `to` | Filter entri sebelum tanggal ISO 8601 ini |

## Analitik {#analytics}

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `GET` | `/api/v1/config/analytics` | Publik | Dapatkan konfigurasi analitik efektif (kunci PostHog, DSN Sentry, sample rate). Kunci, DSN, dan ID instans kosong ketika analitik nonaktif, baik dari bake waktu kompilasi maupun pengaturan instans `analyticsEnabled`. |
| `POST` | `/api/v1/feedback` | Auth | Kirim umpan balik pengguna eksplisit ke proyek PostHog yang dikonfigurasi sebagai `feedback_submitted`. Rute ini menghormati gerbang analitik, membatasi laju pengiriman, menghapus field kontak kecuali `contactOk` bernilai true, dan tidak pernah menerima konten file, nama file, jalur unggahan, atau teks kesalahan pribadi mentah. Ketika analitik dinonaktifkan, rute mengembalikan `{ "ok": true, "accepted": false }`. |
| `PUT` | `/api/v1/settings` | Admin (`settings:write`) | Setel opt-out untuk seluruh instans. Kirim body JSON `{ "analyticsEnabled": "false" }` untuk menonaktifkan analitik bagi semua orang, atau `"true"` untuk mengaktifkannya kembali. |

## Fitur / AI Bundle {#features-ai-bundles}

Kelola bundle fitur AI (pasang/hapus paket model AI di lingkungan Docker). Utamakan endpoint pemasangan tingkat tool ketika mengaktifkan sebuah tool dari otomasi kustom: beberapa tool AI memerlukan lebih dari satu bundle bersama, dan endpoint ini melewati bundle yang sudah terpasang sambil hanya mengantrekan yang belum ada.

OCR adalah peningkatan opsional dan bukan ketergantungan yang sulit. Tingkat `fast` Tesseract berfungsi tanpa paket; `POST /api/v1/admin/features/ocr/install` menginstal paket RapidOCR yang ditandatangani untuk `balanced` dan `best` di Linux amd64 atau arm64. Waktu proses OCR yang akurat menggunakan CPU hanya pada CPU dan host NVIDIA serta memerlukan setidaknya 4 GiB memori efektif (batas kontainer yang dikonfigurasi cgroup, jika tidak, memori host). SnapOtter melaporkan `requiredMemoryBytes`, `effectiveMemoryBytes`, dan alasan kompatibilitas `insufficient-memory`, dan menolak pemasangan yang tidak kompatibel sebelum mengunduh. Persyaratan memori ini tidak berlaku untuk `fast`. Paketnya sekitar 208-234 MiB untuk diunduh dan 409-488 MiB diinstal, tergantung pada targetnya; indeks yang ditandatangani mengikat ukuran persis yang diterapkan selama instalasi.

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `GET` | `/api/v1/features` | Auth | Daftar semua bundle fitur dan status pemasangannya |
| `POST` | `/api/v1/admin/features/:bundleId/install` | Admin (`features:manage`) | Pasang bundle fitur (async, mengembalikan `jobId` untuk pelacakan progres) |
| `POST` | `/api/v1/admin/tools/:toolId/features/install` | Admin (`features:manage`) | Pasang setiap bundle yang dibutuhkan sebuah tool; mengembalikan status queued/skipped per bundle |
| `POST` | `/api/v1/admin/features/:bundleId/uninstall` | Admin (`features:manage`) | Hapus bundle fitur dan bersihkan file model |
| `GET` | `/api/v1/admin/features/disk-usage` | Admin (`features:manage`) | Dapatkan total penggunaan disk oleh model AI |
| `POST` | `/api/v1/admin/features/import` | Admin (`features:manage`) | Impor paket AI lama (`file`) atau rilis offline OCR (`index` plus `archive`) |

Impor OCR dengan celah udara harus menyertakan `ocr-runtime-index.json` rilis yang ditandatangani dan arsip platform yang cocok. SnapOtter menerapkan tanda tangan Ed25519, hash artefak, kompatibilitas, ekstraksi, dan pemeriksaan uji asap yang sama dengan yang digunakan oleh instalasi online:

```bash
curl -X POST http://localhost:1349/api/v1/admin/features/import \
  -H "Authorization: Bearer <admin-token>" \
  -F "index=@ocr-runtime-index.json" \
  -F "archive=@ocr-linux-amd64-cpu-py312.tar.gz"
```

Gunakan arsip `linux-arm64-cpu-py312` di arm64. Artefak yang ditandatangani untuk target lain ditolak, bukan dipasang.

## Operasi Admin {#admin-operations}

Endpoint operasional untuk observabilitas, dukungan, pelaporan penggunaan, dan status pencadangan.

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `GET` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Baca tingkat log runtime saat ini |
| `POST` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Ubah tingkat log runtime (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, atau `silent`) |
| `GET` | `/api/v1/metrics` | Admin (`system:health`) | Metrik Prometheus dalam format teks |
| `GET` | `/api/v1/admin/support-bundle` | Admin (`system:health`) | Unduh ZIP bundle dukungan diagnostik yang disunting |
| `GET` | `/api/v1/admin/usage` | Admin (`audit:read`) | Data dasbor penggunaan, dengan parameter query `days` opsional |
| `GET` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Baca metadata pencadangan terakhir dan status kesegaran |
| `POST` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Catat pencadangan yang selesai (`type`, `sizeBytes` opsional, `notes` opsional) |

## API Enterprise {#enterprise-apis}

Rute ini dibatasi lisensi oleh fitur enterprise terkaitnya. Rute ini tetap memerlukan izin SnapOtter yang tercantum.

**Admin bawaan penuh** berarti aktor yang diautentikasi memiliki peran `admin` dan seluruh rangkaian izin admin yang efektif. Cakupan kunci API yang tidak mencakup semua izin admin tidak memenuhi syarat.

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `GET` | `/api/v1/enterprise/audit/export` | Admin (`audit:read`) | Ekspor entri audit sebagai JSON atau CSV dengan filter |
| `GET` | `/api/v1/enterprise/config/export` | Admin bawaan penuh | Ekspor konfigurasi instans, peran kustom, dan tim yang disunting |
| `POST` | `/api/v1/enterprise/config/import` | Admin bawaan penuh | Impor konfigurasi, dengan dry run opsional |
| `GET` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Baca allowlist CIDR yang dikonfigurasi |
| `PUT` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Perbarui allowlist CIDR dengan pencegahan penguncian diri |
| `GET` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Daftar legal hold pengguna dan tim |
| `PUT` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Terapkan atau lepaskan legal hold pada pengguna atau tim |
| `POST` | `/api/v1/enterprise/scim/token` | Admin bawaan penuh | Hasilkan token bearer SCIM, dikembalikan sekali |
| `DELETE` | `/api/v1/enterprise/scim/token` | Admin bawaan penuh | Cabut token bearer SCIM saat ini |
| `GET` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | Baca konfigurasi penerusan SIEM |
| `PUT` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | Perbarui konfigurasi penerusan SIEM |
| `GET` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Daftar tujuan webhook |
| `POST` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Buat tujuan webhook |
| `PUT` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Perbarui tujuan webhook |
| `DELETE` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Hapus tujuan webhook |
| `POST` | `/api/v1/enterprise/webhooks/:index/test` | Admin (`webhooks:manage`) | Kirim payload webhook uji |
| `POST` | `/api/v1/enterprise/users/:id/export` | Admin (`compliance:manage`) | Mulai job ekspor pengguna GDPR |
| `GET` | `/api/v1/enterprise/users/:id/export/:jobId` | Admin (`compliance:manage`) | Baca status ekspor GDPR dan URL unduhan |
| `DELETE` | `/api/v1/enterprise/users/:id/purge` | Admin (`compliance:manage`; otoritas target) | Hapus permanen data pengguna setelah konfirmasi |
| `DELETE` | `/api/v1/enterprise/teams/:id/purge` | Admin (`compliance:manage`; otoritas semua anggota) | Hapus permanen data tim setelah konfirmasi |
| `GET` | `/api/v1/admin/version` | Admin (`system:health`) | Baca metadata versi app, build, Node, dan skema |
| `GET` | `/api/v1/admin/migrations/pending` | Admin (`system:health`) | Bandingkan migrasi yang dipaketkan dengan migrasi yang diterapkan |
| `GET` | `/api/v1/admin/upgrade-check` | Admin (`system:health`) | Jalankan pemeriksaan kesiapan pemutakhiran |

### SCIM 2.0 {#scim-2-0}

Endpoint penemuan SCIM bersifat publik. Endpoint pengguna dan grup memerlukan token bearer SCIM yang dihasilkan di atas. Token lama tanpa versi tidak valid dan harus diterbitkan ulang sebagai token `so_scim_v2_...` oleh admin bawaan penuh.

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `GET` | `/api/v1/scim/v2/ServiceProviderConfig` | Publik | Kapabilitas server SCIM |
| `GET` | `/api/v1/scim/v2/Schemas` | Publik | Penemuan skema SCIM |
| `GET` | `/api/v1/scim/v2/ResourceTypes` | Publik | Penemuan tipe sumber daya SCIM |
| `GET` | `/api/v1/scim/v2/Users` | Token SCIM | Daftar pengguna, dengan filter SCIM opsional |
| `POST` | `/api/v1/scim/v2/Users` | Token SCIM | Buat pengguna |
| `GET` | `/api/v1/scim/v2/Users/:id` | Token SCIM | Dapatkan pengguna |
| `PUT` | `/api/v1/scim/v2/Users/:id` | Token SCIM | Ganti pengguna |
| `DELETE` | `/api/v1/scim/v2/Users/:id` | Token SCIM | Nonaktifkan lunak pengguna |
| `GET` | `/api/v1/scim/v2/Groups` | Token SCIM | Daftar tim sebagai grup SCIM |
| `POST` | `/api/v1/scim/v2/Groups` | Token SCIM | Buat tim |
| `GET` | `/api/v1/scim/v2/Groups/:id` | Token SCIM | Dapatkan tim |
| `PUT` | `/api/v1/scim/v2/Groups/:id` | Token SCIM | Ganti tim dan keanggotaan grup |
| `DELETE` | `/api/v1/scim/v2/Groups/:id` | Token SCIM | Hapus tim |

## Template Meme {#meme-templates}

API pendukung untuk tool generator meme.

| Method | Path | Akses | Deskripsi |
|--------|------|--------|-------------|
| `GET` | `/api/v1/meme-templates` | Auth | Daftar semua template meme yang tersedia dengan posisi kotak teks |
| `GET` | `/api/v1/meme-templates/full/:filename` | Auth | Sajikan gambar template ukuran penuh |
| `GET` | `/api/v1/meme-templates/thumbs/:filename` | Auth | Sajikan thumbnail template |
| `GET` | `/api/v1/meme-templates/fonts/:filename` | Auth | Sajikan file font yang digunakan untuk render teks meme |

## Response Kesalahan {#error-responses}

Semua kesalahan mengembalikan JSON:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

| Status | Arti |
|--------|---------|
| 400 | Request tidak valid / validasi gagal |
| 401 | Tidak terautentikasi |
| 403 | Izin tidak mencukupi |
| 404 | Sumber daya tidak ditemukan |
| 413 | File terlalu besar (lihat `MAX_UPLOAD_SIZE_MB`) |
| 422 | Pemrosesan gagal setelah validasi |
| 429 | Terkena batas laju (lihat `RATE_LIMIT_PER_MIN`) |
| 409 | Bundle fitur AI yang diperlukan tidak terpasang (`FEATURE_NOT_INSTALLED`) |
| 500 | Kesalahan server internal |
| 503 | Server tidak dapat menyimpan unggahan atau hasil, atau tidak dapat menjalankan mesin yang dibutuhkan. `code` menunjukkan yang mana. Kesalahan penyimpanan adalah salah satu dari `workspace-cap` (unggahan tidak muat di sisa penyimpanan ruang kerja), `disk-free-floor` (disk berada di bawah batas ruang kosong), `storage-full`, `storage-not-writable`, `storage-write-failed`, atau `storage-unavailable` (sistem berkas lokal atau layanan S3 tidak dapat dijangkau). `ENGINE_UNAVAILABLE` berarti dekoder, ffprobe, atau qpdf tidak dapat berjalan. Coba lagi setelah beberapa saat. Kesalahan penyimpanan hilang saat ruang dibebaskan atau layanan penyimpanan pulih; `ENGINE_UNAVAILABLE` hilang saat administrator memperbaiki atau memasang ulang mesin. |
