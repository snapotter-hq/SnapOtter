---
description: "Eksiksiz REST API başvurusu. Araç uç noktaları, toplu işleme, işlem hatları, dosya kitaplığı, kimlik doğrulama, ekipler ve yönetici işlemleri."
i18n_source_hash: 2be5240e2303
i18n_provenance: human
i18n_output_hash: cee4b42660b8
i18n_hash_version: 2
---

# REST API Başvurusu {#rest-api-reference}

İstek/yanıt örnekleriyle etkileşimli API belgeleri [http://localhost:1349/api/docs](http://localhost:1349/api/docs) adresinde mevcuttur.

Makine tarafından okunabilir belirtimler:
- `/api/v1/openapi.yaml` - OpenAPI 3.1 belirtimi
- `/llms.txt` - LLM dostu özet
- `/llms-full.txt` - Eksiksiz LLM dostu belgeler

## Hız sınırları {#rate-limits}

Her işlem genel hız sınırlayıcısının arkasındadır, bu yüzden bir istemci penceresini aştığında işlem kendi sınırını belirlemese bile herhangi bir uç nokta `429` döndürebilir. Kendi sınırı olan işlemler yanıtlarında `429`u da listeler. `Retry-After` başlığı ne zaman yeniden deneneceğini söyler.

## Kimlik Doğrulama {#authentication}

`AUTH_ENABLED=false` olmadıkça tüm uç noktalar kimlik doğrulaması gerektirir.

### Oturum Belirteci {#session-token}

Yeni bir kurulumda, aşağıdaki araç çağrısının çalışması için varsayılan `admin` hesabının önce parolasını değiştirmesi gerekir. Bkz. [İlk giriş](#first-login).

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

Oturumların süresi 7 gün sonra dolar (`SESSION_DURATION_HOURS` ile yapılandırılabilir).

### İlk giriş {#first-login}

Varsayılan `admin` hesabı parolasını değiştirene kadar, oturum belirteci araç çağrıları ve API anahtarı oluşturma dahil çoğu uç noktadan `MUST_CHANGE_PASSWORD` hata koduyla `403` alır. Aynısı, parolası bir yönetici tarafından sıfırlanan her hesap için de geçerlidir. Giriş yanıtı bunu `user.mustChangePassword: true` ile belirtir. Parolayı girişten aldığınız oturum belirteciyle değiştirin:

```bash
curl -X POST http://localhost:1349/api/auth/change-password \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"admin","newPassword":"<new-password>"}'
```

İsteği gönderen oturum geçerli kalır. Hesabın diğer tüm oturumları kapatılır ve tüm API anahtarları iptal edilir. `SKIP_MUST_CHANGE_PASSWORD=true` ayarı bu zorunluluğu kapatır; CI ve geliştirme için tasarlanmıştır.

### API Anahtarları {#api-keys}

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

Anahtarlar `si_` ön ekiyle işaretlenir ve scrypt karma değerleri olarak saklanır; ham anahtar bir kez gösterilir ve bir daha asla alınamaz.

### Kimlik Doğrulama Uç Noktaları {#auth-endpoints}

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `POST` | `/api/auth/login` | Herkese açık | Oturum aç, oturum belirteci al |
| `POST` | `/api/auth/logout` | Kimlik doğrulamalı | Geçerli oturumu sonlandır |
| `GET` | `/api/auth/session` | Kimlik doğrulamalı | Geçerli oturumu doğrula |
| `POST` | `/api/auth/change-password` | Kimlik doğrulamalı | Kendi parolanı değiştir (diğer tüm oturumları + API anahtarlarını geçersiz kılar) |
| `GET` | `/api/auth/users` | Yönetici | Tüm kullanıcıları listele |
| `POST` | `/api/auth/register` | Yönetici (`users:manage`; önerilen rol yetkisi) | Yeni bir kullanıcı oluştur |
| `PUT` | `/api/auth/users/:id` | Yönetici (`users:manage`; hedef yetkisi) | Kullanıcı rolünü veya ekibini güncelle |
| `POST` | `/api/auth/users/:id/reset-password` | Yönetici (`users:manage`; hedef yetkisi) | Kullanıcının parolasını sıfırla |
| `DELETE` | `/api/auth/users/:id` | Yönetici (`users:manage`; hedef yetkisi) | Bir kullanıcıyı sil |
| `GET` | `/api/v1/config/auth` | Herkese açık | Kimlik doğrulamanın etkin olup olmadığını ve hangi SSO yöntemlerinin sunulduğunu kontrol et |
| `POST` | `/api/auth/mfa/enroll` | Kimlik doğrulamalı | TOTP MFA kaydını başlat. Kurumsal `mfa` özelliğini gerektirir |
| `POST` | `/api/auth/mfa/verify` | Kimlik doğrulamalı | MFA kaydını bir TOTP koduyla onayla |
| `POST` | `/api/auth/mfa/complete` | Herkese açık | Bekleyen bir MFA oturum açma doğrulamasını tamamla |
| `POST` | `/api/auth/mfa/disable` | Kimlik doğrulamalı | Geçerli kullanıcı için MFA'yı devre dışı bırak |
| `POST` | `/api/auth/users/:id/mfa/reset` | Yönetici (`users:manage`; hedef yetkisi) | Bir kullanıcı için MFA'yı sıfırla |
| `GET` | `/api/auth/oidc/login` | Herkese açık | OIDC etkinleştirildiğinde OIDC oturum açmayı başlat |
| `GET` | `/api/auth/oidc/callback` | Herkese açık | OIDC yetkilendirme geri çağırması |
| `GET` | `/api/auth/saml/metadata` | Herkese açık | SAML etkinleştirildiğinde SAML SP meta veri XML'i |
| `GET` | `/api/auth/saml/login` | Herkese açık | SAML oturum açmayı başlat |
| `POST` | `/api/auth/saml/callback` | Herkese açık | SAML doğrulama tüketici hizmeti |

Bir kullanıcı için MFA etkinleştirildiğinde, `POST /api/auth/login` bir oturum belirteci yerine `{"requiresMfa":true,"mfaToken":"..."}` döndürür. Bu `mfaToken` değerini bir TOTP veya kurtarma kodu ile birlikte `/api/auth/mfa/complete` adresine gönderin.

`GET /api/v1/config/auth` returns `authEnabled`, `authMode`, `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled`, `toolPresetsEnabled` and `ssoEnforced` on every instance. `authMode` is `required`, `optional`, `disabled` or `sso`, and `breakGlassActive` reports whether an SSO-only instance has its time-limited local recovery window open. `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled` and `toolPresetsEnabled` are false on a no-login instance whose restricted anonymous role withholds the shared file library, saved pipelines, API keys, job history and cancellation, or tool presets. `authOptional` is true when the app stays open without a login and still shows a sign-in entry. OIDC adds `oidcEnabled`, `oidcProviderName` (null when unset) and `oidcLoginUrl` only when OIDC is enabled. SAML adds `samlEnabled`, `samlProviderName` and `samlLoginUrl` only when SAML is enabled and licensed. `defaultCredentialsActive` is present only when authentication is enabled. When authentication is disabled, or when it is optional and nobody has signed in, `anonymousRole` and `anonymousPermissions` describe the synthetic user. `ssoEnforced` stays false unless the instance is licensed for SSO enforcement.

### İzinler {#permissions}

| İzin | Yönetici | Kullanıcı |
|-----------|:-----:|:----:|
| Araçları kullan | ✓ | ✓ |
| Kendi dosyaları/işlem hatları/API anahtarları | ✓ | ✓ |
| Tüm kullanıcıların dosyalarını/işlem hatlarını/anahtarlarını gör | ✓ | - |
| Ayarları yaz | ✓ | - |
| Kullanıcıları ve ekipleri yönet | ✓ | - |
| Markalamayı yönet | ✓ | - |

## Sağlık Kontrolü {#health-check}

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `GET` | `/api/v1/health` | Herkese açık | Temel sağlık kontrolü. 200 ile `{"status":"healthy","version":"..."}` döndürür veya veritabanına erişilemiyorsa 503 ile `{"status":"unhealthy"}` döndürür. |
| `GET` | `/api/v1/readyz` | Herkese açık | Hazır olma yoklaması. Yapılandırıldığında PostgreSQL, Redis, disk alanı ve S3'ü kontrol eder. Örnek trafik almaması gerektiğinde 503 döndürür. |
| `GET` | `/api/v1/admin/health` | Yönetici (`system:health`) | Çalışma süresi, depolama modu, veritabanı durumu, kuyruk durumu ve GPU kullanılabilirliği dahil ayrıntılı tanılama. |

## Araçları Kullanma {#using-tools}

Her araç aynı deseni izler:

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

`<section>` şunlardan biridir: `image`, `video`, `audio`, `pdf` veya `files`.

- Yükleme `multipart/form-data` şeklindedir.
- `settings`, araca özgü seçeneklere sahip bir JSON dizesidir.
- `clientJobId`, çağırana özgü ilerleme ilişkilendirmesi için isteğe bağlı bir form alanıdır.
- `fileId`, mevcut bir dosya kitaplığı öğesine başvuran isteğe bağlı bir form alanıdır. Bulunduğunda, işlenen çıktı yeni bir sürüm olarak kaydedilir ve yanıt `savedFileId` içerir.
- **Hızlı araçlar** genellikle 200 JSON döndürür: `{"jobId":"...","downloadUrl":"/api/v1/download/<jobId>/<filename>","originalSize":1234,"processedSize":567}`. İşlenen dosyayı `downloadUrl` adresinden alın.
- **Kuyruğa alınan herhangi bir araç**, uzun süre çalışıyorsa veya eşzamanlı bekleme penceresini aşarsa 202 JSON döndürebilir: `{"jobId":"...","async":true,"statusUrl":"/api/v1/jobs/<jobId>","progressUrl":"/api/v1/jobs/<jobId>/progress"}`. `Location` başlığı aynı `statusUrl` değerini taşır. İlerleme için SSE'ye bağlanın veya [İş Durumu](#job-status) uç noktasını yoklayın, ardından tamamlandığında indirin ([İlerleme İzleme](#progress-tracking) bölümüne bakın).
- **Toplu** yollar, genel toplu kayıt defterinde kayıtlı araçlar için doğrudan akışa alınan (`X-Job-Id` başlığıyla) bir ZIP arşivi döndürür.

## Araçlar Başvurusu {#tools-reference}

### Dönüştürme Ön Ayarları {#conversion-presets}

Paylaşılan katalog, `jpg-to-png`, `mov-to-mp4`, `m4a-to-mp3`, `pdf-to-jpg` ve `excel-to-csv` gibi 121 özel dönüştürme ön ayarı uç noktası içerir. Ön ayarlar birinci sınıf araç yollarıdır:

`POST /api/v1/tools/<section>/<presetId>`

Her ön ayar çıktı biçimini kilitler ve `convert`, `convert-video`, `extract-audio`, `convert-audio`, `image-to-pdf`, `pdf-to-image`, `svg-to-raster` veya `convert-spreadsheet` gibi bir temel araca yetki devreder. Eksiksiz yol tablosu ve isteğe bağlı ayarlar için [Dönüştürme Ön Ayarları](/tr/tools/conversion-presets) bölümüne bakın.

Sıkıştırma ön ayarları da aynı şekilde çalışır. `compress-image-to-20kb`, `compress-image-to-50kb`, `compress-image-to-100kb`, `compress-image-to-200kb` ve `compress-image-to-500kb` `compress` çalıştırır; `compress-pdf-to-100kb`, `compress-pdf-to-200kb`, `compress-pdf-to-500kb`, `compress-pdf-to-1mb` ve `compress-pdf-to-2mb` ise `compress-pdf` çalıştırır. Her biri `mode` değerini `targetSize` olarak, `targetSizeKb` değerini de adındaki boyut olarak sabitler. Beş `compress-image-to-*kb` yolu kullanımdan kaldırılmıştır ancak çalışmaya devam eder. Bunun yerine `compress` uç noktasını `{"mode":"targetSize","targetSizeKb":N}` ile çağırın.

### Temel Öğeler {#essentials}

| Araç Kimliği | Ad | Anahtar ayarlar |
|---------|------|-------------|
| `resize` | Yeniden Boyutlandır | `width`, `height` (piksel veya `unit` `cm`/`mm`/`in` olduğunda fiziksel boyut), `unit` (`px`/`cm`/`mm`/`in`), `dpi` (1-2400, varsayılan 300), `fit` (cover/contain/fill/inside/outside), `percentage`, `withoutEnlargement`, `preset` (23 sosyal medya tuval kimliği), `background` (contain için hex dolgu rengi) |
| `crop` | Kırp | `left`, `top`, `width`, `height`, `unit` (px/yüzde) |
| `document-scanner` | Belge Tara | `corners` (percent), `mode` (color/grayscale/black-white), `maxDimension` |
| `rotate` | Döndür ve Çevir | `angle`, `horizontal` (bool), `vertical` (bool), `transparent` (bool; yalnızca PNG/WebP/AVIF/TIFF/JXL, JPEG/GIF siyah kalır) |
| `convert` | Dönüştür | `format` (jpg/png/webp/avif/tiff/gif/heic/heif), `quality` |
| `compress` | Sıkıştır | `mode` (quality/targetSize), `quality` (1–100), `targetSizeKb` |
| `signature-for-forms` | Formlar için İmza | `width`, `height`, `background` (white/transparent), `format` (png/jpeg), `maxSizeKb`, `threshold` (1-254) |

### İyileştirme {#optimization}

| Araç Kimliği | Ad | Anahtar ayarlar |
|---------|------|-------------|
| `optimize-for-web` | Web İçin İyileştir | `format` (webp/jpeg/avif/png), `quality`, `maxWidth`, `maxHeight`, `progressive`, `stripMetadata` |
| `optimize-svg` | SVG Optimize Et | `precision` (0-8), `multipass` (bool), `removeMetadata` (bool), `pretty` (bool) |
| `strip-metadata` | Meta Verileri Kaldır | - |
| `edit-metadata` | Meta Verileri Düzenle | `title`, `description`, `author`, `copyright`, `keywords`, `gps` (enlem/boylam), `dateTime` |
| `image-dpi` | Görüntü DPI ayarla | `dpi` (1-2400, ön ayarlar 72/96/150/300/600), `mode` (metadataOnly/resample) |
| `bulk-rename` | Toplu Yeniden Adlandır | `pattern` (`{n}`, `{date}`, `{original}` destekler), `startIndex`, `padding` |
| `image-to-pdf` | Görüntüden PDF'ye | `pageSize` (A4/Letter/...), `orientation`, `margin`, `targetSize` ({value, unit}) |
| `favicon` | Favicon Oluşturucu | `padding`, `backgroundColor`, `borderRadius` - tüm standart boyutları oluşturur |

### Ayarlamalar {#adjustments}

| Araç Kimliği | Ad | Anahtar ayarlar |
|---------|------|-------------|
| `adjust-colors` | Renkleri Ayarla | `brightness`, `contrast`, `exposure`, `saturation`, `temperature`, `tint`, `hue`, `sharpness`, `red`, `green`, `blue`, `effect` (none/grayscale/sepia/invert) |
| `sharpening` | Keskinleştirme | `method` (adaptive/unsharp-mask/high-pass), `sigma`, `m1`, `m2`, `x1`, `y2`, `y3`, `amount`, `radius`, `threshold`, `strength`, `kernelSize` (3/5), `denoise` (off/light/medium/strong) |
| `replace-color` | Rengi Değiştir | `sourceColor`, `targetColor` (değiştirme), `makeTransparent`, `tolerance` |
| `color-blindness` | Renk Körlüğü Simülasyonu | `simulationType` (protanopia/deuteranopia/tritanopia/protanomaly/deuteranomaly/tritanomaly/achromatopsia/blueConeMonochromacy, varsayılan "deuteranomaly") |
| `duotone` | İkili Ton | `shadow` (hex), `highlight` (hex), `intensity` (0-100) |
| `pixelate` | Pikselleştir | `blockSize` (2-128), `region` (kısmi pikselleştirme için {left, top, width, height}) |
| `vignette` | Vinyet | `strength` (0.1-1), `color` (hex), `radius`, `softness`, `roundness`, `centerX`, `centerY` |

### Yapay Zeka Araçları {#ai-tools}

Tüm yapay zeka araçları kendi donanımınızda çalışır: varsayılan olarak CPU'da veya desteklenen bir NVIDIA GPU mevcut olduğunda NVIDIA CUDA'da. VA-API, Quick Sync veya OpenCL aracılığıyla Intel/AMD iGPU hızlandırması yapay zeka çıkarımı için bugün desteklenmemektedir. İnternet gerekmez.

| Araç Kimliği | Ad | Yapay Zeka Modeli | Anahtar ayarlar |
|---------|------|---------|-------------|
| `remove-background` | Arka Planı Kaldır | rembg (BiRefNet / U2-Net) | Aşama 1: `model`, `edgeRefine` (0-3), `decontaminate`. Aşama 2 (`/api/v1/tools/image/remove-background/effects`), `/batch` ve işlem hatları: `backgroundType` (transparent/color/gradient/blur ve `/effects` üzerinde image), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurEnabled`, `blurIntensity`, `shadowEnabled`, `shadowOpacity`, `outputFormat` (png/webp/avif) |
| `remove-gif-background` | GIF Arka Planını Kaldır | rembg, kare kare | `model`, `outputFormat` (webp/gif/apng), `backgroundType` (transparent/color/gradient/blur/image), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurIntensity` (0-100), `shadowEnabled`, `shadowOpacity` (0-100), `edgeRefine` (0-3), `decontaminate` |
| `upscale` | Görüntü Ölçek Büyütme | RealESRGAN | `scale` (2/4), `model`, `faceEnhance`, `denoise`, `format`, `quality` |
| `erase-object` | Nesne Silici | LaMa (ONNX) | Maske ikinci dosya parçası olarak gönderilir (alan adı `mask`), `format`, `quality` |
| `ocr` | OCR / Metin Çıkarma | Tesseract (hızlı); RapidOCR + PP-OCR ONNX (dengeli/en iyi) | `quality` (hızlı/dengeli/en iyi), `language`, `enhance` |
| `blur-faces` | Yüz / PII Bulanıklaştırma | MediaPipe | `blurRadius`, `sensitivity` |
| `smart-crop` | Akıllı Kırpma | MediaPipe + Sharp | `mode` (subject/face/trim), `strategy` (attention/entropy), `width`, `height`, `padding`, `facePreset` (closeup/head-shoulders/upper-body/half-body), `sensitivity`, `threshold`, `padToSquare`, `padColor`, `targetSize`, `quality` |
| `remove-text-watermark` | Metin Filigranı Kaldırma | LaMa (ONNX) + Tesseract / RapidOCR | `regions`, `detect`, `sensitivity`, `padding`, `detector` (fast/balanced/best), `language`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `product-photo-finish` | Ürün Fotoğrafı Cilası | rembg (BiRefNet) + Sharp | `margin`, `liftStrength`, `backdrop` (keep/color), `backgroundColor`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `image-enhancement` | Görüntü İyileştirme | Analiz tabanlı | `mode` (auto/exposure/contrast/color/sharpness), `strength` |
| `enhance-faces` | Yüz İyileştirme | GFPGAN / CodeFormer | `model` (gfpgan/codeformer), `strength`, `sensitivity`, `centerFace` |
| `colorize` | Yapay Zeka Renklendirme | DDColor | `intensity`, `model` |
| `alt-text` | AI Alt Text | Salesforce BLIP | `length` (short/medium/detailed), `style` (neutral/descriptive) |
| `noise-removal` | Gürültü Kaldırma | Kademeli gürültü giderme | `tier` (quick/balanced/quality/maximum), `strength`, `detailPreservation`, `colorNoise`, `format`, `quality` |
| `red-eye-removal` | Kırmızı Göz Giderme | Yüz işaret noktası + renk analizi | `sensitivity`, `strength` |
| `restore-photo` | Fotoğraf Onarımı | Çok adımlı işlem hattı | `mode` (auto/light/heavy), `scratchRemoval`, `faceEnhancement`, `fidelity`, `denoise`, `denoiseStrength`, `colorize` |
| `passport-photo` | Vesikalık Fotoğraf | MediaPipe işaret noktaları | İki aşamalı akış. Çözümleme, multipart `file` kullanır; oluşturma, `countryCode`, `bgColor`, `printLayout` (none/4x6/a4), işaret noktaları, görüntü boyutları içeren JSON kullanır |
| `content-aware-resize` | İçerik Duyarlı Yeniden Boyutlandırma | Dikiş oyma (caire) | `width`, `height`, `protectFaces`, `blurRadius`, `sobelThreshold`, `square` |
| `transparency-fixer` | PNG Saydamlık Düzeltici | BiRefNet HR-matting | `defringe` (0-100), `outputFormat` (png/webp) |
| `background-replace` | Arka Plan Değiştir | rembg (BiRefNet) | `backgroundType` (color/gradient), `color` (hex), `gradientColor1`, `gradientColor2`, `gradientAngle`, `feather` (0-20), `format` (png/webp) |
| `blur-background` | Arka Planı Bulanıklaştır | rembg (BiRefNet) | `intensity` (1-100), `feather` (0-20), `format` (png/webp) |
| `ai-canvas-expand` | Yapay Zeka Tuval Genişletme | LaMa (outpainting) | `extendTop`, `extendRight`, `extendBottom`, `extendLeft` (px), `tier` (fast/balanced/high), `format`, `quality` |

### Filigran ve Yer Paylaşımı {#watermark-overlay}

| Araç Kimliği | Ad | Anahtar ayarlar |
|---------|------|-------------|
| `watermark-text` | Metin Filigranı | `text`, `font`, `fontSize`, `color`, `opacity`, `position`, `rotation`, `tile` |
| `watermark-image` | Görüntü Filigranı | `opacity`, `position`, `scale` - ikinci dosya filigrandır |
| `text-overlay` | Metin Yer Paylaşımı | `text`, `font`, `fontSize`, `color`, `x`, `y`, `background`, `padding`, `borderRadius` |
| `compose` | Görüntü Kompozisyonu | `x`, `y`, `opacity`, `blend` - ikinci dosya üstte katmanlanır |
| `meme-generator` | Meme Oluşturucu | `templateId`, `textLayout` (top-bottom/top-only/bottom-only/center/side-by-side), `textBoxes` ([{id, text}]), `fontFamily` (anton/arial-black/comic-sans/montserrat/bebas-neue/permanent-marker/roboto), `fontSize`, `textColor`, `strokeColor`, `textAlign`, `allCaps`. Şablon modunu (`templateId` içeren JSON gövdesi) veya özel görüntü modunu (dosya içeren multipart) destekler. |
| `annotate` | Açıklama Ekle | İsteğe bağlı ikinci saydam PNG `file` katmanı veya bildirimsel `annotations` (`arrow`, `rect`, `ellipse`, `line`, `text`, `blur`), `format` (auto/png/jpeg/webp/avif/tiff), `quality` (1-100) |

### Yardımcı Programlar {#utilities}

| Araç Kimliği | Ad | Anahtar ayarlar |
|---------|------|-------------|
| `info` | Görüntü Bilgisi | - (genişlik, yükseklik, biçim, boyut, kanallar, hasAlpha, DPI, EXIF döndürür) |
| `compare` | Görüntü Karşılaştırma | `mode` (side-by-side/overlay/diff), `diffThreshold` - ikinci dosya karşılaştırma hedefidir |
| `find-duplicates` | Yinelenenleri Bul | `threshold` (algısal karma mesafesi, varsayılan 8) - çok dosyalı |
| `color-palette` | Renk Paleti | `count` (baskın renk sayısı), `format` (hex/rgb) |
| `qr-generate` | QR Kod Oluşturucu | `data`, `size`, `margin`, `colorDark`, `colorLight`, `errorCorrectionLevel`, `dotStyle`, `cornerStyle`, `logo` (isteğe bağlı dosya) |
| `barcode-read` | Barkod Okuyucu | - (QR, EAN, Code128, DataMatrix vb. otomatik algılar) |
| `image-to-base64` | Görüntüden Base64'e | `format` (data-uri/plain), `mimeType` |
| `html-to-image` | HTML'den Görüntüye | `url`, `format` (png/jpg/webp), `quality`, `fullPage`, `devicePreset` (desktop/tablet/mobile/custom), `viewportWidth`, `viewportHeight` |
| `histogram` | Histogram | `scale` (linear/log) - RGB histogram grafiği + kanal başına istatistikler döndürür |
| `lqip-placeholder` | LQIP Yer Tutucu | `width` (4-64), `blur`, `strategy` (blur/pixelate/solid), `format` (webp/png/jpeg), `quality` |
| `barcode-generate` | Barkod Oluşturucu | `text`, `type` (code128/ean13/upca/code39/itf14/datamatrix), `scale` (1-8), `includeText` (bool). JSON gövdesi, dosya yükleme yok. |
| `aspect-ratio-calculator` | En boy oranı hesaplayıcı | `width`, `height`, `newWidth`, `newHeight`, `round` (bool). JSON gövdesi, dosya yükleme yok; eksik değeri döndürür. |

### Düzen ve Kompozisyon {#layout-composition}

| Araç Kimliği | Ad | Anahtar ayarlar |
|---------|------|-------------|
| `collage` | Kolaj / Izgara | `template`, `gap`, `backgroundColor`, `borderRadius` - çok dosyalı |
| `stitch` | Birleştir / Bir Araya Getir | `direction` (horizontal/vertical/grid), `gap`, `backgroundColor`, `alignment` - çok dosyalı |
| `split` | Görüntü Bölme | `mode` (grid/rows/cols), `rows`, `cols`, `tileWidth`, `tileHeight` |
| `multi-photo-extract` | Fotoğrafları çıkar | `backgroundTolerance` (1-255), `minArea` (0.1-50, percent of page), `maxPhotos` (1-50), `padding` (0-200 px), `outputFormat` (png/jpg/webp), `quality` (1-100) |
| `border` | Kenarlık ve Çerçeve | `width`, `color`, `style` (solid/gradient/pattern), `borderRadius`, `padding`, `shadow` |
| `beautify` | Ekran Görüntüsünü Güzelleştir | `backgroundType` (solid/linear-gradient/radial-gradient/image/transparent), `gradientStops`, `padding`, `borderRadius`, `shadowPreset`, `frame` (none/macos-light/macos-dark/windows-light/windows-dark/browser-light/browser-dark/iphone/macbook/ipad/...), `socialPreset` (none/twitter/linkedin/instagram-square/instagram-story/facebook/producthunt), `watermarkText`, `outputFormat` |
| `mockup-generator` | Mockup Oluşturucu | `template` (iphone/ipad/macbook/phone-tilted/monitor/poster-frame/poster-angled/mug/tshirt/custom), `customCorners`, `fit` (cover/contain/stretch), `backgroundType`, `padding`, `shadowPreset`, `outputFormat` |
| `circle-crop` | Dairesel Kırpma | `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `rounded-crop` | Yuvarlatılmış Kırpma | `shape` (rounded-square/squircle), `cornerRadius` (0-50, kısa kenarın yüzdesi), `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `image-pad` | Görüntü Dolgusu | `target` (16:9/9:16/1:1/4:3/3:4/custom), `ratioW`, `ratioH`, `background` (color/transparent/blur), `color` (hex), `padding` (0-50%) |
| `sprite-sheet` | Sprite Sayfası | `columns` (1-16), `padding`, `background` (hex), `format` (png/webp/jpeg), `quality` - çok dosyalı (2-64 görüntü) |

### Biçim ve Dönüştürme {#format-conversion}

| Araç Kimliği | Ad | Anahtar ayarlar |
|---------|------|-------------|
| `svg-to-raster` | SVG'den Rastere | `format` (png/jpeg/webp/avif/tiff/gif/heif), `width`, `height`, `scale`, `dpi`, `background` |
| `vectorize` | Görüntüden SVG'ye | `colorMode` (bw/color), `threshold`, `colorPrecision`, `filterSpeckle`, `pathMode` (none/polygon/spline) |
| `gif-tools` | GIF Araçları | `mode` (resize/optimize/speed/reverse/extract/rotate), `width`, `height`, `percentage`, `colors` (2/4/16/256), `dither`, `effort`, `speedFactor`, `extractMode` (single/range/all), `frameNumber`, `frameStart`, `frameEnd`, `extractFormat` (png/webp), `angle` (90/180/270), `flipH`, `flipV`, `loop` |
| `gif-webp` | GIF/WebP Dönüştürücü | `quality` (1-100), `lossless` (bool), `resizePercent` (10-100) |

### Video Araçları {#video-tools}

| Araç Kimliği | Ad | Anahtar ayarlar |
|---------|------|-------------|
| `convert-video` | Video Dönüştür | `format` (mp4/mov/webm/avi/mkv), `quality` (high/balanced/small) |
| `compress-video` | Video Sıkıştır | `mode` (quality/targetSize), `quality` (light/balanced/strong), `resolution` (original/1080p/720p/480p), `targetSizeKb` |
| `trim-video` | Video Kırp | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS`, `precise` (bool, kare tam kesim) |
| `mute-video` | Videoyu Sustur | - |
| `video-to-gif` | Videodan GIF'e | `fps` (1-30), `width`, `startS`, `durationS` (maks. 60sn) |
| `resize-video` | Videoyu Yeniden Boyutlandır | `width`, `height`, `preset` (custom/2160p/1440p/1080p/720p/480p/360p) |
| `crop-video` | Video Kırpma | `width`, `height`, `x`, `y` |
| `rotate-video` | Videoyu Döndür | `transform` (cw90/ccw90/180/hflip/vflip) |
| `change-fps` | FPS'yi Değiştir | `fps` (1-120) |
| `interpolate-video` | Video Ara Değerleme | `mode` (fps/multiplier), `fps` (1-240), `multiplier` (2/4), `quality` (standard/high) |
| `upscale-video` | Videoyu Büyüt | `scale` (2/4) |
| `video-color` | Video Rengi | `brightness`, `contrast`, `saturation`, `gamma` |
| `video-speed` | Video Hızı | `factor` (0.25-4), `keepPitch` (bool) |
| `reverse-video` | Videoyu Ters Çevir | - (varsayılan olarak maks 5 dakika; `REVERSE_VIDEO_MAX_DURATION_S`) |
| `video-loudnorm` | Sesi Normalleştir | - (EBU R128) |
| `aspect-pad` | En Boy Dolgusu | `target` (16:9/9:16/1:1/4:5/4:3/3:4/custom), `ratioW`, `ratioH`, `fill` (pad/blur/crop), `color` (hex), `blur` (2-50) |
| `blur-pad` | Bulanık Dolgu | `target` (16:9/9:16/1:1/4:3/3:4), `blur` (2-50) |
| `watermark-video` | Videoya Filigran Ekle | `text`, `position`, `fontSize`, `opacity`, `color` |
| `stabilize-video` | Videoyu Sabitle | `smoothing` (5-60, kare cinsinden) |
| `gif-to-video` | GIF'den Videoya | `format` (mp4/webm/mov) |
| `video-to-webp` | Videodan WebP'ye | `fps`, `width`, `quality`, `loop` (bool) |
| `video-to-avif` | Videodan AVIF | `fps` (1-30), `width` (64-1280), `startS`, `durationS` (maks. 60sn), `quality` (1-100), `loop` (bool) |
| `video-to-frames` | Videodan Karelere | `mode` (all/nth/timestamps), `n`, `timestamps`, `format` (png/jpg) |
| `merge-videos` | Videoları Birleştir | - (çok dosyalı, ilk videonun çözünürlüğüne normalleştirilir) |
| `replace-audio` | Sesi Değiştir | - (video + ses dosyası, iki dosya) |
| `burn-subtitles` | Altyazıları Göm | `fontSize` (8-72) - video + altyazı dosyası |
| `embed-subtitles` | Altyazıları Yerleştir | `language` (ISO 639-2/B kodu) - video + altyazı dosyası |
| `extract-subtitles` | Altyazıları Çıkar | - (SRT çıktısı verir) |
| `convert-subtitles` | Altyazı Dönüştür | `format` (srt/vtt/ass), `encoding` (auto/utf-8/windows-1252/windows-1250/windows-1251/windows-1256/iso-8859-2/gb18030/big5/shift_jis/euc-kr) |
| `images-to-video` | Görüntülerden Videoya | `secondsPerImage` (0.5-10), `resolution` (1080p/720p/kare), `fps` - çok dosyalı |
| `video-metadata` | Video Meta Verilerini Temizle | - |
| `auto-subtitles` | Otomatik Altyazılar (Yapay Zeka) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `format` (srt/vtt) |
| `extract-audio` | Sesi Çıkar | `format` (mp3/wav/m4a/ogg) |

### Ses Araçları {#audio-tools}

| Araç Kimliği | Ad | Anahtar ayarlar |
|---------|------|-------------|
| `convert-audio` | Ses Dönüştür | `format` (mp3/wav/ogg/flac/m4a), `mode` (bitrate/targetSize), `bitrateKbps` (32-320), `targetSizeKb`, `sampleRate` |
| `trim-audio` | Sesi Kırp | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS` |
| `volume-adjust` | Ses Düzeyini Ayarla | `gainDb` (-30 ile 30 arası) |
| `normalize-audio` | Sesi Normalleştir | - (EBU R128, -16 LUFS) |
| `fade-audio` | Sesi Soldur | `fadeInS` (0-30), `fadeOutS` (0-30); en az biri 0'dan büyük olmalı |
| `reverse-audio` | Sesi Ters Çevir | - |
| `audio-speed` | Ses Hızı | `factor` (0.25-4) |
| `pitch-shift` | Perde Kaydırma | `semitones` (-12 ile 12 arası) |
| `audio-channels` | Ses Kanalları | `mode` (stereo-to-mono/mono-to-stereo/swap) |
| `silence-removal` | Sessizlik Kaldırma | `thresholdDb` (-80 ile -20 arası), `minSilenceS` (0.1-5) |
| `noise-reduction` | Gürültü Azaltma | `strength` (light/medium/strong) |
| `merge-audio` | Sesi Birleştir | `format` (mp3/wav/flac/m4a) - çok dosyalı |
| `split-audio` | Sesi Böl | `mode` (time/parts/silence), `segmentS`, `parts`, `thresholdDb`, `minSilenceS` |
| `ringtone-maker` | Zil Sesi Oluşturucu | `startS`, `durationS` (1-30) |
| `waveform-image` | Dalga Formu Görüntüsü | `width`, `height`, `color` (hex) |
| `waveform-to-audio` | Dalga Formundan Sese | `duration` (0.5-120), `carrier` (tone/noise), `frequency` (40-12000), `gainDb` (-30 to 24), `channelMode` (mono/stereo) |
| `audio-metadata` | Ses Meta Verileri | `strip` (bool), `title`, `artist`, `album` |
| `transcribe-audio` | Sesi Metne Dök (Yapay Zeka) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `outputFormat` (txt/srt/vtt) |
| `stem-separation` | Stem Ayırma (Yapay Zeka) | `mode` (two-stem/four-stem), `model` (htdemucs/htdemucs_ft), `outputFormat` (mp3/wav/flac) |

### Belge Araçları {#document-tools}

| Araç Kimliği | Ad | Anahtar ayarlar |
|---------|------|-------------|
| `merge-pdf` | PDF'leri Birleştir | - (çok dosyalı, en fazla 20 PDF) |
| `split-pdf` | PDF'yi Böl | `mode` (range/every), `range`, `everyN` (1-500) |
| `compress-pdf` | PDF'yi Sıkıştır | `mode` (quality/targetSize), `quality` (1-100), `targetSizeKb` |
| `rotate-pdf` | PDF'yi Döndür | `angle` (90/180/270), `range` (sayfa aralığı) |
| `extract-pages` | Sayfaları Çıkar | `range` (qpdf söz dizimi, örn. "1-5,8,10-z") |
| `remove-pages` | Sayfaları Kaldır | `pages` (kaldırılacak qpdf aralığı) |
| `organize-pdf` | PDF'yi Düzenle | `order` (qpdf sayfa sırası, örn. "3,1,2,5-z") |
| `multi-tool-pdf` | PDF Çoklu Araç | `items` (sayfa planı, `[{doc, page, rot}]`, en fazla 1200 sayfa), `pageCounts` - çok dosyalı (en fazla 20 PDF) |
| `protect-pdf` | PDF'yi Koru | `userPassword`, `ownerPassword` (AES-256) |
| `unlock-pdf` | PDF Kilidini Aç | `password` |
| `repair-pdf` | PDF'yi Onar | - |
| `linearize-pdf` | PDF'yi Web İçin İyileştir | - (hızlı web görüntüleme için doğrusallaştırır) |
| `grayscale-pdf` | PDF'yi Gri Tonlamaya Çevir | - |
| `pdfa-convert` | PDF/A Dönüştür | - (arşiv PDF/A-2) |
| `crop-pdf` | PDF'yi Kırp | `mode` (uniform/sides/region), `margin` (0-2000 punto), `top`/`right`/`bottom`/`left`, `x`/`y`/`width`/`height` |
| `resize-pdf-pages` | PDF Sayfalarını Yeniden Boyutlandır | `pageSize` (`4x6in`, `100x150mm`, `a4`, `a5`, `a6`, `letter`, `legal`, `custom`), `width`, `height`, `unit` (`in`, `mm`), `keepOrientation` |
| `nup-pdf` | N-up PDF | `perSheet` (2/3/4/8/9/12/16), `border` (varsayılan: true), `margin` (punto, 0-72, varsayılan 0) |
| `booklet-pdf` | Kitapçık PDF | `perSheet` (2/4/6/8) |
| `watermark-pdf` | PDF'ye Filigran Ekle | `text`, `position`, `fontSize`, `opacity`, `rotation` |
| `pdf-page-numbers` | PDF Sayfa Numaraları | `position` (bl/bc/br/tl/tc/tr), `fontSize` |
| `flatten-pdf` | PDF'yi Düzleştir | - (formları ve ek açıklamaları sabitler) |
| `fill-pdf-form` | PDF Formu Doldur | `fields` (object), `flatten` (bool) |
| `redact-pdf` | PDF'yi Redakte Et | `terms` (string[]), `areas` (`{page,x,y,w,h}[]`), `fill` (black/white), `caseSensitive` (bool) |
| `annotate-pdf` | PDF Notları | `items` (`{page,x,y,w,h}`) |
| `edit-pdf` | PDF Editor | PDF `file` (şifreliyse `password`) veya bir düzenleyici `sessionId` ile bir `ops` düzenleme belgesi JSON'u içeren özel multipart yol |
| `sign-pdf` | PDF İmzala | PDF `file`, imza dosyaları `sig0`, `sig1` ve `placements` JSON dizisi içeren özel multipart yol |
| `pdf-to-text` | PDF'den Metne | - |
| `pdf-to-excel` | PDF'den Excel'e | `mode` (tables/text), `output` (xlsx/csv), `pages` |
| `pdf-to-word` | PDF'den Word'e | - |
| `extract-pdf-images` | PDF'ten Görsel Çıkar | `pages` (all/range), `minSize`, `format` (original/png/jpg) |
| `pdf-to-markdown` | PDF'den Markdown'a | - (`.md` dosyası döndürür) |
| `pdf-metadata` | PDF Meta Verileri | `title`, `author`, `subject`, `keywords`, `stripAll` |
| `convert-document` | Belge Dönüştür | `format` (docx/odt/rtf/txt) |
| `convert-presentation` | Sunum Dönüştür | `format` (pptx/odp) |
| `convert-spreadsheet` | Elektronik Tablo Dönüştür | `format` (xlsx/ods/csv) |
| `excel-to-pdf` | Excel'den PDF'ye | - |
| `word-to-pdf` | Word'den PDF'ye | - |
| `unlock-office` | Office Dosyasının Kilidini Aç | `password` (isteğe bağlı) |
| `powerpoint-to-pdf` | PowerPoint'ten PDF'ye | - |
| `html-to-pdf` | HTML'den PDF'ye | - (uzak kaynaklar devre dışı) |
| `docx-to-markdown` | Word'den Markdown'a | - (belge görsel içeriyorsa ZIP) |
| `markdown-to-docx` | Markdown'dan Word'e | - |
| `markdown-to-html` | Markdown'dan HTML'ye | - |
| `markdown-to-pdf` | Markdown'dan PDF'ye | - (uzak kaynaklar devre dışı) |
| `epub-convert` | EPUB Dönüştür | `format` (pdf/docx/html/md) |
| `to-epub` | EPUB'a Dönüştür | - (.docx, .md, .html, .txt kabul eder) |
| `ocr-pdf` | PDF OCR (Yapay Zeka) | `quality` (fast/balanced/best), `language` (auto/en/de/fr/es/zh/ja/ko), `pages` |
| `pdf-to-image` | PDF'den Görüntüye | `pages` (all/range), `format`, `dpi`, `quality` |
| `pdf-to-jpg` | PDF'den JPG'ye | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-png` | PDF'den PNG'ye | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-tiff` | PDF'den TIFF'e | `pages`, `dpi`, `quality`, `colorMode` |

### Dosya Araçları {#file-tools}

| Araç Kimliği | Ad | Anahtar ayarlar |
|---------|------|-------------|
| `chart-maker` | Grafik Oluşturucu | `kind` (bar/line/pie), `title`, `width`, `height` |
| `csv-excel` | CSV'den Excel'e | `sheet` (XLSX girişi için çalışma sayfası numarası) - çift yönlü |
| `csv-json` | CSV'den JSON'a | `pretty` (bool) - çift yönlü |
| `csv-to-sql` | CSV / Excel'den SQL'e | `tableName`, `dialect` (postgres/mysql/sqlite), `createTable` (bool), `rowsPerInsert` (1-1000), `sheet` (XLSX çalışma sayfası) |
| `json-xml` | JSON'dan XML'e | `pretty` (bool) - çift yönlü |
| `split-csv` | CSV'yi Böl | `rowsPerFile` (1-1000000), `keepHeader` (bool) |
| `merge-csvs` | CSV'leri Birleştir | - (çok dosyalı, eşleşen sütunlar) |
| `merge-text` | Metin Dosyalarını Birleştir | `separator` (blank-line/rule/filename-heading) - çok dosyalı, 2-50 dosya |
| `yaml-json` | YAML / JSON | - (çift yönlü) |
| `xml-to-csv` | XML'den CSV'ye | - (yinelenen öğeleri otomatik bulur) |
| `convert-font` | Yazı Tipi Dönüştür | `format` (ttf, otf, woff, woff2) |
| `convert-case` | Büyük/Küçük Harf Dönüştür | `text`, `mode` (upper/lower/sentence/title/capitalized/inverse/alternating/camel/pascal/snake/kebab), `locale` (BCP 47 etiketi). JSON gövdesi, dosya yükleme yok; dönüştürülen metni döndürür. |
| `proportion-calculator` | Orantı Hesaplayıcı | `a`, `b`, `c`, `mode` (direct/inverse). JSON gövdesi, dosya yükleme yok; eksik değeri döndürür. |
| `base64` | Base64 Kodla / Çöz | `text`, `mode` (encode/decode), `urlSafe` (bool). JSON gövdesi, dosya yükleme yok; dönüştürülen metni döndürür. |
| `excel-to-csv` | Excel'den CSV'ye | `convert-spreadsheet` tarafından desteklenen özel dönüştürme ön ayarı |
| `otf-to-ttf` | OTF'den TTF'ye | `convert-font` tarafından desteklenen özel dönüştürme ön ayarı |
| `woff-to-ttf` | WOFF'den TTF'ye | `convert-font` tarafından desteklenen özel dönüştürme ön ayarı |
| `woff2-to-ttf` | WOFF2'den TTF'ye | `convert-font` tarafından desteklenen özel dönüştürme ön ayarı |
| `ttf-to-woff2` | TTF'den WOFF2'ye | `convert-font` tarafından desteklenen özel dönüştürme ön ayarı |
| `create-zip` | ZIP Oluştur | - (çok dosyalı, 2-50 dosya) |
| `extract-zip` | ZIP Ayıkla | - (bomba korumalı) |

### HTML'den Görüntüye {#html-to-image}

Bir web sayfasını görüntü olarak yakalayın. Diğer araçların aksine bu uç nokta, multipart form verisi yerine `application/json` kabul eder (dosya yükleme gerekmez).

**Uç nokta:** `POST /api/v1/tools/image/html-to-image`

**Content-Type:** `application/json`

| Parametre | Tür | Varsayılan | Açıklama |
|-----------|------|---------|-------------|
| `url` | string | (zorunlu) | Yakalanacak URL (yalnızca http/https) |
| `format` | string | `"png"` | Çıktı biçimi: `jpg`, `png`, `webp` |
| `quality` | number | `90` | Kalite 1-100 (yalnızca JPG/WebP) |
| `fullPage` | boolean | `false` | Kaydırılabilir tüm sayfayı yakala |
| `devicePreset` | string | `"desktop"` | `desktop`, `tablet`, `mobile`, `custom` |
| `viewportWidth` | number | `1280` | Özel görüntü alanı genişliği 320-3840 |
| `viewportHeight` | number | `720` | Özel görüntü alanı yüksekliği 320-2160 |
| `clientJobId` | string | (otomatik) | Kendi iş kimliğiniz; böylece yanıt gelmeden ilerleme akışını açabilirsiniz |

**Örnek:**

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/html-to-image \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://snapotter.com", "format": "png", "devicePreset": "desktop"}'
```

**Yanıt:**

```json
{
  "jobId": "uuid",
  "downloadUrl": "/api/v1/download/{jobId}/screenshot.png",
  "originalSize": 0,
  "processedSize": 54321
}
```

Yakalama, kuyruktaki bir iş olarak çalışır. Eşzamanlı bekleme süresi içinde biterse yukarıdaki sonucu `200` ile alırsınız. Daha yavaş bir yakalama `{"jobId":"...","async":true}` ile `202` döndürür; [İlerleme Takibi](#progress-tracking) bölümünde anlatıldığı gibi izleyin. 2.3.0 sürümüne kadar bu uç nokta her zaman bekleyip `200` döndürüyordu; bu yüzden yalnızca `200` işleyen betikler `202` de işlemelidir.

### Araç Alt Yolları {#tool-sub-routes}

Bazı araçlar standart `POST /api/v1/tools/<section>/<toolId>` dışında ek uç noktalar sunar:

| Yöntem | Yol | Açıklama |
|--------|------|-------------|
| `GET` | `/api/v1/tools/popular` | Popüler araç kimliklerini döndürür, kullanım verileri az olduğunda özenle seçilmiş bir varsayılan listeye geri döner |
| `POST` | `/api/v1/tools/image/remove-background/effects` | Yapay zekayı yeniden çalıştırmadan arka plan efektleri (renk/gradyan/bulanıklaştırma/gölge) uygula. İlk kaldırmadan önbelleğe alınan maskeyi kullanır. |
| `POST` | `/api/v1/tools/image/edit-metadata/inspect` | Bir görüntüden mevcut EXIF/IPTC/XMP meta verilerini oku |
| `POST` | `/api/v1/tools/image/strip-metadata/inspect` | Kaldırmadan önce meta veri alanlarını incele |
| `POST` | `/api/v1/tools/image/passport-photo/analyze` | 1. Aşama: Yapay zeka yüz algılama + arka plan kaldırma. Yüz işaret noktalarını ve önbelleğe alınan verileri döndürür. |
| `POST` | `/api/v1/tools/image/passport-photo/generate` | 2. Aşama: Önbelleğe alınan analizi kullanarak kırp, yeniden boyutlandır ve döşe. Yapay zeka yeniden çalıştırılmaz. |
| `POST` | `/api/v1/tools/image/gif-tools/info` | GIF meta verilerini al (kare sayısı, boyutlar, süre) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/info` | PDF meta verilerini al (sayfa sayısı, boyutlar) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/preview` | Belirli bir PDF sayfasının önizlemesini oluştur |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/info` | Özel JPG ön ayarı için PDF meta verilerini al |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/preview` | JPG ön ayarı PDF sayfa önizlemesi oluştur |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/info` | Özel PNG ön ayarı için PDF meta verilerini al |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/preview` | PNG ön ayarı PDF sayfa önizlemesi oluştur |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/info` | Özel TIFF ön ayarı için PDF meta verilerini al |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/preview` | TIFF ön ayarı PDF sayfa önizlemesi oluştur |
| `POST` | `/api/v1/tools/image/svg-to-raster/batch` | Birden çok SVG'yi toplu olarak rastere dönüştür |
| `POST` | `/api/v1/tools/image/image-enhancement/analyze` | Görüntü kalitesini analiz et ve iyileştirme önerileri döndür |
| `POST` | `/api/v1/tools/image/optimize-for-web/preview` | Canlı parametre ayarı için hafif önizleme. Boyut başlıklarıyla iyileştirilmiş görüntü döndürür. |

## Toplu İşleme {#batch-processing}

Toplu işlem etkin genel bir aracı bir kerede birden çok dosyaya uygulayın. Bir ZIP arşivi döndürür. PDF imzalama ve PDF'den görüntüye ön ayar yolları gibi özel çok dosyalı veya çok adımlı yollar, genel `/batch` yolu yerine kendi uç nokta sözleşmelerini kullanır.

`ocr-pdf` aracı bu genel `/batch` yolunu destekler.

```bash example
curl -X POST http://localhost:1349/api/v1/tools/image/compress/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F "files=@c.jpg" \
  -F 'settings={"quality":80}'
```

Eşzamanlılık `CONCURRENT_JOBS` tarafından kontrol edilir (varsayılan: CPU çekirdeklerinden otomatik algılanır). `MAX_BATCH_SIZE`, toplu işlem başına dosya sayısını sınırlar (varsayılan: 100; sınırsız için 0 ayarlayın).

## İşlem Hatları {#pipelines}

### Bir işlem hattı çalıştır {#execute-a-pipeline}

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

Her adımın çıktısı bir sonraki adımın girdisidir. İşlem hatları varsayılan olarak 20 adıma izin verir; `MAX_PIPELINE_STEPS` ile yapılandırılabilir. Sınırı kaldırmak için `MAX_PIPELINE_STEPS=0` ayarlayın.

### İşlem hatlarını kaydet ve yönet {#save-and-manage-pipelines}

| Yöntem | Yol | Açıklama |
|--------|------|-------------|
| `POST` | `/api/v1/pipeline/save` | Adlandırılmış bir işlem hattı kaydet (`name`, `description`, `steps[]`) |
| `GET` | `/api/v1/pipeline/list` | Kayıtlı işlem hatlarını listele (yöneticiler tümünü görür; kullanıcılar kendilerininkini görür) |
| `GET` | `/api/v1/pipeline/:id` | Kaydedilmiş bir işlem hattını oku (sahibi, yönetici veya sahibi olmayan eski bir işlem hattı) |
| `PUT` | `/api/v1/pipeline/:id` | Bir işlem hattının adını, açıklamasını ve adımlarını güncelle (sahibi veya yöneticisi) |
| `DELETE` | `/api/v1/pipeline/:id` | Sil (sahibi veya yöneticisi) |
| `GET` | `/api/v1/pipeline/tools` | İşlem hattı adımları için geçerli araç kimliklerini; araçta katalog meta verisi varsa adı, modalitesi ve kabul edilen girişleriyle listele |

## İlerleme İzleme {#progress-tracking}

Uzun süre çalışan işler, kuyruğa alınan araçlar, toplu işler ve işlem hatları, Server-Sent Events aracılığıyla gerçek zamanlı ilerleme yayar. Akış, diğer tüm uç noktalar gibi kimlik doğrulama gerektirir: `Authorization` başlığında bir oturum belirteci veya API anahtarı gönderin (tarayıcı oturum çerezini kullanabilir). Akışı yalnızca işin sahibi, `files:all` iznine sahip bir kullanıcı veya bir özellik kurulum işi için `features:manage` iznine sahip bir kullanıcı okuyabilir. Diğer herkes `404` alır.

```bash
# Connect to the SSE stream (jobId is in the JSON response body from the tool endpoint)
curl -N http://localhost:1349/api/v1/jobs/<jobId>/progress \
  -H "Authorization: Bearer <token>"
```

Olay biçimi:
```
data: {"jobId":"...","type":"single","phase":"processing","stage":"Upscaling","percent":42}
data: {"jobId":"...","type":"single","phase":"complete","percent":100,"result":{"downloadUrl":"/api/v1/download/..."}}
data: {"jobId":"...","type":"batch","status":"processing","completedFiles":2,"totalFiles":5,"failedFiles":0,"errors":[]}
data: {"jobId":"...","type":"batch","status":"failed","completedFiles":0,"totalFiles":5,"failedFiles":5,"errors":[{"filename":"","error":"FFmpeg is not available: Check FFMPEG_PATH"}],"code":"ENGINE_UNAVAILABLE","details":"Check FFMPEG_PATH"}
data: {"jobId":"...","type":"batch","status":"completed","completedFiles":5,"totalFiles":5,"failedFiles":0,"errors":[],"result":{"downloadUrl":"/api/v1/download/...","fileResults":{}}}
```

Bir toplu iş, bazı dosyalar tamamlandıktan sonra iptal edilirse worker tamamlanan dosyaları paketler ve akışı, kısmi ZIP'i `result` içinde taşıyan terminal `status: "completed"` çerçevesiyle kapatır. Aynı iş, `GET /api/v1/jobs/:jobId` üzerinden `status: "canceled"` olarak okunur. Bu fark bilinçlidir: akış, terminal bir sonuç bekleyen istemcilerin üretilen dosyayı yine de indirebilmesi için completed sözlüğünü yeniden kullanır ve iptal edilen bir toplu işi tamamlanmış olandan ayırmanın tek yolu işler uç noktasıdır. `completed` çerçevesini "bitti, `result` varsa indir" olarak değerlendirin, "her dosya tamamlandı" olarak değil.

Kuyruğa alınan veya çalışan bir iş için `POST /api/v1/jobs/:jobId/cancel` ile iptal talep edebilirsiniz. Yanıt `{"canceled":true|false}` şeklindedir.

### İş durumu {#job-status}

`GET /api/v1/jobs/:jobId`, bir bağlantıyı açık tutmadan işin kayıtlı durumunu döndürür. Bir `202` yanıtından sonra sorgulayın veya akış koptuğunda buna başvurun. İlerleme akışıyla aynı erişim kurallarına tabidir.

On a restricted no-login instance, job history (`GET /api/v1/jobs`), job status, cancellation, restore, input download, and the progress stream (`GET /api/v1/jobs/:jobId/progress`) return `403` with code `JOB_CONTROL_DISABLED`. A `202` answer carries a per-job token in its `progressUrl`; following that URL keeps the visitor's own run streaming without sharing another visitor's job. The output download (`GET /api/v1/download/:jobId/:filename`) stays open by its unguessable job id.

```bash
curl http://localhost:1349/api/v1/jobs/<jobId> \
  -H "Authorization: Bearer <token>"
# Returns: {"jobId":"...","status":"completed","createdAt":"...","progress":{"percent":100},"result":{"downloadUrl":"/api/v1/download/..."},"progressUrl":"/api/v1/jobs/.../progress"}
```

`status` değeri `queued`, `processing`, `completed`, `failed` veya `canceled` olabilir. Başarısız bir iş `error.message` ve varsa `error.code` içerir. İptal edilen bir iş yine de kısmi bir `result` taşıyabilir (örneğin tamamlanan dosyaların ZIP'i), bu yüzden `result` mevcut olduğunda her zaman okuyun. İlerleme akışı aynı işi aynı `result` ile `status: "completed"` olarak bildirir (bkz. [İlerleme İzleme](#progress-tracking)); bu nedenle toplu işin iptal edilip edilmediğini bilmeniz gerektiğinde `status` değerini akıştan değil buradan okuyun.

## İmza Aktarımı {#signature-handoff}

`sign-pdf` aracı bir telefondan imza alabilir. İmzalama işi için bir geçiş oturumu oluşturun, `/sign/<token>`'yi QR kodu olarak işleyin ve telefon bir PNG yükleyene kadar yoklayın. Masaüstü rotaları oturum belirtecine ihtiyaç duyar; iki genel rota yalnızca aktarma jetonunu alır.

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `POST` | `/api/v1/tools/pdf/sign-pdf/handoff` | Kimlik doğrulamalı | `jobId`'dan bir oturum oluşturun. `201` ile oturum kimliğini, belirteci, mobil yolu ve sona erme tarihini döndürür. |
| `GET` | `/api/v1/tools/pdf/sign-pdf/handoff/:sessionId?jobId=...` | Kimlik doğrulamalı | Oturumu kontrol edin. İmzayla birlikte pending durumunu veya ready değerini döndürür. Yalnızca aynı işi kontrol eden yaratıcı bunu okuyabilir. |
| `GET` | `/api/v1/sign-pdf-handoff/:token` | Herkese açık | Telefon bağlantıyı kontrol eder. pending veya used durumunu ve sona erme tarihini döndürür. |
| `POST` | `/api/v1/sign-pdf-handoff/:token/signature` | Herkese açık | 1 MB'a kadar bir PNG imzası yükleyin. `{"ok":true}` değerini döndürür. |

Belirteç, telefonun sahip olduğu tüm yetenektir. Bir kez geçerlidir, beş dakika sonra sona erer ve hiçbir belgeye, iş satırına veya kullanıcı verisine ulaşmaz. Bir bağlantı bir yüklemeyi kabul eder; imzayı bulan ilk anket onu tüketir. `404` bağlantının hiç var olmadığı, `409` zaten kullanıldığı ve `410` süresinin dolduğu anlamına gelir. PNG olmayan bir yükleme `415`, eksik veya geçersiz bir resim `400` ve 1 MB'ın üzerindeki yükleme `413` alır. Bu rotalar, rota başına hız sınırı belirlemez; küresel sınırlayıcı hala geçerlidir.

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

[PDF Editor](/tr/guide/pdf-editor), sayfa sırasını ve her değişikliği listeleyen tek bir JSON nesnesi olan bir düzenleme belgesiyle çalışır. Sunucu bunu PDF'ye uygular ve sonucu döndürür. Web düzenleyicinin kullandığı rotaların aynısını kullanabilirsiniz. Her rota diğer araçlarla aynı kimlik doğrulamayı ister ve `/api/v1/tools/pdf/edit-pdf` altında yer alır.

Görüntü, eklenecek PDF veya sertifika içermeyen tek seferlik bir düzenleme için oturumu atlayın ve `file` ile `ops` değerlerini tek istekte `POST /api/v1/tools/pdf/edit-pdf` adresine gönderin.

### Oturum akışı {#pdf-editor-session-flow}

Aşağıdaki yollar `/api/v1/tools/pdf/edit-pdf` yoluna görelidir.

| Yöntem | Yol | Açıklama |
|--------|-----|----------|
| `POST` | `/session` | Multipart `file`, isteğe bağlı `password` ve `fileId` (bir kitaplık dosyası). Belgenin ilk sayfalarına ait sayfaları, metin aralıklarını, ek açıklamaları, form alanlarını ve ana hattı içeren `{"sessionId", "inspect"}` döndürür. Büyük bir dosya `jobId` ile `202` döndürür; iş bittiğinde aynı gövdeyi `/session/:id/inspect-result/:jobId` adresinden okuyun. |
| `GET` | `/session/:id/inspect?from=0&to=19` | Sıfır tabanlı bir aralık için sayfa ayrıntıları, çağrı başına en fazla 20 sayfa. |
| `POST` | `/session/:id/assets` | Önce `kind`, sonra `file` içeren multipart. `kind` şunlardan biridir: `image`, `pdf` (eklenecek sayfalar), `cert` (bir `.p12` veya `.pfx`, en fazla 100 KB) ya da `attachment`. `{"assetId"}` döndürür; bir `pdf` ayrıca kendi `inspect` verisini döndürür. Kimliğe düzenleme belgesinden başvurun. |
| `GET` | `/session/:id/signatures` | Dosyada zaten bulunan dijital imzalar: imzalayan, zaman, `intact`, `modifiedAfter`, `coversWholeDocument`. `trusted` her zaman `false` olur; çevrimiçi hiçbir şey denetlenmez. |
| `POST` | `/session/:id/ocr` | JSON `{"language":"eng"}`. OCR çalıştırır, oturumun PDF'sini aranabilir sonuçla değiştirir ve `{"ocr", "inspect"}` döndürür. |
| `GET` | `/session/:id/source` | Oturumun geçerli PDF'si (parolayı verdiyseniz şifresi çözülmüş). |
| `GET` | `/fonts/:fontId/:style` | Pakete dahil bir düzenleyici yazı tipi dosyası. |
| `POST` | `/` | Kaydet: `sessionId` (veya `file` ve `password`), `ops` ve isteğe bağlı olarak `clientJobId`, `fileId` ve `saveMode`. Olağan araç yanıtını, ayrıca `warnings`, `replaceSkipped` ve `readOnlyFilled` alanlarını döndürür; daha uzun bir kayıt `202` döndürür ve aynı alanlar işin tamamlanma `result` değerinde gelir. |
| `DELETE` | `/session/:id` | Oturumu sonlandırır ve dosyalarını kaldırır. |

Oturumlar onları oluşturan kullanıcıya aittir ve `PDF_EDITOR_SESSION_TTL_HOURS` süresince işlem yapılmazsa sona erer. Oturum, inceleme, OCR ve imza çağrıları `MAX_AI_JOBS_PER_USER` sınırına sayılır, bu yüzden bunları tek tek çalıştırın. Bir şeyler ters gittiğinde rotaların ne döndürdüğü için [PDF Editor hata kodları](/tr/api/errors#pdf-editor-codes) bölümüne bakın.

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

### Düzenleme belgesi {#pdf-editor-ops}

Sunucu, `ops` değerini `packages/shared/src/pdf-editor/ops.ts` içindeki şemaya (`editDocumentSchema`) göre doğrular ve ilk sorunları adlandıran bir `details` dizesiyle birlikte `INVALID_OPS` koduyla `400` yanıtı verir. İsteğe bağlı alanlar varsayılan değerlerini alır.

| Alan | İçerik |
|------|--------|
| `version` | Her zaman `1`. |
| `pages` | Çıktı sayfa listesi, sırasıyla. Her girdinin benzersiz bir `id` değeri ve `0`, `90`, `180` ya da `270` olan bir `rotate` değeri vardır ve şunlardan biridir: `{"kind":"source","source":"base","index":N}` (oturumun PDF'sinin sıfır tabanlı N. sayfası veya `source` değeri eklenmiş bir PDF'nin varlık kimliği olarak ayarlanmış), `{"kind":"blank","width","height"}` (punto cinsinden) ya da `{"kind":"image","assetId","width","height"}`. İsteğe bağlı bir `cropBox` kırpmayı belirler. Listeden çıkarılan bir kaynak sayfa silinir. |
| `objects` | Eklenen veya değiştirilen her şey. Her birinin benzersiz bir `id` değeri, `pages` içinden bir `pageId` değeri ve bir `type` değeri vardır. |
| `document` | `formValues` (alan adına göre), `deleteFields`, `redactSearch`, `replaceAll`, `bookmarks`, `metadata`, `pageLabels`, `headerFooter`, `bates`, `watermark` ve `attachments`. |
| `export` | `flatten`, `scrubMetadata`, `linearize`, `encrypt` (parolalar ve izinler) ve `digitalSignature` (bir `cert` varlığı, parolası, bir alan ve isteğe bağlı neden, konum ve iletişim bilgisi). |

Geometri, dönmemiş sayfa uzayında PDF puntosu cinsindendir ve başlangıç noktası sol üsttür. Renkler `#rrggbb` biçimindedir. `inspect` yanıtı, üzerine inşa edeceğiniz aralıkları, kutuları ve xref değerlerini verir.

Nesne `type` değerleri:

| `type` | Amaç |
|--------|------|
| `textEdit` | Mevcut tek bir metin aralığını değiştirir: `bbox`, `origin`, `dir`, `originalText`, `text`, `font`, `originalFont`, `size`, `color`. |
| `textBox` | Yeni metin: `rect`, `text`, `font`, `size`, `color`, ayrıca hizalama, arka plan, kenarlık, döndürme ve opaklık. `mode` değeri `content` veya `annotation` olur. |
| `image` | Yerleştirilmiş bir görüntü: `rect`, `assetId`, döndürme, opaklık, kırpma. |
| `whiteout` | Dolgulu bir dikdörtgen. İçeriği kaldırmadan örter. |
| `link` | Bir `url` (`http`, `https`, `mailto`) veya bir `page` hedefi olan tıklanabilir bir `rect`. |
| `markup` | `quads` üzerinde `highlight`, `underline`, `strikeout` veya `squiggly`. |
| `note`, `ink`, `shape`, `stamp`, `measure` | Yerel ek açıklamalar: yapışkan not, serbest çizgiler, şekiller (rect, ellipse, line, arrow, polyline, polygon, cloud), damgalar ve ölçümler. Ek açıklamalar; yorum metni, yanıtlar ve inceleme durumu içeren isteğe bağlı bir `meta` alır. |
| `redaction` | `rects` altındaki içeriğin kalıcı olarak kaldırılması, `fill` ve isteğe bağlı `overlayText` ile. |
| `formField` | Yeni veya değiştirilmiş bir form alanı: metin, onay kutusu, radyo, combo, liste, imza veya düğme. |
| `annotPatch`, `annotDelete`, `widgetDelete` | Mevcut bir ek açıklamayı veya pencere öğesini `xref` ile değiştirir ya da siler. |

Yazı tipleri `family` ile seçilir: `noto-sans`, `noto-serif`, `noto-sans-mono`, `helvetica`, `times` veya `courier` gibi bir katalog kimliği, bir CJK veya yazı sistemi ailesi ya da bir aralığın gömülü yazı tipi metni kapsıyorsa onu yeniden kullanmak için `original`. Sayfalar, nesneler, düzenleme belgesi boyutu ve eklenen dosyalar için sınırlar geçerlidir; [Yapılandırma](/tr/guide/configuration#processing-limits) sayfasındaki `PDF_EDITOR_*` değişkenlerine bakın.

Bu belge, 1. sayfaya bir metin kutusu ekler, bir satırı vurgular, bir dikdörtgeni karartır ve bir form alanını doldurur:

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

Kayıt sonuçları `warnings` içerebilir: bir `code` (örneğin `FONT_FALLBACK`, `TEXT_OVERFLOW`, `SIGNATURE_INVALIDATED`, `REDACT_NO_MATCH`), ilgili `objectId` ve bir ileti içeren nesneler. Bir uyarı kaydı başarısız kılmaz. `replaceSkipped`, farklı biçimli metne denk gelen bul-ve-değiştir eşleşmelerini sayar; `readOnlyFilled` ise yine de doldurulan salt okunur alanları adlandırır.

## Dosya Kitaplığı {#file-library}

Sürüm geçmişiyle kalıcı dosya depolama.

| Yöntem | Yol | Açıklama |
|--------|------|-------------|
| `POST` | `/api/v1/upload` | Dosyaları çalışma alanına yükle (geçici işleme) |
| `POST` | `/api/v1/files/upload` | Dosyaları kalıcı dosya kitaplığına yükle |
| `POST` | `/api/v1/files/save-result` | Bir araç işleme sonucunu yeni bir dosya sürümü olarak kaydet |
| `GET` | `/api/v1/files` | Kayıtlı dosyaları listele (sayfalanmış, aramalı) |
| `GET` | `/api/v1/files/:id` | Dosya meta verilerini + sürüm zincirini al |
| `GET` | `/api/v1/files/:id/download` | Dosyayı indir |
| `GET` | `/api/v1/files/:id/thumbnail` | 300px JPEG küçük resmini al |
| `DELETE` | `/api/v1/files` | Dosyaları ve sürüm zincirlerini toplu olarak sil (gövde: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/download` | Birden çok dosyayı tek bir ZIP olarak indir (gövde: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/restore` | Silinen dosyaları ve sürüm zincirlerini silme işleminden sonraki bir saat içinde geri yükle (gövde: `{ ids: [...] }`) |
| `POST` | `/api/v1/fetch-urls` | URL tabanlı içe aktarmalar için uzak URL'leri çalışma alanına getir |
| `POST` | `/api/v1/preview` | Tarayıcı uyumlu bir WebP önizlemesi oluştur (HEIC/HEIF/RAW biçimleri için) |
| `GET` | `/api/v1/files/:id/preview` | Kayıtlı bir PDF, office belgesi, video veya ses dosyası için önbelleğe alınmış ya da oluşturulmuş tarayıcı uyumlu önizlemeyi akışa al |
| `POST` | `/api/v1/preview/generate` | Yüklenen bir medya dosyası için önce kaydetmeden isteğe bağlı bir MP4 veya MP3 önizlemesi oluştur |
| `GET` | `/api/v1/download/:jobId/:filename` | Bir çalışma alanından işlenmiş bir dosya indir |

Bir araç sonucunu kitaplığa otomatik kaydetmek için, mevcut bir kitaplık dosyasına başvuran bir multipart form alanı olarak `fileId` ekleyin. İşlenen sonuç yeni bir sürüm olarak kaydedilir.

## Sonuç Paylaşımı {#result-sharing}

Tamamlanan bir araç sonucu genel bir bağlantıyla paylaşılabilir. Bağlantı, uygulama kabuğu olmayan ve hesap gerektirmeyen `/s/<token>` sayfasını açar: URL'deki belirteç tek kimlik bilgisidir. Belirteçler, oluşturma sırasında bir kez döndürülen ve SHA-256 özetleri olarak depolanan 43 karakterlik base64url değerleridir, dolayısıyla bir veritabanı okuması bir bağlantıyı yeniden oynatamaz.

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `POST` | `/api/v1/result-shares` | Kimlik doğrulamalı | Arayanın sahip olduğu bitmiş bir çıktı için bir bağlantı oluşturun. Gövde `{jobId,filename,expiresIn,password?}`; `201`, `{id,token,path,expiresAt,passwordProtected,clamped}` değerini döndürür |
| `DELETE` | `/api/v1/result-shares/:id` | Kimlik doğrulamalı | Bir bağlantıyı iptal edin. İptal edilen bir bağlantının çözümlenmesi anında durdurulur |
| `GET` | `/api/v1/shares/:token` | Herkese açık | Bağlantının kilidi açılana kadar meta verileri çözümleyin veya `{requiresPassword,expiresAt}` |
| `POST` | `/api/v1/shares/:token/unlock` | Herkese açık | Şifreyi kontrol edin ve saatlik bir tarayıcı izni ayarlayın |
| `GET` | `/api/v1/shares/:token/content` | Herkese açık | Önizleme için akış baytları. Raster görüntüler satır içi, diğer türler bir eke zorlanır |
| `GET` | `/api/v1/shares/:token/download` | Herkese açık | Baytları ek olarak aktarın |

`expiresIn`, `1h`, `24h` veya `7d`'dir. Son kullanma tarihi hiçbir zaman sonucun saklama son tarihini aşmaz ve `clamped: true` son tarihin onu kısalttığını söylüyor. İsteğe bağlı şifre 4 ila 128 karakter arasındadır. Beş yanlış deneme, bağlantıyı on beş dakika süreyle kilitler ve `429`'ye `Retry-After` ile yanıt verir; doğru bir şifre, bağlantının geçerlilik süresinin sona ermesiyle sınırlanan saatlik bir hibe belirler.

İş, çıktı veya kalan saklama sona erdiğinde `404` ile, paylaşım devre dışı bırakıldığında ise `403` ile yanıt oluşturun. Bu, her ziyaretçisi aynı kısıtlı anonim kullanıcı (#778) olan bir örnekte ve birisi oturum açana kadar (#132) isteğe bağlı kimlik doğrulama örneklerinde gerçekleşir. Bilinmeyen, iptal edilmiş, süresi dolmuş ve süpürülmüş bağlantıların tümü `404` ile yanıt verir; hiçbir zaman bir belirtecin var olduğunu doğrulayacak farklı bir durum olmaz. Parola korumalı bir bağlantı, `unlock` başarılı olana kadar içerikten ve indirme yollarından `401` ile yanıt verir. `unlock` yanlış şifre için `401`, hatalı biçimlendirilmiş gövde için `400` ve ölü bağlantı için `404` ile yanıt verir. İptal, eksik veya yabancı bir bağlantı için `404` ile yanıt verir.

Meta veriler, içerik ve indirme yolları `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` ve `X-Robots-Tag: noindex, nofollow` gönderir. `/s/<token>` sayfası aynı zamanda `robots` ve `referrer` meta etiketlerini de ayarlar. Rota başına hız sınırı ayarlanmadığından genel sınırlayıcı uygulanır.


## API Anahtarı Yönetimi {#api-key-management}

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `POST` | `/api/v1/api-keys` | Kimlik doğrulamalı | Yeni anahtar oluştur - bir kez gösterilir |
| `GET` | `/api/v1/api-keys` | Kimlik doğrulamalı | Anahtarları listele (ad, kimlik, lastUsedAt - ham anahtar değil) |
| `DELETE` | `/api/v1/api-keys/:id` | Kimlik doğrulamalı | Anahtarı sil |

## Ekipler {#teams}

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `GET` | `/api/v1/teams` | Yönetici (`teams:manage`) | Ekipleri listele |
| `POST` | `/api/v1/teams` | Yönetici (`teams:manage`) | Ekip oluştur |
| `PUT` | `/api/v1/teams/:id` | Yönetici (`teams:manage`) | Ekibi güncelle (en az bir alan zorunlu) |
| `DELETE` | `/api/v1/teams/:id` | Yönetici (`teams:manage`) | Ekibi sil (varsayılan ekip veya üyeleri olan ekipler silinemez) |

## Ayarlar {#settings}

Çalışma zamanı yapılandırması, tanınan anahtarlardan oluşan kapalı bir küme kullanır. Okuma `settings:read`, yazma ise `settings:write` gerektirir; güvenlik ve uyumluluk anahtarları ayrıca `security:manage` veya `compliance:manage` gerektirir. Gizli ayarlar tam yönetici yetkisi gerektirirken özel uç noktaların yönettiği kimlik bilgileri ve durum burada salt okunurdur. Toplu güncellemeler herhangi bir değer yazılmadan önce doğrulanır.

| Yöntem | Yol | Açıklama |
|--------|------|-------------|
| `GET` | `/api/v1/settings` | Tüm ayarları al |
| `PUT` | `/api/v1/settings` | Ayarları toplu güncelle (anahtar-değer çiftleriyle JSON gövdesi) |
| `GET` | `/api/v1/settings/:key` | Anahtara göre belirli bir ayarı al |

Temsili anahtarlar: `disabledTools` (araç kimliklerinden oluşan JSON dizisi), `enableExperimentalTools` (boole değeri), `loginAttemptLimit` (güvenlik politikası) ve `auditRetentionDays` (uyumluluk politikası). Bilinmeyen anahtarlar reddedilir.

## Tercihler {#preferences}

Kullanıcı başına tercihler, örnek ayarlarından ayrıdır. Kimliği doğrulanmış herhangi bir kullanıcı kendi tercih haritasını okuyabilir ve güncelleyebilir.

| Yöntem | Yol | Açıklama |
|--------|------|-------------|
| `GET` | `/api/v1/preferences` | Geçerli kullanıcının tercihlerini `{ "preferences": { ... } }` olarak al |
| `PUT` | `/api/v1/preferences` | Geçerli kullanıcı için bir veya daha fazla tercih anahtarını ekle/güncelle |

## Kaydedilmiş Araç Ön Ayarları {#saved-tool-presets}

Ön ayar, dosya kitaplığı gibi kapsamı olan, bir araç için adlandırılmış ayarlar nesnesidir: kullanıcılar kendi satırlarını görür ve değiştirir ve `files:all` her sahipe ulaşır. Bir araç sayfası, sahip olduğu ayarları kaydeder ve bunları aynı forma geri yükler; dolayısıyla `settings`, araç isteğinin kabul ettiği JSON nesnesinin aynısıdır. 16 KB ile sınırlıdır.

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `GET` | `/api/v1/tool-presets?toolId=<id>` | Kimlik doğrulamalı | Kullanıcının bir araç için ön ayarlarını, en yenisi önce gelecek şekilde listeleyin |
| `POST` | `/api/v1/tool-presets` | Kimlik doğrulamalı | `{toolId,name,settings}` kaydedin ve `{preset}` ile `201` değerini döndürün |
| `PATCH` | `/api/v1/tool-presets/:id` | Kimlik doğrulamalı | Ön ayarı yeniden adlandırın, ayarlarını değiştirin veya her ikisini birden yapın |
| `DELETE` | `/api/v1/tool-presets/:id` | Kimlik doğrulamalı | Bir ön ayarı silin ve `{ok:true}` değerini döndürün |

Adlar kullanıcı ve araç başına benzersizdir; bir kopya `409` ile `CONFLICT` yanıtını verir. Eksik, yabancı veya önceden silinmiş bir ön ayar `404`'yi `NOT_FOUND` ile yanıtlar, asla `403` ile yanıt vermez. Doğrulama, bilinmeyen bir araç kimliğini, boş veya 80 karakterden uzun bir adı ve `400` ve `VALIDATION_ERROR` ile nesne olmayan veya 16 KB'nin üzerinde ayar yükünü reddeder. Bu rotalar genel sınırlayıcıyı kullanır ve rota başına sınır belirlemez.


## Roller {#roles}

Ayrıntılı izinlerle özel rol yönetimi.

Rol oluşturma ve değiştirme işlemleri yetki kapsama kuralıyla sınırlandırılmıştır: önerilen veya mevcut rol, aktörden daha üst düzeyde olamaz, aktörün etkin izinlerini aşamaz veya aktörün araç kapsamını genişletemez. API anahtarı kapsamları bu denetime dahildir. Özel bir rolü silmek ayrıca üyeleri için kullanılan yerleşik `user` yedek rolünü atama yetkisi gerektirir.

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `GET` | `/api/v1/roles` | Yönetici (`audit:read`) | Kullanıcı sayılarıyla birlikte tüm rolleri listele |
| `POST` | `/api/v1/roles` | Yönetici (`security:manage`) | Özel bir rol oluştur (`name`, `description`, `permissions`) |
| `PUT` | `/api/v1/roles/:id` | Yönetici (`security:manage`) | Özel bir rolü güncelle (yerleşik roller değiştirilemez) |
| `DELETE` | `/api/v1/roles/:id` | Yönetici (`security:manage`) | Özel bir rolü sil (yerleşik roller silinemez; etkilenen kullanıcılar `user` rolüne geri döner) |

Kullanılabilir izinler (17): `tools:use`, `files:own`, `files:all`, `apikeys:own`, `apikeys:all`, `pipelines:own`, `pipelines:all`, `settings:read`, `settings:write`, `users:manage`, `teams:manage`, `features:manage`, `system:health`, `audit:read`, `compliance:manage`, `webhooks:manage`, `security:manage`.

## Denetim Günlüğü {#audit-log}

Güvenlikle ilgili eylemleri incelemek için yalnızca yöneticiye özel uç nokta.

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `GET` | `/api/v1/audit-log` | Yönetici (`audit:read`) | İsteğe bağlı filtrelerle sayfalanmış denetim günlüğü |

Sorgu parametreleri:

| Parametre | Açıklama |
|-----------|-------------|
| `page` | Sayfa numarası (varsayılan: 1) |
| `limit` | Sayfa başına girdi (varsayılan: 50, maks.: 100) |
| `action` | Eylem türüne göre filtrele (örn. `ROLE_CREATED`, `ROLE_DELETED`) |
| `ip` | Kaynak IP adresine göre filtrele |
| `from` | Bu ISO 8601 tarihinden sonraki girdileri filtrele |
| `to` | Bu ISO 8601 tarihinden önceki girdileri filtrele |

## Analitik {#analytics}

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `GET` | `/api/v1/config/analytics` | Herkese açık | Etkin analitik yapılandırmasını al (PostHog anahtarı, Sentry DSN, örnekleme oranı). Analitik kapalı olduğunda, ister derleme zamanı bakisinden ister örnek `analyticsEnabled` ayarından, anahtarlar, DSN ve örnek kimliği boş olur. |
| `POST` | `/api/v1/feedback` | Kimlik doğrulamalı | Yapılandırılmış PostHog projesine `feedback_submitted` olarak açık kullanıcı geri bildirimi gönder. Yol, analitik kapısına uyar, gönderimleri hız sınırlar, `contactOk` doğru olmadıkça iletişim alanlarını çıkarır ve dosya içeriklerini, dosya adlarını, yükleme yollarını veya ham özel hata metnini asla kabul etmez. Analitik devre dışıyken `{ "ok": true, "accepted": false }` döndürür. |
| `PUT` | `/api/v1/settings` | Yönetici (`settings:write`) | Örnek genelinde devre dışı bırakmayı ayarla. Analitiği herkes için kapatmak üzere `{ "analyticsEnabled": "false" }`, tekrar açmak üzere `"true"` JSON gövdesi gönderin. |

## Özellikler / Yapay Zeka Paketleri {#features-ai-bundles}

Yapay zeka özellik paketlerini yönetin (Docker ortamında yapay zeka modeli paketlerini kurun/kaldırın). Özel otomasyondan bir aracı etkinleştirirken araç düzeyindeki kurulum uç noktasını tercih edin: bazı yapay zeka araçları birden fazla paylaşılan pakete ihtiyaç duyar ve bu uç nokta zaten kurulu paketleri atlarken yalnızca eksik olanları kuyruğa alır.

OCR, katı bir bağımlılık yerine isteğe bağlı bir geliştirmedir. `fast` Tesseract katmanı paket olmadan çalışır; `POST /api/v1/admin/features/ocr/install`, `balanced` ve `best` için imzalı RapidOCR paketini Linux amd64 veya arm64 üzerine yükler. Doğru OCR çalışma zamanı, yalnızca CPU ve NVIDIA ana bilgisayarlarında CPU kullanır ve en az 4 GiB etkin bellek gerektirir (yapılandırılmış kapsayıcı cgroup sınırı, aksi takdirde ana bilgisayar belleği). SnapOtter, `requiredMemoryBytes`, `effectiveMemoryBytes` ve `insufficient-memory` uyumluluk nedenini bildirir ve indirmeden önce uyumsuz bir yüklemeyi reddeder. Bu bellek gereksinimi `fast` için geçerli değildir. Paket, hedefe bağlı olarak yaklaşık 208-234 MiB indirilebilir ve 409-488 MiB kuruludur; imzalı dizin, yükleme sırasında uygulanan tam boyutları bağlar.

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `GET` | `/api/v1/features` | Kimlik doğrulamalı | Tüm özellik paketlerini ve kurulum durumlarını listele |
| `POST` | `/api/v1/admin/features/:bundleId/install` | Yönetici (`features:manage`) | Bir özellik paketi kur (eşzamansız, ilerleme izleme için `jobId` döndürür) |
| `POST` | `/api/v1/admin/tools/:toolId/features/install` | Yönetici (`features:manage`) | Bir aracın gerektirdiği her paketi kur; paket başına kuyruğa alınan/atlanan durumu döndürür |
| `POST` | `/api/v1/admin/features/:bundleId/uninstall` | Yönetici (`features:manage`) | Bir özellik paketini kaldır ve model dosyalarını temizle |
| `GET` | `/api/v1/admin/features/disk-usage` | Yönetici (`features:manage`) | Yapay zeka modellerinin toplam disk kullanımını al |
| `POST` | `/api/v1/admin/features/import` | Yönetici (`features:manage`) | Eski bir AI paketini (`file`) veya imzalı bir çevrimdışı OCR sürümünü (`index` artı `archive`) içe aktarın |

Hava boşluklu bir OCR içe aktarımı, sürümün imzalı `ocr-runtime-index.json`'sini ve eşleşen platform arşivini içermelidir. SnapOtter, çevrimiçi kurulumda kullanılan aynı Ed25519 imzasını, yapay karma değerini, uyumluluğu, çıkarma ve duman testi kontrollerini uygular:

```bash
curl -X POST http://localhost:1349/api/v1/admin/features/import \
  -H "Authorization: Bearer <admin-token>" \
  -F "index=@ocr-runtime-index.json" \
  -F "archive=@ocr-linux-amd64-cpu-py312.tar.gz"
```

arm64'de `linux-arm64-cpu-py312` arşivini kullanın. Başka bir hedef için imzalanmış bir yapıt yüklenmek yerine reddedilir.

## Yönetici İşlemleri {#admin-operations}

Gözlemlenebilirlik, destek, kullanım raporlama ve yedekleme durumu için operasyonel uç noktalar.

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `GET` | `/api/v1/admin/log-level` | Yönetici (`settings:write`) | Geçerli çalışma zamanı günlük düzeyini oku |
| `POST` | `/api/v1/admin/log-level` | Yönetici (`settings:write`) | Çalışma zamanı günlük düzeyini değiştir (`fatal`, `error`, `warn`, `info`, `debug`, `trace` veya `silent`) |
| `GET` | `/api/v1/metrics` | Yönetici (`system:health`) | Metin biçiminde Prometheus metrikleri |
| `GET` | `/api/v1/admin/support-bundle` | Yönetici (`system:health`) | Redakte edilmiş bir tanılama destek paketi ZIP'i indir |
| `GET` | `/api/v1/admin/usage` | Yönetici (`audit:read`) | İsteğe bağlı `days` sorgu parametresiyle kullanım panosu verisi |
| `GET` | `/api/v1/admin/backup-status` | Yönetici (`system:health`) | Son yedekleme meta verilerini ve tazelik durumunu oku |
| `POST` | `/api/v1/admin/backup-status` | Yönetici (`system:health`) | Tamamlanmış bir yedeklemeyi kaydet (`type`, isteğe bağlı `sizeBytes`, isteğe bağlı `notes`) |

## Kurumsal API'ler {#enterprise-apis}

Bu yollar, ilgili kurumsal özellikleri tarafından lisans kapılıdır. Yine de listelenen SnapOtter iznini gerektirirler.

**Tam yetkili yerleşik yönetici**, kimliği doğrulanmış aktörün `admin` rolüne ve etkin yönetici izinlerinin tamamına sahip olduğu anlamına gelir. Herhangi bir yönetici iznini içermeyen API anahtarı kapsamı bu koşulu sağlamaz.

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `GET` | `/api/v1/enterprise/audit/export` | Yönetici (`audit:read`) | Denetim girdilerini filtrelerle JSON veya CSV olarak dışa aktar |
| `GET` | `/api/v1/enterprise/config/export` | Tam yetkili yerleşik yönetici | Redakte edilmiş örnek yapılandırmasını, özel rolleri ve ekipleri dışa aktar |
| `POST` | `/api/v1/enterprise/config/import` | Tam yetkili yerleşik yönetici | Yapılandırmayı içe aktar, isteğe bağlı deneme çalışmasıyla |
| `GET` | `/api/v1/enterprise/ip-allowlist` | Yönetici (`security:manage`) | Yapılandırılmış CIDR izin listesini oku |
| `PUT` | `/api/v1/enterprise/ip-allowlist` | Yönetici (`security:manage`) | CIDR izin listesini kendini kilitleme önlemesiyle güncelle |
| `GET` | `/api/v1/enterprise/legal-hold` | Yönetici (`compliance:manage`) | Kullanıcı ve ekip yasal saklamalarını listele |
| `PUT` | `/api/v1/enterprise/legal-hold` | Yönetici (`compliance:manage`) | Bir kullanıcıya veya ekibe yasal saklama uygula veya kaldır |
| `POST` | `/api/v1/enterprise/scim/token` | Tam yetkili yerleşik yönetici | Bir SCIM taşıyıcı belirteci oluştur, bir kez döndürülür |
| `DELETE` | `/api/v1/enterprise/scim/token` | Tam yetkili yerleşik yönetici | Geçerli SCIM taşıyıcı belirtecini iptal et |
| `GET` | `/api/v1/enterprise/siem/config` | Yönetici (`webhooks:manage`) | SIEM iletme yapılandırmasını oku |
| `PUT` | `/api/v1/enterprise/siem/config` | Yönetici (`webhooks:manage`) | SIEM iletme yapılandırmasını güncelle |
| `GET` | `/api/v1/enterprise/webhooks` | Yönetici (`webhooks:manage`) | Webhook hedeflerini listele |
| `POST` | `/api/v1/enterprise/webhooks` | Yönetici (`webhooks:manage`) | Bir webhook hedefi oluştur |
| `PUT` | `/api/v1/enterprise/webhooks/:index` | Yönetici (`webhooks:manage`) | Bir webhook hedefini güncelle |
| `DELETE` | `/api/v1/enterprise/webhooks/:index` | Yönetici (`webhooks:manage`) | Bir webhook hedefini sil |
| `POST` | `/api/v1/enterprise/webhooks/:index/test` | Yönetici (`webhooks:manage`) | Bir test webhook yükü gönder |
| `POST` | `/api/v1/enterprise/users/:id/export` | Yönetici (`compliance:manage`) | Bir GDPR kullanıcı dışa aktarma işi başlat |
| `GET` | `/api/v1/enterprise/users/:id/export/:jobId` | Yönetici (`compliance:manage`) | GDPR dışa aktarma durumunu ve indirme URL'sini oku |
| `DELETE` | `/api/v1/enterprise/users/:id/purge` | Yönetici (`compliance:manage`; hedef yetkisi) | Onaydan sonra bir kullanıcının verisini kalıcı olarak temizle |
| `DELETE` | `/api/v1/enterprise/teams/:id/purge` | Yönetici (`compliance:manage`; tüm üyeler için yetki) | Onaydan sonra bir ekibin verisini kalıcı olarak temizle |
| `GET` | `/api/v1/admin/version` | Yönetici (`system:health`) | Uygulama, derleme, Node ve şema sürüm meta verilerini oku |
| `GET` | `/api/v1/admin/migrations/pending` | Yönetici (`system:health`) | Paketlenmiş geçişleri uygulanan geçişlerle karşılaştır |
| `GET` | `/api/v1/admin/upgrade-check` | Yönetici (`system:health`) | Yükseltme hazırlık kontrollerini çalıştır |

### SCIM 2.0 {#scim-2-0}

SCIM keşif uç noktaları herkese açıktır. Kullanıcı ve grup uç noktaları, yukarıda oluşturulan SCIM taşıyıcı belirtecini gerektirir. Sürümsüz eski belirteçler geçersizdir ve tam yetkili yerleşik bir yönetici tarafından `so_scim_v2_...` belirteci olarak yeniden oluşturulmalıdır.

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `GET` | `/api/v1/scim/v2/ServiceProviderConfig` | Herkese açık | SCIM sunucu yetenekleri |
| `GET` | `/api/v1/scim/v2/Schemas` | Herkese açık | SCIM şema keşfi |
| `GET` | `/api/v1/scim/v2/ResourceTypes` | Herkese açık | SCIM kaynak türü keşfi |
| `GET` | `/api/v1/scim/v2/Users` | SCIM belirteci | Kullanıcıları listele, isteğe bağlı SCIM filtresiyle |
| `POST` | `/api/v1/scim/v2/Users` | SCIM belirteci | Bir kullanıcı oluştur |
| `GET` | `/api/v1/scim/v2/Users/:id` | SCIM belirteci | Bir kullanıcı al |
| `PUT` | `/api/v1/scim/v2/Users/:id` | SCIM belirteci | Bir kullanıcıyı değiştir |
| `DELETE` | `/api/v1/scim/v2/Users/:id` | SCIM belirteci | Bir kullanıcıyı geçici olarak devre dışı bırak |
| `GET` | `/api/v1/scim/v2/Groups` | SCIM belirteci | Ekipleri SCIM grupları olarak listele |
| `POST` | `/api/v1/scim/v2/Groups` | SCIM belirteci | Bir ekip oluştur |
| `GET` | `/api/v1/scim/v2/Groups/:id` | SCIM belirteci | Bir ekip al |
| `PUT` | `/api/v1/scim/v2/Groups/:id` | SCIM belirteci | Bir ekibi ve grup üyeliğini değiştir |
| `DELETE` | `/api/v1/scim/v2/Groups/:id` | SCIM belirteci | Bir ekibi sil |

## Meme Şablonları {#meme-templates}

Meme oluşturucu aracı için destekleyici API.

| Yöntem | Yol | Erişim | Açıklama |
|--------|------|--------|-------------|
| `GET` | `/api/v1/meme-templates` | Kimlik doğrulamalı | Metin kutusu konumlarıyla birlikte tüm kullanılabilir meme şablonlarını listele |
| `GET` | `/api/v1/meme-templates/full/:filename` | Kimlik doğrulamalı | Tam boyutlu şablon görüntüsünü sun |
| `GET` | `/api/v1/meme-templates/thumbs/:filename` | Kimlik doğrulamalı | Şablon küçük resmini sun |
| `GET` | `/api/v1/meme-templates/fonts/:filename` | Kimlik doğrulamalı | Meme metni oluşturmak için kullanılan yazı tipi dosyasını sun |

## Hata Yanıtları {#error-responses}

Tüm hatalar JSON döndürür:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

| Durum | Anlamı |
|--------|---------|
| 400 | Geçersiz istek / doğrulama başarısız |
| 401 | Kimlik doğrulaması yapılmadı |
| 403 | Yetersiz izinler |
| 404 | Kaynak bulunamadı |
| 413 | Dosya çok büyük (`MAX_UPLOAD_SIZE_MB` bölümüne bakın) |
| 422 | Doğrulamadan sonra işleme başarısız oldu |
| 429 | Hız sınırlaması (`RATE_LIMIT_PER_MIN` bölümüne bakın) |
| 409 | Gerekli yapay zeka özellik paketi kurulu değil (`FEATURE_NOT_INSTALLED`) |
| 500 | Dahili sunucu hatası |
| 503 | Sunucu yüklemeyi veya sonucu saklayamıyor ya da ihtiyaç duyduğu motoru çalıştıramıyor. `code` hangisi olduğunu söyler. Bir depolama hatası şunlardan biridir: `workspace-cap` (yükleme kalan çalışma alanı depolamasına sığmıyor), `disk-free-floor` (disk boş alan eşiğinin altında), `storage-full`, `storage-not-writable`, `storage-write-failed` veya `storage-unavailable` (yerel dosya sistemi veya S3 hizmetine ulaşılamıyor). `ENGINE_UNAVAILABLE` bir kod çözücünün, ffprobe'un veya qpdf'in çalışamadığı anlamına gelir. Kısa bir süre sonra yeniden deneyin. Depolama hatası alan açıldığında veya depolama hizmeti düzeldiğinde ortadan kalkar; `ENGINE_UNAVAILABLE` yönetici motoru onardığında veya yeniden kurduğunda ortadan kalkar. |
