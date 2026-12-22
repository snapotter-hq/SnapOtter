---
description: "完整的 REST API 參考。工具端點、批次處理、管線、檔案庫、驗證、團隊與管理操作。"
i18n_source_hash: 2be5240e2303
i18n_provenance: human
i18n_output_hash: eb547f4a140e
i18n_hash_version: 2
---

# REST API 參考 {#rest-api-reference}

可在 [http://localhost:1349/api/docs](http://localhost:1349/api/docs) 取得含請求／回應範例的互動式 API 文件。

機器可讀規格：
- `/api/v1/openapi.yaml` - OpenAPI 3.1 規格
- `/llms.txt` - 便於 LLM 使用的摘要
- `/llms-full.txt` - 完整的 LLM 友善文件

## 速率限制 {#rate-limits}

所有操作都會經過全域限流器，因此只要用戶端超出其時間視窗，任何端點都可能傳回 `429`，即使該操作沒有設定自己的限制。自帶限制的操作也會在回應中列出 `429`。`Retry-After` 標頭說明何時重試。

## 驗證 {#authentication}

除非 `AUTH_ENABLED=false`，所有端點都需要驗證。

### Session Token {#session-token}

全新安裝後，必須先變更預設 `admin` 帳戶的密碼，下方的工具呼叫才能正常運作。請參閱[首次登入](#first-login)。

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

Session 會在 7 天後過期（可透過 `SESSION_DURATION_HOURS` 設定）。

### 首次登入 {#first-login}

在預設 `admin` 帳戶變更密碼之前，其工作階段權杖存取大多數端點（包括工具呼叫與建立 API 金鑰）都會收到 `403`，錯誤代碼為 `MUST_CHANGE_PASSWORD`。管理員重設過密碼的帳戶也是如此。登入回應會以 `user.mustChangePassword: true` 標示這一點。請使用登入取得的工作階段權杖變更密碼：

```bash
curl -X POST http://localhost:1349/api/auth/change-password \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"admin","newPassword":"<new-password>"}'
```

送出該請求的工作階段仍然有效。該帳戶的其他所有工作階段都會被登出，其所有 API 金鑰都會被撤銷。設定 `SKIP_MUST_CHANGE_PASSWORD=true` 可關閉這項要求，它用於 CI 與開發環境。

### API Keys {#api-keys}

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

Key 以 `si_` 為前綴並以 scrypt 雜湊儲存，原始 key 只會顯示一次，之後無法再取回。

### 驗證端點 {#auth-endpoints}

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `POST` | `/api/auth/login` | Public | 登入，取得 session token |
| `POST` | `/api/auth/logout` | Auth | 銷毀目前的 session |
| `GET` | `/api/auth/session` | Auth | 驗證目前的 session |
| `POST` | `/api/auth/change-password` | Auth | 變更自己的密碼（會使所有其他 session 與 API key 失效） |
| `GET` | `/api/auth/users` | Admin | 列出所有使用者 |
| `POST` | `/api/auth/register` | Admin（`users:manage`；所提議角色權限） | 建立新使用者 |
| `PUT` | `/api/auth/users/:id` | Admin（`users:manage`；目標權限） | 更新使用者角色或團隊 |
| `POST` | `/api/auth/users/:id/reset-password` | Admin（`users:manage`；目標權限） | 重設使用者密碼 |
| `DELETE` | `/api/auth/users/:id` | Admin（`users:manage`；目標權限） | 刪除使用者 |
| `GET` | `/api/v1/config/auth` | Public | 檢查是否已啟用驗證以及提供哪些 SSO 方式 |
| `POST` | `/api/auth/mfa/enroll` | Auth | 啟動 TOTP MFA 註冊。需要企業版 `mfa` 功能 |
| `POST` | `/api/auth/mfa/verify` | Auth | 以 TOTP 代碼確認 MFA 註冊 |
| `POST` | `/api/auth/mfa/complete` | Public | 完成待處理的 MFA 登入挑戰 |
| `POST` | `/api/auth/mfa/disable` | Auth | 為目前使用者停用 MFA |
| `POST` | `/api/auth/users/:id/mfa/reset` | Admin（`users:manage`；目標權限） | 重設某使用者的 MFA |
| `GET` | `/api/auth/oidc/login` | Public | 啟用 OIDC 時啟動 OIDC 登入 |
| `GET` | `/api/auth/oidc/callback` | Public | OIDC 授權回呼 |
| `GET` | `/api/auth/saml/metadata` | Public | 啟用 SAML 時的 SAML SP metadata XML |
| `GET` | `/api/auth/saml/login` | Public | 啟動 SAML 登入 |
| `POST` | `/api/auth/saml/callback` | Public | SAML assertion consumer service |

當使用者啟用 MFA 時，`POST /api/auth/login` 會回傳 `{"requiresMfa":true,"mfaToken":"..."}` 而非 session token。將該 `mfaToken` 加上 TOTP 或復原代碼送至 `/api/auth/mfa/complete`。

`GET /api/v1/config/auth` returns `authEnabled`, `authMode`, `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled`, `toolPresetsEnabled` and `ssoEnforced` on every instance. `authMode` is `required`, `optional`, `disabled` or `sso`, and `breakGlassActive` reports whether an SSO-only instance has its time-limited local recovery window open. `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled` and `toolPresetsEnabled` are false on a no-login instance whose restricted anonymous role withholds the shared file library, saved pipelines, API keys, job history and cancellation, or tool presets. `authOptional` is true when the app stays open without a login and still shows a sign-in entry. OIDC adds `oidcEnabled`, `oidcProviderName` (null when unset) and `oidcLoginUrl` only when OIDC is enabled. SAML adds `samlEnabled`, `samlProviderName` and `samlLoginUrl` only when SAML is enabled and licensed. `defaultCredentialsActive` is present only when authentication is enabled. When authentication is disabled, or when it is optional and nobody has signed in, `anonymousRole` and `anonymousPermissions` describe the synthetic user. `ssoEnforced` stays false unless the instance is licensed for SSO enforcement.

### 權限 {#permissions}

| 權限 | Admin | User |
|-----------|:-----:|:----:|
| 使用工具 | ✓ | ✓ |
| 擁有檔案／管線／API key | ✓ | ✓ |
| 查看所有使用者的檔案／管線／key | ✓ | - |
| 寫入設定 | ✓ | - |
| 管理使用者與團隊 | ✓ | - |
| 管理品牌 | ✓ | - |

## 健康檢查 {#health-check}

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/health` | Public | 基本健康檢查。健康時回傳 `{"status":"healthy","version":"..."}` 與 200；若資料庫無法連線則回傳 `{"status":"unhealthy"}` 與 503。 |
| `GET` | `/api/v1/readyz` | Public | 就緒探測。檢查 PostgreSQL、Redis、磁碟空間，以及設定後的 S3。當該執行個體不應接收流量時回傳 503。 |
| `GET` | `/api/v1/admin/health` | Admin（`system:health`） | 詳細診斷資訊，包含執行時間、儲存模式、資料庫狀態、佇列狀態與 GPU 可用性。 |

## 使用工具 {#using-tools}

每個工具都遵循相同模式：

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

`<section>` 是 `image`、`video`、`audio`、`pdf` 或 `files` 其中之一。

- 上傳為 `multipart/form-data`。
- `settings` 是含工具專屬選項的 JSON 字串。
- `clientJobId` 是選用的表單欄位，用於呼叫端提供的進度關聯。
- `fileId` 是選用的表單欄位，參照現有的檔案庫項目。存在時，處理後的輸出會另存為新版本，且回應會包含 `savedFileId`。
- **快速工具**通常回傳 200 JSON：`{"jobId":"...","downloadUrl":"/api/v1/download/<jobId>/<filename>","originalSize":1234,"processedSize":567}`。從 `downloadUrl` 取回處理後的檔案。
- **任何排入佇列的工具**若為長時間執行或超過同步等待視窗，可能回傳 202 JSON：`{"jobId":"...","async":true,"statusUrl":"/api/v1/jobs/<jobId>","progressUrl":"/api/v1/jobs/<jobId>/progress"}`。`Location` 標頭帶有相同的 `statusUrl`。連線至 SSE 取得進度，或輪詢[工作狀態](#job-status)，完成後再下載（請見 [進度追蹤](#progress-tracking)）。
- **批次**路由會直接串流回傳 ZIP 封存（帶有 `X-Job-Id` 標頭），適用於註冊在通用批次登錄表中的工具。

## 工具參考 {#tools-reference}

### 轉換預設 {#conversion-presets}

共用目錄包含 121 個專屬的轉換預設端點，例如 `jpg-to-png`、`mov-to-mp4`、`m4a-to-mp3`、`pdf-to-jpg` 與 `excel-to-csv`。預設是第一級工具路由：

`POST /api/v1/tools/<section>/<presetId>`

每個預設都會鎖定輸出格式，並委派給某個基底工具，例如 `convert`、`convert-video`、`extract-audio`、`convert-audio`、`image-to-pdf`、`pdf-to-image`、`svg-to-raster` 或 `convert-spreadsheet`。完整的路由表與選用設定請見 [轉換預設](/zh-TW/tools/conversion-presets)。

壓縮預設的運作方式相同。`compress-image-to-20kb`、`compress-image-to-50kb`、`compress-image-to-100kb`、`compress-image-to-200kb` 與 `compress-image-to-500kb` 執行 `compress`；`compress-pdf-to-100kb`、`compress-pdf-to-200kb`、`compress-pdf-to-500kb`、`compress-pdf-to-1mb` 與 `compress-pdf-to-2mb` 執行 `compress-pdf`。每個預設都會將 `mode` 鎖定為 `targetSize`，並將 `targetSizeKb` 鎖定為名稱中的大小。 五個 `compress-image-to-*kb` 路徑已棄用，但仍可使用。請改為呼叫 `compress`，並傳入 `{"mode":"targetSize","targetSizeKb":N}`。

### 基本功能 {#essentials}

| Tool ID | 名稱 | 主要設定 |
|---------|------|-------------|
| `resize` | 調整大小 | `width`、`height`（像素，或當 `unit` 為 `cm`/`mm`/`in` 時的實體尺寸）、`unit`（`px`/`cm`/`mm`/`in`）、`dpi`（1-2400，預設 300）、`fit`（cover/contain/fill/inside/outside）、`percentage`、`withoutEnlargement`、`preset`（23 個社群媒體畫布 ID）、`background`（contain 用的十六進位填充顏色） |
| `crop` | 裁切 | `left`、`top`、`width`、`height`、`unit`（px/percent） |
| `document-scanner` | 掃描文件 | `corners` (percent), `mode` (color/grayscale/black-white), `maxDimension` |
| `rotate` | 旋轉與翻轉 | `angle`、`horizontal`（bool）、`vertical`（bool）、`transparent`（bool；僅 PNG/WebP/AVIF/TIFF/JXL，JPEG/GIF 保持黑色） |
| `convert` | 轉換 | `format`（jpg/png/webp/avif/tiff/gif/heic/heif）、`quality` |
| `compress` | 壓縮 | `mode`（quality/targetSize）、`quality`（1–100）、`targetSizeKb` |
| `signature-for-forms` | 表單簽名 | `width`, `height`, `background` (white/transparent), `format` (png/jpeg), `maxSizeKb`, `threshold` (1-254) |

### 最佳化 {#optimization}

| Tool ID | 名稱 | 主要設定 |
|---------|------|-------------|
| `optimize-for-web` | Web 最佳化 | `format`（webp/jpeg/avif/png）、`quality`、`maxWidth`、`maxHeight`、`progressive`、`stripMetadata` |
| `optimize-svg` | SVG 最佳化 | `precision`（0-8）、`multipass`（bool）、`removeMetadata`（bool）、`pretty`（bool） |
| `strip-metadata` | 移除中繼資料 | - |
| `edit-metadata` | 編輯中繼資料 | `title`、`description`、`author`、`copyright`、`keywords`、`gps`（lat/lon）、`dateTime` |
| `image-dpi` | 設定圖片 DPI | `dpi`（1-2400，預設 72/96/150/300/600）、`mode`（metadataOnly/resample） |
| `bulk-rename` | 批次重新命名 | `pattern`（支援 `{n}`、`{date}`、`{original}`）、`startIndex`、`padding` |
| `image-to-pdf` | 圖片轉 PDF | `pageSize`（A4/Letter/...）、`orientation`、`margin`、`targetSize`（{value, unit}） |
| `favicon` | Favicon 產生器 | `padding`、`backgroundColor`、`borderRadius` - 產生所有標準尺寸 |

### 調整 {#adjustments}

| Tool ID | 名稱 | 主要設定 |
|---------|------|-------------|
| `adjust-colors` | 調整色彩 | `brightness`、`contrast`、`exposure`、`saturation`、`temperature`、`tint`、`hue`、`sharpness`、`red`、`green`、`blue`、`effect`（none/grayscale/sepia/invert） |
| `sharpening` | 銳化 | `method`（adaptive/unsharp-mask/high-pass）、`sigma`、`m1`、`m2`、`x1`、`y2`、`y3`、`amount`、`radius`、`threshold`、`strength`、`kernelSize`（3/5）、`denoise`（off/light/medium/strong） |
| `replace-color` | 取代色彩 | `sourceColor`、`targetColor`（取代色）、`makeTransparent`、`tolerance` |
| `color-blindness` | 色盲模擬 | `simulationType`（protanopia/deuteranopia/tritanopia/protanomaly/deuteranomaly/tritanomaly/achromatopsia/blueConeMonochromacy，預設 "deuteranomaly"） |
| `duotone` | 雙色調 | `shadow`（hex）、`highlight`（hex）、`intensity`（0-100） |
| `pixelate` | 像素化 | `blockSize`（2-128）、`region`（{left, top, width, height}，用於部分像素化） |
| `vignette` | 暈影 | `strength`（0.1-1）、`color`（hex）、`radius`、`softness`、`roundness`、`centerX`、`centerY` |

### AI 工具 {#ai-tools}

所有 AI 工具都在你的硬體上執行：預設使用 CPU，或在有支援的 NVIDIA GPU 時使用 NVIDIA CUDA。目前不支援透過 VA-API、Quick Sync 或 OpenCL 的 Intel/AMD iGPU 加速做 AI 推論。無需連網。

| Tool ID | 名稱 | AI 模型 | 主要設定 |
|---------|------|---------|-------------|
| `remove-background` | 移除背景 | rembg（BiRefNet / U2-Net） | 階段 1：`model`、`edgeRefine`（0-3）、`decontaminate`。階段 2（`/api/v1/tools/image/remove-background/effects`）、`/batch` 與管線：`backgroundType`（transparent/color/gradient/blur，`/effects` 另支援 image）、`backgroundColor`、`gradientColor1`、`gradientColor2`、`gradientAngle`、`blurEnabled`、`blurIntensity`、`shadowEnabled`、`shadowOpacity`、`outputFormat`（png/webp/avif） |
| `remove-gif-background` | 移除 GIF 背景 | rembg，逐影格處理 | `model`、`outputFormat`（webp/gif/apng）、`backgroundType`（transparent/color/gradient/blur/image）、`backgroundColor`、`gradientColor1`、`gradientColor2`、`gradientAngle`、`blurIntensity`（0-100）、`shadowEnabled`、`shadowOpacity`（0-100）、`edgeRefine`（0-3）、`decontaminate` |
| `upscale` | 影像放大 | RealESRGAN | `scale`（2/4）、`model`、`faceEnhance`、`denoise`、`format`、`quality` |
| `erase-object` | 物件消除 | LaMa（ONNX） | 遮罩以第二個檔案部分傳送（欄位名 `mask`）、`format`、`quality` |
| `ocr` | OCR / 文字擷取 | Tesseract（快速）；RapidOCR + PP-OCR ONNX（平衡/最佳） | `quality`（快速/平衡/最佳）、`language`、`enhance` |
| `blur-faces` | 臉部／PII 模糊 | MediaPipe | `blurRadius`、`sensitivity` |
| `smart-crop` | 智慧裁切 | MediaPipe + Sharp | `mode`（subject/face/trim）、`strategy`（attention/entropy）、`width`、`height`、`padding`、`facePreset`（closeup/head-shoulders/upper-body/half-body）、`sensitivity`、`threshold`、`padToSquare`、`padColor`、`targetSize`、`quality` |
| `remove-text-watermark` | 移除文字浮水印 | LaMa (ONNX) + Tesseract / RapidOCR | `regions`, `detect`, `sensitivity`, `padding`, `detector` (fast/balanced/best), `language`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `product-photo-finish` | 商品圖精修 | rembg (BiRefNet) + Sharp | `margin`、`liftStrength`、`backdrop` （keep/color）、`backgroundColor`、`outputFormat` （png/jpeg/webp/avif）、`quality` |
| `image-enhancement` | 影像強化 | 以分析為基礎 | `mode`（auto/exposure/contrast/color/sharpness）、`strength` |
| `enhance-faces` | 臉部強化 | GFPGAN / CodeFormer | `model`（gfpgan/codeformer）、`strength`、`sensitivity`、`centerFace` |
| `colorize` | AI 上色 | DDColor | `intensity`、`model` |
| `alt-text` | AI Alt Text | Salesforce BLIP | `length` (short/medium/detailed), `style` (neutral/descriptive) |
| `noise-removal` | 雜訊移除 | 分層降噪 | `tier`（quick/balanced/quality/maximum）、`strength`、`detailPreservation`、`colorNoise`、`format`、`quality` |
| `red-eye-removal` | 移除紅眼 | 臉部特徵點 + 色彩分析 | `sensitivity`、`strength` |
| `restore-photo` | 照片修復 | 多步驟管線 | `mode`（auto/light/heavy）、`scratchRemoval`、`faceEnhancement`、`fidelity`、`denoise`、`denoiseStrength`、`colorize` |
| `passport-photo` | 證件照 | MediaPipe 特徵點 | 兩階段流程。分析使用 multipart `file`；產生使用 JSON，含 `countryCode`、`bgColor`、`printLayout`（none/4x6/a4）、特徵點、影像尺寸 |
| `content-aware-resize` | 內容感知調整大小 | Seam carving（caire） | `width`、`height`、`protectFaces`、`blurRadius`、`sobelThreshold`、`square` |
| `transparency-fixer` | PNG 透明度修正 | BiRefNet HR-matting | `defringe`（0-100）、`outputFormat`（png/webp） |
| `background-replace` | 背景取代 | rembg（BiRefNet） | `backgroundType`（color/gradient）、`color`（hex）、`gradientColor1`、`gradientColor2`、`gradientAngle`、`feather`（0-20）、`format`（png/webp） |
| `blur-background` | 模糊背景 | rembg（BiRefNet） | `intensity`（1-100）、`feather`（0-20）、`format`（png/webp） |
| `ai-canvas-expand` | AI 畫布擴展 | LaMa（outpainting） | `extendTop`、`extendRight`、`extendBottom`、`extendLeft`（px）、`tier`（fast/balanced/high）、`format`、`quality` |

### 浮水印與疊加 {#watermark-overlay}

| Tool ID | 名稱 | 主要設定 |
|---------|------|-------------|
| `watermark-text` | 文字浮水印 | `text`、`font`、`fontSize`、`color`、`opacity`、`position`、`rotation`、`tile` |
| `watermark-image` | 圖片浮水印 | `opacity`、`position`、`scale` - 第二個檔案為浮水印 |
| `text-overlay` | 文字疊加 | `text`、`font`、`fontSize`、`color`、`x`、`y`、`background`、`padding`、`borderRadius` |
| `compose` | 影像合成 | `x`、`y`、`opacity`、`blend` - 第二個檔案疊在上方 |
| `meme-generator` | 迷因產生器 | `templateId`、`textLayout`（top-bottom/top-only/bottom-only/center/side-by-side）、`textBoxes`（[{id, text}]）、`fontFamily`（anton/arial-black/comic-sans/montserrat/bebas-neue/permanent-marker/roboto）、`fontSize`、`textColor`、`strokeColor`、`textAlign`、`allCaps`。支援範本模式（帶有 `templateId` 的 JSON 主體）或自訂圖片模式（帶有檔案的 multipart）。 |
| `annotate` | 圖片標註 | 選用第二個透明 PNG 疊加 `file` 或宣告式 `annotations`（`arrow`、`rect`、`ellipse`、`line`、`text`、`blur`）、`format`（auto/png/jpeg/webp/avif/tiff）、`quality`（1-100） |

### 公用工具 {#utilities}

| Tool ID | 名稱 | 主要設定 |
|---------|------|-------------|
| `info` | 影像資訊 | - （回傳寬度、高度、格式、大小、通道、hasAlpha、DPI、EXIF） |
| `compare` | 影像比較 | `mode`（side-by-side/overlay/diff）、`diffThreshold` - 第二個檔案為比較目標 |
| `find-duplicates` | 尋找重複 | `threshold`（感知雜湊距離，預設 8） - 多檔案 |
| `color-palette` | 色彩調色盤 | `count`（主要顏色數量）、`format`（hex/rgb） |
| `qr-generate` | QR Code 產生器 | `data`、`size`、`margin`、`colorDark`、`colorLight`、`errorCorrectionLevel`、`dotStyle`、`cornerStyle`、`logo`（選用檔案） |
| `barcode-read` | 條碼讀取器 | - （自動偵測 QR、EAN、Code128、DataMatrix 等） |
| `image-to-base64` | 影像轉 Base64 | `format`（data-uri/plain）、`mimeType` |
| `html-to-image` | HTML 轉圖片 | `url`、`format`（png/jpg/webp）、`quality`、`fullPage`、`devicePreset`（desktop/tablet/mobile/custom）、`viewportWidth`、`viewportHeight` |
| `histogram` | 直方圖 | `scale`（linear/log） - 回傳 RGB 直方圖圖表 + 各通道統計 |
| `lqip-placeholder` | LQIP 佔位圖 | `width`（4-64）、`blur`、`strategy`（blur/pixelate/solid）、`format`（webp/png/jpeg）、`quality` |
| `barcode-generate` | 條碼產生器 | `text`、`type`（code128/ean13/upca/code39/itf14/datamatrix）、`scale`（1-8）、`includeText`（bool）。JSON 主體，不需上傳檔案。 |
| `aspect-ratio-calculator` | 長寬比計算器 | `width`、`height`、`newWidth`、`newHeight`、`round`（bool）。JSON 主體，不需上傳檔案；回傳缺少的值。 |

### 版面與構圖 {#layout-composition}

| Tool ID | 名稱 | 主要設定 |
|---------|------|-------------|
| `collage` | 拼貼／網格 | `template`、`gap`、`backgroundColor`、`borderRadius` - 多檔案 |
| `stitch` | 拼接／合併 | `direction`（horizontal/vertical/grid）、`gap`、`backgroundColor`、`alignment` - 多檔案 |
| `split` | 影像分割 | `mode`（grid/rows/cols）、`rows`、`cols`、`tileWidth`、`tileHeight` |
| `multi-photo-extract` | 擷取照片 | `backgroundTolerance` (1-255), `minArea` (0.1-50, percent of page), `maxPhotos` (1-50), `padding` (0-200 px), `outputFormat` (png/jpg/webp), `quality` (1-100) |
| `border` | 邊框與框架 | `width`、`color`、`style`（solid/gradient/pattern）、`borderRadius`、`padding`、`shadow` |
| `beautify` | 美化螢幕截圖 | `backgroundType`（solid/linear-gradient/radial-gradient/image/transparent）、`gradientStops`、`padding`、`borderRadius`、`shadowPreset`、`frame`（none/macos-light/macos-dark/windows-light/windows-dark/browser-light/browser-dark/iphone/macbook/ipad/...）、`socialPreset`（none/twitter/linkedin/instagram-square/instagram-story/facebook/producthunt）、`watermarkText`、`outputFormat` |
| `mockup-generator` | 樣機產生器 | `template` (iphone/ipad/macbook/phone-tilted/monitor/poster-frame/poster-angled/mug/tshirt/custom), `customCorners`, `fit` (cover/contain/stretch), `backgroundType`, `padding`, `shadowPreset`, `outputFormat` |
| `circle-crop` | 圓形裁切 | `zoom`（1-5）、`offsetX`、`offsetY`、`borderWidth`、`borderColor`、`background`（transparent/hex）、`outputSize` |
| `rounded-crop` | 圓角裁切 | `shape`（rounded-square/squircle）、`cornerRadius`（0-50，為短邊的百分比）、`zoom`（1-5）、`offsetX`、`offsetY`、`borderWidth`、`borderColor`、`background`（transparent/hex）、`outputSize` |
| `image-pad` | 影像填充 | `target`（16:9/9:16/1:1/4:3/3:4/custom）、`ratioW`、`ratioH`、`background`（color/transparent/blur）、`color`（hex）、`padding`（0-50%） |
| `sprite-sheet` | 精靈圖表 | `columns`（1-16）、`padding`、`background`（hex）、`format`（png/webp/jpeg）、`quality` - 多檔案（2-64 張圖片） |

### 格式與轉換 {#format-conversion}

| Tool ID | 名稱 | 主要設定 |
|---------|------|-------------|
| `svg-to-raster` | SVG 轉點陣圖 | `format`（png/jpeg/webp/avif/tiff/gif/heif）、`width`、`height`、`scale`、`dpi`、`background` |
| `vectorize` | 影像轉 SVG | `colorMode`（bw/color）、`threshold`、`colorPrecision`、`filterSpeckle`、`pathMode`（none/polygon/spline） |
| `gif-tools` | GIF 工具 | `mode`（resize/optimize/speed/reverse/extract/rotate）、`width`、`height`、`percentage`、`colors`（2/4/16/256）、`dither`、`effort`、`speedFactor`、`extractMode`（single/range/all）、`frameNumber`、`frameStart`、`frameEnd`、`extractFormat`（png/webp）、`angle`（90/180/270）、`flipH`、`flipV`、`loop` |
| `gif-webp` | GIF/WebP 轉換器 | `quality`（1-100）、`lossless`（bool）、`resizePercent`（10-100） |

### 影片工具 {#video-tools}

| Tool ID | 名稱 | 主要設定 |
|---------|------|-------------|
| `convert-video` | 轉換影片 | `format`（mp4/mov/webm/avi/mkv）、`quality`（high/balanced/small） |
| `compress-video` | 壓縮影片 | `mode`（quality/targetSize）、`quality`（light/balanced/strong）、`resolution`（original/1080p/720p/480p）、`targetSizeKb` |
| `trim-video` | 修剪影片 | `mode`（range/ends）、`startS`、`endS`、`cutStartS`、`cutEndS`、`precise`（bool，影格精確剪輯） |
| `mute-video` | 靜音影片 | - |
| `video-to-gif` | 影片轉 GIF | `fps`（1-30）、`width`、`startS`、`durationS`（最多 60 秒） |
| `resize-video` | 調整影片大小 | `width`、`height`、`preset`（custom/2160p/1440p/1080p/720p/480p/360p） |
| `crop-video` | 裁切影片 | `width`、`height`、`x`、`y` |
| `rotate-video` | 旋轉影片 | `transform`（cw90/ccw90/180/hflip/vflip） |
| `change-fps` | 變更 FPS | `fps`（1-120） |
| `interpolate-video` | 影片補幀 | `mode` (fps/multiplier), `fps` (1-240), `multiplier` (2/4), `quality` (standard/high) |
| `upscale-video` | 影片放大 | `scale` (2/4) |
| `video-color` | 影片色彩 | `brightness`、`contrast`、`saturation`、`gamma` |
| `video-speed` | 影片速度 | `factor`（0.25-4）、`keepPitch`（bool） |
| `reverse-video` | 倒轉影片 | - （預設最多 5 分鐘，`REVERSE_VIDEO_MAX_DURATION_S`） |
| `video-loudnorm` | 正規化音訊 | - （EBU R128） |
| `aspect-pad` | 比例填充 | `target`（16:9/9:16/1:1/4:5/4:3/3:4/custom）、`ratioW`、`ratioH`、`fill`（pad/blur/crop）、`color`（hex）、`blur`（2-50） |
| `blur-pad` | 模糊填充 | `target`（16:9/9:16/1:1/4:3/3:4）、`blur`（2-50） |
| `watermark-video` | 影片浮水印 | `text`、`position`、`fontSize`、`opacity`、`color` |
| `stabilize-video` | 影片穩定 | `smoothing`（5-60，以影格計） |
| `gif-to-video` | GIF 轉影片 | `format`（mp4/webm/mov） |
| `video-to-webp` | 影片轉 WebP | `fps`、`width`、`quality`、`loop`（bool） |
| `video-to-avif` | 影片轉 AVIF | `fps`（1-30）、`width`（64-1280）、`startS`、`durationS`（最多 60 秒）、`quality`（1-100）、`loop`（bool） |
| `video-to-frames` | 影片轉影格 | `mode`（all/nth/timestamps）、`n`、`timestamps`、`format`（png/jpg） |
| `merge-videos` | 合併影片 | - （多檔案，正規化為第一段影片的解析度） |
| `replace-audio` | 取代音訊 | - （影片 + 音訊檔，兩個檔案） |
| `burn-subtitles` | 燒錄字幕 | `fontSize`（8-72） - 影片 + 字幕檔 |
| `embed-subtitles` | 嵌入字幕 | `language`（ISO 639-2/B 代碼） - 影片 + 字幕檔 |
| `extract-subtitles` | 擷取字幕 | - （輸出 SRT） |
| `convert-subtitles` | 轉換字幕 | `format`（srt/vtt/ass）、`encoding`（auto/utf-8/windows-1252/windows-1250/windows-1251/windows-1256/iso-8859-2/gb18030/big5/shift_jis/euc-kr） |
| `images-to-video` | 圖片轉影片 | `secondsPerImage`（0.5-10）、`resolution`（1080p/720p/square）、`fps` - 多檔案 |
| `video-metadata` | 清除影片中繼資料 | - |
| `auto-subtitles` | 自動字幕（AI） | `language`（auto/en/de/fr/es/zh/ja/ko/id/th/vi）、`format`（srt/vtt） |
| `extract-audio` | 擷取音訊 | `format`（mp3/wav/m4a/ogg） |

### 音訊工具 {#audio-tools}

| Tool ID | 名稱 | 主要設定 |
|---------|------|-------------|
| `convert-audio` | 轉換音訊 | `format`（mp3/wav/ogg/flac/m4a）、`mode`（bitrate/targetSize）、`bitrateKbps`（32-320）、`targetSizeKb`、`sampleRate` |
| `trim-audio` | 修剪音訊 | `mode`（range/ends）、`startS`、`endS`、`cutStartS`、`cutEndS` |
| `volume-adjust` | 音量調整 | `gainDb`（-30 至 30） |
| `normalize-audio` | 正規化音訊 | - （EBU R128，-16 LUFS） |
| `fade-audio` | 淡入淡出音訊 | `fadeInS`（0-30）、`fadeOutS`（0-30）；至少要有一個大於 0 |
| `reverse-audio` | 倒轉音訊 | - |
| `audio-speed` | 音訊速度 | `factor`（0.25-4） |
| `pitch-shift` | 音高位移 | `semitones`（-12 至 12） |
| `audio-channels` | 音訊聲道 | `mode`（stereo-to-mono/mono-to-stereo/swap） |
| `silence-removal` | 移除靜音 | `thresholdDb`（-80 至 -20）、`minSilenceS`（0.1-5） |
| `noise-reduction` | 降噪 | `strength`（light/medium/strong） |
| `merge-audio` | 合併音訊 | `format`（mp3/wav/flac/m4a） - 多檔案 |
| `split-audio` | 分割音訊 | `mode`（time/parts/silence）、`segmentS`、`parts`、`thresholdDb`、`minSilenceS` |
| `ringtone-maker` | 鈴聲製作 | `startS`、`durationS`（1-30） |
| `waveform-image` | 波形圖 | `width`、`height`、`color`（hex） |
| `waveform-to-audio` | 波形轉音訊 | `duration` (0.5-120), `carrier` (tone/noise), `frequency` (40-12000), `gainDb` (-30 to 24), `channelMode` (mono/stereo) |
| `audio-metadata` | 音訊中繼資料 | `strip`（bool）、`title`、`artist`、`album` |
| `transcribe-audio` | 音訊轉錄（AI） | `language`（auto/en/de/fr/es/zh/ja/ko/id/th/vi）、`outputFormat`（txt/srt/vtt） |
| `stem-separation` | 音軌分離（AI） | `mode`（two-stem/four-stem）、 `model`（htdemucs/htdemucs_ft）、 `outputFormat`（mp3/wav/flac） |

### 文件工具 {#document-tools}

| Tool ID | 名稱 | 主要設定 |
|---------|------|-------------|
| `merge-pdf` | 合併 PDF | - （多檔案，最多 20 個 PDF） |
| `split-pdf` | 分割 PDF | `mode`（range/every）、`range`、`everyN`（1-500） |
| `compress-pdf` | 壓縮 PDF | `mode`（quality/targetSize）、`quality`（1-100）、`targetSizeKb` |
| `rotate-pdf` | 旋轉 PDF | `angle`（90/180/270）、`range`（頁面範圍） |
| `extract-pages` | 擷取頁面 | `range`（qpdf 語法，例如 "1-5,8,10-z"） |
| `remove-pages` | 移除頁面 | `pages`（要移除的 qpdf 範圍） |
| `organize-pdf` | 整理 PDF | `order`（qpdf 頁面順序，例如 "3,1,2,5-z"） |
| `multi-tool-pdf` | PDF 多功能工具 | `items`（頁面計畫，`[{doc, page, rot}]`，最多 1200 頁）、`pageCounts` - 多檔案（最多 20 個 PDF） |
| `protect-pdf` | 保護 PDF | `userPassword`、`ownerPassword`（AES-256） |
| `unlock-pdf` | 解鎖 PDF | `password` |
| `repair-pdf` | 修復 PDF | - |
| `linearize-pdf` | Web 最佳化 PDF | - （線性化以便快速網頁檢視） |
| `grayscale-pdf` | 灰階 PDF | - |
| `pdfa-convert` | PDF/A 轉換 | - （封存用 PDF/A-2） |
| `crop-pdf` | 裁切 PDF | `mode`（uniform/sides/region）, `margin`（0-2000 點）, `top`/`right`/`bottom`/`left`, `x`/`y`/`width`/`height` |
| `resize-pdf-pages` | 調整 PDF 頁面尺寸 | `pageSize` (`4x6in`, `100x150mm`, `a4`, `a5`, `a6`, `letter`, `legal`, `custom`), `width`, `height`, `unit` (`in`, `mm`), `keepOrientation` |
| `nup-pdf` | N-up PDF | `perSheet`（2/3/4/8/9/12/16）, `border`（預設: true）, `margin`（點，0-72，預設 0） |
| `booklet-pdf` | 小冊子 PDF | `perSheet`（2/4/6/8） |
| `watermark-pdf` | PDF 浮水印 | `text`、`position`、`fontSize`、`opacity`、`rotation` |
| `pdf-page-numbers` | PDF 頁碼 | `position`（bl/bc/br/tl/tc/tr）、`fontSize` |
| `flatten-pdf` | 平面化 PDF | - （將表單與註解烘焙進去） |
| `fill-pdf-form` | 填寫 PDF 表單 | `fields` (object), `flatten` (bool) |
| `redact-pdf` | 遮蔽 PDF | `terms` (string[]), `areas` (`{page,x,y,w,h}[]`), `fill` (black/white), `caseSensitive` (bool) |
| `annotate-pdf` | PDF 註解 | `items` (`{page,x,y,w,h}`) |
| `edit-pdf` | PDF Editor | 自訂 multipart 路由，含 PDF `file`（加密時另加 `password`）或編輯器 `sessionId`，另加 `ops` 編輯文件 JSON |
| `sign-pdf` | 簽署 PDF | 自訂 multipart 路由，含 PDF `file`、簽名檔案 `sig0`、`sig1` 與 `placements` JSON 陣列 |
| `pdf-to-text` | PDF 轉文字 | - |
| `pdf-to-excel` | PDF 轉 Excel | `mode` (tables/text), `output` (xlsx/csv), `pages` |
| `pdf-to-word` | PDF 轉 Word | - |
| `extract-pdf-images` | 從 PDF 擷取圖片 | `pages` (all/range), `minSize`, `format` (original/png/jpg) |
| `pdf-to-markdown` | PDF 轉 Markdown | - （輸出 `.md` 檔案） |
| `pdf-metadata` | PDF 中繼資料 | `title`、`author`、`subject`、`keywords`、`stripAll` |
| `convert-document` | 轉換文件 | `format`（docx/odt/rtf/txt） |
| `convert-presentation` | 轉換簡報 | `format`（pptx/odp） |
| `convert-spreadsheet` | 轉換試算表 | `format`（xlsx/ods/csv） |
| `excel-to-pdf` | Excel 轉 PDF | - |
| `word-to-pdf` | Word 轉 PDF | - |
| `unlock-office` | 解鎖 Office 檔案 | `password` (選用) |
| `powerpoint-to-pdf` | PowerPoint 轉 PDF | - |
| `html-to-pdf` | HTML 轉 PDF | - （已停用遠端資源） |
| `docx-to-markdown` | Word 轉 Markdown | -（文件含圖片時為 ZIP） |
| `markdown-to-docx` | Markdown 轉 Word | - |
| `markdown-to-html` | Markdown 轉 HTML | - |
| `markdown-to-pdf` | Markdown 轉 PDF | - （已停用遠端資源） |
| `epub-convert` | 轉換 EPUB | `format`（pdf/docx/html/md） |
| `to-epub` | 轉換為 EPUB | - （接受 .docx、.md、.html、.txt） |
| `ocr-pdf` | PDF OCR（AI） | `quality`（fast/balanced/best）、`language`（auto/en/de/fr/es/zh/ja/ko）、`pages` |
| `pdf-to-image` | PDF 轉圖片 | `pages`（all/range）、`format`、`dpi`、`quality` |
| `pdf-to-jpg` | PDF 轉 JPG | `pages`、`dpi`、`quality`、`colorMode` |
| `pdf-to-png` | PDF 轉 PNG | `pages`、`dpi`、`quality`、`colorMode` |
| `pdf-to-tiff` | PDF 轉 TIFF | `pages`、`dpi`、`quality`、`colorMode` |

### 檔案工具 {#file-tools}

| Tool ID | 名稱 | 主要設定 |
|---------|------|-------------|
| `chart-maker` | 圖表製作 | `kind`（bar/line/pie）、`title`、`width`、`height` |
| `csv-excel` | CSV 轉 Excel | `sheet`（XLSX 輸入的工作表編號） - 雙向 |
| `csv-json` | CSV 轉 JSON | `pretty`（bool） - 雙向 |
| `csv-to-sql` | CSV / Excel 轉 SQL | `tableName`、`dialect` (postgres/mysql/sqlite)、`createTable` (bool)、`rowsPerInsert` (1-1000)、`sheet` (XLSX 工作表) |
| `json-xml` | JSON 轉 XML | `pretty`（bool） - 雙向 |
| `split-csv` | 分割 CSV | `rowsPerFile`（1-1000000）、`keepHeader`（bool） |
| `merge-csvs` | 合併 CSV | - （多檔案，欄位需相符） |
| `merge-text` | 合併文字檔案 | `separator`（blank-line/rule/filename-heading） - 多檔案，2-50 個檔案 |
| `yaml-json` | YAML / JSON | - （雙向） |
| `xml-to-csv` | XML 轉 CSV | - （自動尋找重複元素） |
| `convert-font` | 轉換字型 | `format` (ttf, otf, woff, woff2) |
| `convert-case` | 大小寫轉換 | `text`、`mode`（upper/lower/sentence/title/capitalized/inverse/alternating/camel/pascal/snake/kebab）、`locale`（BCP 47 標籤）。JSON 主體，不需上傳檔案；回傳轉換後的文字。 |
| `proportion-calculator` | 比例計算機 | `a`、`b`、`c`、`mode`（direct/inverse）。JSON 主體，不需上傳檔案；回傳缺少的值。 |
| `base64` | Base64 編碼 / 解碼 | `text`、`mode`（encode/decode）、`urlSafe`（bool）。JSON 主體，不需上傳檔案；回傳轉換後的文字。 |
| `excel-to-csv` | Excel 轉 CSV | 由 `convert-spreadsheet` 支援的專屬轉換預設 |
| `otf-to-ttf` | OTF 轉 TTF | 由 `convert-font` 支援的專屬轉換預設 |
| `woff-to-ttf` | WOFF 轉 TTF | 由 `convert-font` 支援的專屬轉換預設 |
| `woff2-to-ttf` | WOFF2 轉 TTF | 由 `convert-font` 支援的專屬轉換預設 |
| `ttf-to-woff2` | TTF 轉 WOFF2 | 由 `convert-font` 支援的專屬轉換預設 |
| `create-zip` | 建立 ZIP | - （多檔案，2-50 個檔案） |
| `extract-zip` | 解壓 ZIP | - （防炸彈保護） |

### HTML 轉圖片 {#html-to-image}

將網頁擷取為圖片。與其他工具不同，此端點接受 `application/json` 而非 multipart 表單資料（不需上傳檔案）。

**端點：** `POST /api/v1/tools/image/html-to-image`

**Content-Type：** `application/json`

| 參數 | 型別 | 預設 | 說明 |
|-----------|------|---------|-------------|
| `url` | string | （必填） | 要擷取的 URL（僅限 http/https） |
| `format` | string | `"png"` | 輸出格式：`jpg`、`png`、`webp` |
| `quality` | number | `90` | 品質 1-100（僅限 JPG/WebP） |
| `fullPage` | boolean | `false` | 擷取整個可捲動頁面 |
| `devicePreset` | string | `"desktop"` | `desktop`、`tablet`、`mobile`、`custom` |
| `viewportWidth` | number | `1280` | 自訂視窗寬度 320-3840 |
| `viewportHeight` | number | `720` | 自訂視窗高度 320-2160 |
| `clientJobId` | string | （自動產生） | 你自己的作業 ID，以便在回應抵達前開啟進度串流 |

**範例：**

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/html-to-image \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://snapotter.com", "format": "png", "devicePreset": "desktop"}'
```

**回應：**

```json
{
  "jobId": "uuid",
  "downloadUrl": "/api/v1/download/{jobId}/screenshot.png",
  "originalSize": 0,
  "processedSize": 54321
}
```

截圖以排隊作業的方式執行。如果在同步等待時間內完成，你會收到上面的結果與 `200`。較慢的截圖會回傳 `202` 與 `{"jobId":"...","async":true}`；請依照[進度追蹤](#progress-tracking)中的說明追蹤。在 2.3.0 及更早版本中，此端點一律等待完成並回傳 `200`，因此只處理 `200` 的腳本也應處理 `202`。

### 工具子路由 {#tool-sub-routes}

某些工具在標準的 `POST /api/v1/tools/<section>/<toolId>` 之外還提供額外端點：

| Method | Path | 說明 |
|--------|------|-------------|
| `GET` | `/api/v1/tools/popular` | 回傳熱門工具 ID；當使用資料稀少時退回到精選的預設清單 |
| `POST` | `/api/v1/tools/image/remove-background/effects` | 套用背景效果（color/gradient/blur/shadow）而不重新執行 AI。使用初次移除時快取的遮罩。 |
| `POST` | `/api/v1/tools/image/edit-metadata/inspect` | 從影像讀取現有的 EXIF/IPTC/XMP 中繼資料 |
| `POST` | `/api/v1/tools/image/strip-metadata/inspect` | 在移除前檢視中繼資料欄位 |
| `POST` | `/api/v1/tools/image/passport-photo/analyze` | 第 1 階段：AI 臉部偵測 + 移除背景。回傳臉部特徵點與快取資料。 |
| `POST` | `/api/v1/tools/image/passport-photo/generate` | 第 2 階段：使用快取分析進行裁切、調整大小與拼貼。不重新執行 AI。 |
| `POST` | `/api/v1/tools/image/gif-tools/info` | 取得 GIF 中繼資料（影格數、尺寸、時長） |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/info` | 取得 PDF 中繼資料（頁數、尺寸） |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/preview` | 產生特定 PDF 頁面的預覽 |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/info` | 取得專屬 JPG 預設的 PDF 中繼資料 |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/preview` | 產生 JPG 預設的 PDF 頁面預覽 |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/info` | 取得專屬 PNG 預設的 PDF 中繼資料 |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/preview` | 產生 PNG 預設的 PDF 頁面預覽 |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/info` | 取得專屬 TIFF 預設的 PDF 中繼資料 |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/preview` | 產生 TIFF 預設的 PDF 頁面預覽 |
| `POST` | `/api/v1/tools/image/svg-to-raster/batch` | 批次將多個 SVG 轉為點陣圖 |
| `POST` | `/api/v1/tools/image/image-enhancement/analyze` | 分析影像品質並回傳強化建議 |
| `POST` | `/api/v1/tools/image/optimize-for-web/preview` | 用於即時參數調整的輕量預覽。回傳帶有大小標頭的最佳化影像。 |

## 批次處理 {#batch-processing}

一次將支援批次的通用工具套用到多個檔案。回傳 ZIP 封存。自訂的多檔案或多步驟路由（例如 PDF 簽署以及 PDF 轉圖片預設路由）會使用各自的端點合約，而非通用的 `/batch` 路由。

`ocr-pdf` 工具支援此通用 `/batch` 路由。

```bash example
curl -X POST http://localhost:1349/api/v1/tools/image/compress/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F "files=@c.jpg" \
  -F 'settings={"quality":80}'
```

並行數由 `CONCURRENT_JOBS` 控制（預設：從 CPU 核心自動偵測）。`MAX_BATCH_SIZE` 限制每批的檔案數（預設：100；設為 0 代表不限）。

## 管線 {#pipelines}

### 執行管線 {#execute-a-pipeline}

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

每個步驟的輸出即為下一步的輸入。管線預設允許 20 個步驟，可透過 `MAX_PIPELINE_STEPS` 設定。設定 `MAX_PIPELINE_STEPS=0` 以移除限制。

### 儲存與管理管線 {#save-and-manage-pipelines}

| Method | Path | 說明 |
|--------|------|-------------|
| `POST` | `/api/v1/pipeline/save` | 儲存具名管線（`name`、`description`、`steps[]`） |
| `GET` | `/api/v1/pipeline/list` | 列出已儲存的管線（管理員看全部；使用者看自己的） |
| `GET` | `/api/v1/pipeline/:id` | 讀取已儲存的管線（擁有者、管理員或無擁有者的舊管線） |
| `PUT` | `/api/v1/pipeline/:id` | 更新管線的名稱、說明與步驟（擁有者或管理員） |
| `DELETE` | `/api/v1/pipeline/:id` | 刪除（擁有者或管理員） |
| `GET` | `/api/v1/pipeline/tools` | 列出可用於管線步驟的工具 ID，並在工具具有目錄中繼資料時附上名稱、模態與可接受的輸入 |

## 進度追蹤 {#progress-tracking}

長時間執行的工作、排入佇列的工具、批次工作與管線都會透過 Server-Sent Events 發出即時進度。與其他端點一樣，此串流需要驗證：請在 `Authorization` 標頭中送出工作階段權杖或 API 金鑰（瀏覽器可以依賴工作階段 Cookie）。只有工作擁有者、具備 `files:all` 的使用者，以及在功能安裝工作中具備 `features:manage` 的使用者可以讀取。其他呼叫者會收到 `404`。

```bash
# Connect to the SSE stream (jobId is in the JSON response body from the tool endpoint)
curl -N http://localhost:1349/api/v1/jobs/<jobId>/progress \
  -H "Authorization: Bearer <token>"
```

事件格式：
```
data: {"jobId":"...","type":"single","phase":"processing","stage":"Upscaling","percent":42}
data: {"jobId":"...","type":"single","phase":"complete","percent":100,"result":{"downloadUrl":"/api/v1/download/..."}}
data: {"jobId":"...","type":"batch","status":"processing","completedFiles":2,"totalFiles":5,"failedFiles":0,"errors":[]}
data: {"jobId":"...","type":"batch","status":"failed","completedFiles":0,"totalFiles":5,"failedFiles":5,"errors":[{"filename":"","error":"FFmpeg is not available: Check FFMPEG_PATH"}],"code":"ENGINE_UNAVAILABLE","details":"Check FFMPEG_PATH"}
data: {"jobId":"...","type":"batch","status":"completed","completedFiles":5,"totalFiles":5,"failedFiles":0,"errors":[],"result":{"downloadUrl":"/api/v1/download/...","fileResults":{}}}
```

當批次工作在部分檔案完成後被取消時，worker 會封裝已完成的檔案，並以攜帶部分 ZIP（作為 `result`）的終止訊框 `status: "completed"` 關閉串流。同一個工作從 `GET /api/v1/jobs/:jobId` 讀回時是 `status: "canceled"`。這種不一致是刻意的：串流沿用 completed 這套詞彙，讓等待終止結果的用戶端仍能下載已經產生的內容；而工作端點才是區分已取消批次與完整跑完的唯一位置。請把 `completed` 訊框理解為「已結束，如有 `result` 就下載」，而不是「所有檔案都已完成」。

你可以用 `POST /api/v1/jobs/:jobId/cancel` 對排入佇列或執行中的工作要求取消。回應為 `{"canceled":true|false}`。

### 工作狀態 {#job-status}

`GET /api/v1/jobs/:jobId` 會回傳工作已儲存的狀態，不需保持連線開啟。可在收到 `202` 回應後輪詢，或在串流中斷時作為備援。其存取規則與進度串流相同。

On a restricted no-login instance, job history (`GET /api/v1/jobs`), job status, cancellation, restore, input download, and the progress stream (`GET /api/v1/jobs/:jobId/progress`) return `403` with code `JOB_CONTROL_DISABLED`. A `202` answer carries a per-job token in its `progressUrl`; following that URL keeps the visitor's own run streaming without sharing another visitor's job. The output download (`GET /api/v1/download/:jobId/:filename`) stays open by its unguessable job id.

```bash
curl http://localhost:1349/api/v1/jobs/<jobId> \
  -H "Authorization: Bearer <token>"
# Returns: {"jobId":"...","status":"completed","createdAt":"...","progress":{"percent":100},"result":{"downloadUrl":"/api/v1/download/..."},"progressUrl":"/api/v1/jobs/.../progress"}
```

`status` 為 `queued`、`processing`、`completed`、`failed` 或 `canceled` 其中之一。失敗的工作會包含 `error.message`，有錯誤代碼時也會包含 `error.code`。已取消的工作仍可能帶有部分 `result`，例如已完成檔案的 ZIP，因此只要有 `result` 就應讀取。 進度串流會把同一個工作回報為帶相同 `result` 的 `status: "completed"`（參見[進度追蹤](#progress-tracking)），因此需要知道批次工作是否被取消時，請在這裡讀取 `status`，而不是從串流讀取。

## 簽章移交 {#signature-handoff}

`sign-pdf` 工具可以從手機取得簽章。為簽署作業建立移交工作階段，將 `/sign/<token>` 渲染成 QR 碼，並持續檢查，直到手機上傳 PNG。桌面路由需要工作階段權杖；兩個公開路由只使用移交權杖。

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `POST` | `/api/v1/tools/pdf/sign-pdf/handoff` | Auth | 以 `jobId` 建立工作階段。以 `201` 回傳工作階段 ID、權杖、行動路徑與到期時間。 |
| `GET` | `/api/v1/tools/pdf/sign-pdf/handoff/:sessionId?jobId=...` | Auth | 檢查工作階段。回傳 pending 狀態，或附帶簽章的 ready。只有檢查同一作業的建立者可以讀取。 |
| `GET` | `/api/v1/sign-pdf-handoff/:token` | Public | 手機會檢查連結。回傳 pending 或 used 狀態與到期時間。 |
| `POST` | `/api/v1/sign-pdf-handoff/:token/signature` | Public | 上傳一個最大 1 MB 的 PNG 簽章。回傳 `{"ok":true}`。 |

權杖就是手機取得的全部能力。它只能使用一次，五分鐘後到期，且不會觸及任何文件、作業資料列或使用者資料。每個連結只接受一次上傳；第一個找到簽章的檢查會取走它。`404` 表示連結從未存在，`409` 表示連結已使用，`410` 表示連結已到期。非 PNG 上傳會得到 `415`，缺少或無效的影像會得到 `400`，超過 1 MB 的上傳會得到 `413`。這些路由沒有設定個別速率限制；全域限制器仍然適用。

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

[PDF Editor](/zh-TW/guide/pdf-editor) 以編輯文件運作：一個 JSON 物件，列出頁面順序與每一項變更。伺服器將它套用到 PDF 並回傳結果。您可以使用與網頁編輯器相同的路由。每個路由都需要與其他工具相同的驗證，且位於 `/api/v1/tools/pdf/edit-pdf` 之下。

若只是一次性的編輯，且不含圖片、插入的 PDF 或憑證，可略過工作階段，在一個請求中將 `file` 與 `ops` 傳送到 `POST /api/v1/tools/pdf/edit-pdf`。

### 工作階段流程 {#pdf-editor-session-flow}

以下路徑相對於 `/api/v1/tools/pdf/edit-pdf`。

| 方法 | 路徑 | 說明 |
|------|------|------|
| `POST` | `/session` | Multipart `file`，另有選用的 `password` 與 `fileId`（檔案庫中的檔案）。回傳 `{"sessionId", "inspect"}`，內含文件前幾頁的頁面、文字區段、註解、表單欄位與大綱。大型檔案會回傳 `202` 與 `jobId`；工作完成後，請從 `/session/:id/inspect-result/:jobId` 讀取相同的內容。 |
| `GET` | `/session/:id/inspect?from=0&to=19` | 以 0 起算範圍的頁面詳細資料，每次呼叫最多 20 頁。 |
| `POST` | `/session/:id/assets` | Multipart，先傳 `kind`，再傳 `file`。`kind` 為 `image`、`pdf`（要插入的頁面）、`cert`（`.p12` 或 `.pfx`，最大 100 KB）或 `attachment`。回傳 `{"assetId"}`；`pdf` 另外會回傳其 `inspect`。請在編輯文件中參照該 id。 |
| `GET` | `/session/:id/signatures` | 檔案中已有的數位簽章：簽署者、時間、`intact`、`modifiedAfter`、`coversWholeDocument`。`trusted` 一律為 `false`；不會進行任何線上檢查。 |
| `POST` | `/session/:id/ocr` | JSON `{"language":"eng"}`。執行 OCR，以可搜尋的結果取代工作階段的 PDF，並回傳 `{"ocr", "inspect"}`。 |
| `GET` | `/session/:id/source` | 工作階段目前的 PDF（若您提供了密碼，則已解密）。 |
| `GET` | `/fonts/:fontId/:style` | 內建的編輯器字型檔案。 |
| `POST` | `/` | 儲存：`sessionId`（或 `file` 與 `password`）、`ops`，以及選用的 `clientJobId`、`fileId` 和 `saveMode`。回傳一般的工具回應內容，外加 `warnings`、`replaceSkipped` 與 `readOnlyFilled`；較長的儲存會回傳 `202`，相同的欄位會出現在工作完成時的 `result` 中。 |
| `DELETE` | `/session/:id` | 結束工作階段並移除其檔案。 |

工作階段屬於建立它的使用者，閒置 `PDF_EDITOR_SESSION_TTL_HOURS` 小時後會過期。工作階段、檢視、OCR 與簽章呼叫都會計入 `MAX_AI_JOBS_PER_USER`，因此請一次執行一個。出錯時各路由的回應，請見 [PDF 編輯器錯誤碼](/zh-TW/api/errors#pdf-editor-codes)。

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

### 編輯文件 {#pdf-editor-ops}

伺服器會依 `packages/shared/src/pdf-editor/ops.ts` 中的結構描述（`editDocumentSchema`）驗證 `ops`，並以代碼 `INVALID_OPS` 回應 `400`，`details` 字串會指出最先發現的問題。選用欄位會採用其預設值。

| 欄位 | 內容 |
|------|------|
| `version` | 一律為 `1`。 |
| `pages` | 依序排列的輸出頁面清單。每個項目都有唯一的 `id` 與 `0`、`90`、`180` 或 `270` 的 `rotate`，並且是下列其中一種：`{"kind":"source","source":"base","index":N}`（工作階段 PDF 的第 N 頁，從 0 起算；或將 `source` 設為所插入 PDF 的資源 id）、`{"kind":"blank","width","height"}`（單位為點）或 `{"kind":"image","assetId","width","height"}`。選用的 `cropBox` 可設定裁切。清單中省略的來源頁面會被刪除。 |
| `objects` | 所有新增或變更的內容。每個都有唯一的 `id`、來自 `pages` 的 `pageId` 與 `type`。 |
| `document` | `formValues`（依欄位名稱）、`deleteFields`、`redactSearch`、`replaceAll`、`bookmarks`、`metadata`、`pageLabels`、`headerFooter`、`bates`、`watermark` 與 `attachments`。 |
| `export` | `flatten`、`scrubMetadata`、`linearize`、`encrypt`（密碼與權限）和 `digitalSignature`（`cert` 資源、其密碼、欄位，以及選用的原因、地點與聯絡方式）。 |

幾何座標以未旋轉頁面空間中的 PDF 點為單位，原點在左上角。顏色為 `#rrggbb`。`inspect` 回應會提供建構時需要的區段、方框與 xref。

物件 `type` 值：

| `type` | 用途 |
|--------|------|
| `textEdit` | 取代一個既有的文字區段：`bbox`、`origin`、`dir`、`originalText`、`text`、`font`、`originalFont`、`size`、`color`。 |
| `textBox` | 新文字：`rect`、`text`、`font`、`size`、`color`，另有對齊、背景、邊框、旋轉與不透明度。`mode` 為 `content` 或 `annotation`。 |
| `image` | 放置的圖片：`rect`、`assetId`、旋轉、不透明度、裁切。 |
| `whiteout` | 填色矩形。遮蓋內容但不移除。 |
| `link` | 可點擊的 `rect`，帶有 `url`（`http`、`https`、`mailto`）或 `page` 目標。 |
| `markup` | 在 `quads` 上的 `highlight`、`underline`、`strikeout` 或 `squiggly`。 |
| `note`, `ink`, `shape`, `stamp`, `measure` | 原生註解：便利貼、手繪筆跡、圖形（rect、ellipse、line、arrow、polyline、polygon、cloud）、印章與測量。註解可帶選用的 `meta`，內含留言文字、回覆與審閱狀態。 |
| `redaction` | 永久移除 `rects` 下方的內容，含 `fill` 與選用的 `overlayText`。 |
| `formField` | 新增或取代的表單欄位：文字、核取方塊、選項按鈕、下拉式、清單、簽名或按鈕。 |
| `annotPatch`, `annotDelete`, `widgetDelete` | 依 `xref` 變更或刪除既有的註解或元件。 |

字型以 `family` 選擇：目錄 id，例如 `noto-sans`、`noto-serif`、`noto-sans-mono`、`helvetica`、`times` 或 `courier`、CJK 或其他文字系統的字型家族，或是 `original`（當區段內嵌的字型涵蓋該文字時重複使用）。頁面、物件、編輯文件大小與新增檔案都有限制；請見 [設定](/zh-TW/guide/configuration#processing-limits) 中的 `PDF_EDITOR_*` 變數。

此文件在第 1 頁新增一個文字方塊、醒目標示一行文字、塗黑一個矩形並填寫一個表單欄位：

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

儲存結果可能包含 `warnings`：每個物件都有 `code`（例如 `FONT_FALLBACK`、`TEXT_OVERFLOW`、`SIGNATURE_INVALIDATED`、`REDACT_NO_MATCH`）、相關的 `objectId` 以及訊息。警告不會使儲存失敗。`replaceSkipped` 會計算跨越不同樣式文字的尋找與取代符合項目數，`readOnlyFilled` 則列出仍被填寫的唯讀欄位。

## 檔案庫 {#file-library}

具版本歷史的持久性檔案儲存。

| Method | Path | 說明 |
|--------|------|-------------|
| `POST` | `/api/v1/upload` | 將檔案上傳至工作區（暫時處理） |
| `POST` | `/api/v1/files/upload` | 將檔案上傳至持久性檔案庫 |
| `POST` | `/api/v1/files/save-result` | 將工具處理結果另存為新的檔案版本 |
| `GET` | `/api/v1/files` | 列出已儲存的檔案（分頁，可搜尋） |
| `GET` | `/api/v1/files/:id` | 取得檔案中繼資料 + 版本鏈 |
| `GET` | `/api/v1/files/:id/download` | 下載檔案 |
| `GET` | `/api/v1/files/:id/thumbnail` | 取得 300px JPEG 縮圖 |
| `DELETE` | `/api/v1/files` | 批次刪除檔案及其版本鏈（主體：`{ ids: [...] }`） |
| `POST` | `/api/v1/files/download` | 將多個檔案下載為一個 ZIP（主體：`{ ids: [...] }`） |
| `POST` | `/api/v1/files/restore` | 在刪除後一小時內還原已刪除的檔案及其版本鏈（主體：`{ ids: [...] }`） |
| `POST` | `/api/v1/fetch-urls` | 將遠端 URL 抓取進工作區，用於以 URL 為基礎的匯入 |
| `POST` | `/api/v1/preview` | 產生瀏覽器相容的 WebP 預覽（適用於 HEIC/HEIF/RAW 格式） |
| `GET` | `/api/v1/files/:id/preview` | 為已儲存的 PDF、Office 文件、影片或音訊檔串流已快取或已產生的瀏覽器相容預覽 |
| `POST` | `/api/v1/preview/generate` | 為已上傳的媒體檔即時產生 MP4 或 MP3 預覽，而不需先儲存 |
| `GET` | `/api/v1/download/:jobId/:filename` | 從工作區下載已處理的檔案 |

若要將工具結果自動儲存至檔案庫，請將 `fileId` 作為 multipart 表單欄位傳入，參照現有的檔案庫檔案。處理結果會另存為新版本。

## 成果分享 {#result-sharing}

完成的工具成果可以透過公開連結分享。連結會開啟 `/s/<token>` 頁面，該頁面沒有應用程式外殼，也不需要帳號：URL 中的權杖就是唯一憑證。權杖是 43 個字元的 base64url 值，建立時只回傳一次，並以 SHA-256 摘要儲存，因此讀取資料庫也無法重播連結。

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `POST` | `/api/v1/result-shares` | Auth | 為使用者擁有的一個已完成輸出建立連結。內容為 `{jobId,filename,expiresIn,password?}`；`201` 回傳 `{id,token,path,expiresAt,passwordProtected,clamped}` |
| `DELETE` | `/api/v1/result-shares/:id` | Auth | 撤銷連結。撤銷後立即停止解析 |
| `GET` | `/api/v1/shares/:token` | Public | 解析中繼資料，或在解鎖前只回傳 `{requiresPassword,expiresAt}` |
| `POST` | `/api/v1/shares/:token/unlock` | Public | 檢查密碼並設定一小時的瀏覽器授權 |
| `GET` | `/api/v1/shares/:token/content` | Public | 串流預覽用的位元組。點陣影像內嵌顯示，其他類型一律作為附件 |
| `GET` | `/api/v1/shares/:token/download` | Public | 以附件串流位元組 |

`expiresIn` 可以是 `1h`、`24h` 或 `7d`。到期時間不會超過成果的保留期限，`clamped: true` 表示期限已被縮短。選填密碼長度為 4 到 128 個字元。連續五次輸入錯誤會將連結鎖定十五分鐘，並以 `Retry-After` 回傳 `429`；密碼正確時會設定一小時授權，並以連結到期時間為上限。

當作業、輸出或剩餘保留期限不存在時，建立連結會回傳 `404`；分享功能停用時則回傳 `403`。後者發生在每位訪客都是同一個受限匿名使用者的執行個體（#778），以及選用驗證的執行個體在有人登入之前（#132）。未知、已撤銷、已過期與位元組已清除的連結一律回傳 `404`，不會用其他狀態碼洩漏權杖是否存在。受密碼保護的連結在 `unlock` 成功前，內容與下載路由會回傳 `401`。`unlock` 對錯誤密碼回傳 `401`，對格式錯誤的內容回傳 `400`，對失效連結回傳 `404`。撤銷時，缺少或不屬於自己的連結回傳 `404`。

中繼資料、內容與下載路由會送出 `Cache-Control: private, no-store`、`Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff` 與 `X-Robots-Tag: noindex, nofollow`。`/s/<token>` 頁面也會設定 `robots` 與 `referrer` meta 標籤。這些路由沒有設定個別速率限制，因此適用全域限制器。


## API Key 管理 {#api-key-management}

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `POST` | `/api/v1/api-keys` | Auth | 產生新 key，僅顯示一次 |
| `GET` | `/api/v1/api-keys` | Auth | 列出 key（name、id、lastUsedAt，非原始 key） |
| `DELETE` | `/api/v1/api-keys/:id` | Auth | 刪除 key |

## 團隊 {#teams}

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/teams` | Admin（`teams:manage`） | 列出團隊 |
| `POST` | `/api/v1/teams` | Admin（`teams:manage`） | 建立團隊 |
| `PUT` | `/api/v1/teams/:id` | Admin（`teams:manage`） | 更新團隊（至少需要一個欄位） |
| `DELETE` | `/api/v1/teams/:id` | Admin（`teams:manage`） | 刪除團隊（無法刪除預設團隊或含成員的團隊） |

## 設定 {#settings}

執行階段設定僅使用一組封閉的已識別 key。讀取需要 `settings:read`，寫入需要 `settings:write`；安全性和合規性 key 還分別需要 `security:manage` 或 `compliance:manage`。機密設定需要完整管理員權限，而由專用端點管理的憑證與狀態在此處為唯讀。系統會先驗證整批更新，再寫入任何值。

| Method | Path | 說明 |
|--------|------|-------------|
| `GET` | `/api/v1/settings` | 取得所有設定 |
| `PUT` | `/api/v1/settings` | 批次更新設定（帶有鍵值對的 JSON 主體） |
| `GET` | `/api/v1/settings/:key` | 依 key 取得特定設定 |

代表性 key 包括：`disabledTools`（工具 ID 的 JSON 陣列）、`enableExperimentalTools`（布林值）、`loginAttemptLimit`（安全性政策），以及 `auditRetentionDays`（合規性政策）。未知的 key 會遭到拒絕。

## 偏好設定 {#preferences}

各使用者的偏好設定與執行個體設定分開。任何已驗證使用者都可讀取並更新自己的偏好設定對應表。

| Method | Path | 說明 |
|--------|------|-------------|
| `GET` | `/api/v1/preferences` | 以 `{ "preferences": { ... } }` 取得目前使用者的偏好設定 |
| `PUT` | `/api/v1/preferences` | 為目前使用者新增或更新一個以上的偏好設定 key |

## 儲存的工具預設 {#saved-tool-presets}

預設是某個工具的一組具名設定物件，範圍比照檔案庫：使用者可以查看並修改自己的資料列，而 `files:all` 可以觸及所有擁有者。工具頁面會儲存目前的設定，並載入回同一個表單，因此 `settings` 就是工具請求所接受的 JSON 物件。大小上限為 16 KB。

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/tool-presets?toolId=<id>` | Auth | 列出使用者對某個工具的預設，最新的在前 |
| `POST` | `/api/v1/tool-presets` | Auth | 儲存 `{toolId,name,settings}`，以 `201` 回傳 `{preset}` |
| `PATCH` | `/api/v1/tool-presets/:id` | Auth | 重新命名預設、取代其設定，或兩者都做 |
| `DELETE` | `/api/v1/tool-presets/:id` | Auth | 刪除預設並回傳 `{ok:true}` |

名稱依使用者與工具各自唯一；重複時回傳 `409` 與 `CONFLICT`。缺少、屬於他人或已刪除的預設一律回傳 `404` 與 `NOT_FOUND`，不會是 `403`。驗證會以 `400` 與 `VALIDATION_ERROR` 拒絕未知的工具 ID、空白或超過 80 個字元的名稱，以及非物件或超過 16 KB 的設定內容。這些路由使用全域限制器，沒有設定個別路由的限制。


## 角色 {#roles}

具細緻權限的自訂角色管理。

角色的建立與修改受權限包含規則約束：所提議或目前的角色在層級上不得高於操作者、不得超出操作者的有效權限，也不得擴大操作者的工具範圍。API 金鑰的權限範圍也會參與此檢查。刪除自訂角色還需要具備為其成員指派內建後備角色 `user` 的權限。

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/roles` | Admin（`audit:read`） | 列出所有角色及其使用者數 |
| `POST` | `/api/v1/roles` | Admin（`security:manage`） | 建立自訂角色（`name`、`description`、`permissions`） |
| `PUT` | `/api/v1/roles/:id` | Admin（`security:manage`） | 更新自訂角色（無法修改內建角色） |
| `DELETE` | `/api/v1/roles/:id` | Admin（`security:manage`） | 刪除自訂角色（無法刪除內建角色；受影響的使用者會還原為 `user` 角色） |

可用權限（17 項）：`tools:use`、`files:own`、`files:all`、`apikeys:own`、`apikeys:all`、`pipelines:own`、`pipelines:all`、`settings:read`、`settings:write`、`users:manage`、`teams:manage`、`features:manage`、`system:health`、`audit:read`、`compliance:manage`、`webhooks:manage`、`security:manage`。

## 稽核日誌 {#audit-log}

僅限管理員的端點，用於檢視與安全相關的動作。

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/audit-log` | Admin（`audit:read`） | 分頁的稽核日誌，含選用篩選條件 |

查詢參數：

| 參數 | 說明 |
|-----------|-------------|
| `page` | 頁碼（預設：1） |
| `limit` | 每頁項目數（預設：50，上限：100） |
| `action` | 依動作類型篩選（例如 `ROLE_CREATED`、`ROLE_DELETED`） |
| `ip` | 依來源 IP 位址篩選 |
| `from` | 篩選此 ISO 8601 日期之後的項目 |
| `to` | 篩選此 ISO 8601 日期之前的項目 |

## 分析 {#analytics}

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/config/analytics` | Public | 取得有效的分析設定（PostHog key、Sentry DSN、取樣率）。當分析關閉時（無論來自編譯時的烘焙或執行個體的 `analyticsEnabled` 設定），key、DSN 與執行個體 ID 皆為空白。 |
| `POST` | `/api/v1/feedback` | Auth | 將明確的使用者意見回饋提交至設定的 PostHog 專案，作為 `feedback_submitted`。此路由遵守分析開關、對提交做速率限制，除非 `contactOk` 為 true 否則移除聯絡欄位，且永不接受檔案內容、檔名、上傳路徑或原始的私密錯誤文字。當分析停用時，回傳 `{ "ok": true, "accepted": false }`。 |
| `PUT` | `/api/v1/settings` | Admin（`settings:write`） | 設定整個執行個體的退出。送出 JSON 主體 `{ "analyticsEnabled": "false" }` 為所有人關閉分析，或 `"true"` 重新開啟。 |

## 功能 / AI Bundle {#features-ai-bundles}

管理 AI 功能 bundle（在 Docker 環境中安裝／解除安裝 AI 模型套件）。從自訂自動化流程啟用工具時，建議使用工具層級的安裝端點：某些 AI 工具需要一個以上的共用 bundle，而此端點會略過已安裝的 bundle，只將缺少的排入佇列。

OCR 是可選增強功能而不是硬依賴項。 其 `fast` Tesseract 層無需包裝即可運作； `POST /api/v1/admin/features/ocr/install` 安裝簽名的 RapidOCR 打包 `balanced` 和 `best` 在 Linux  amd64 或者 arm64。 準確的 OCR 運行時在僅 CPU 和 NVIDIA 主機上使用 CPU，並且需要至少 4 GiB 的有效記憶體（配置的容器 cgroup 限制，否則主機記憶體）。 SnapOtter 報告 `requiredMemoryBytes`、`effectiveMemoryBytes` 和 `insufficient-memory` 相容性原因，並在下載前拒絕不相容的安裝。 此記憶體需求不適用於 `fast`。 該包大約需要下載 208-234 MiB 和安裝 409-488 MiB，具體取決於目標； 簽章索引綁定安裝期間強制執行的確切大小。

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/features` | Auth | 列出所有功能 bundle 及其安裝狀態 |
| `POST` | `/api/v1/admin/features/:bundleId/install` | Admin（`features:manage`） | 安裝功能 bundle（非同步，回傳 `jobId` 以追蹤進度） |
| `POST` | `/api/v1/admin/tools/:toolId/features/install` | Admin（`features:manage`） | 安裝某工具所需的每個 bundle；回傳各 bundle 的已排入佇列／已略過狀態 |
| `POST` | `/api/v1/admin/features/:bundleId/uninstall` | Admin（`features:manage`） | 解除安裝功能 bundle 並清除模型檔案 |
| `GET` | `/api/v1/admin/features/disk-usage` | Admin（`features:manage`） | 取得 AI 模型的總磁碟使用量 |
| `POST` | `/api/v1/admin/features/import` | 管理員 (`features:manage`) | 匯入舊版 AI 套裝 (`file`) 或已簽署的離線 OCR 版本（`index` 加 `archive`） |

氣隙 OCR 導入必須包含版本的簽章 `ocr-runtime-index.json` 和相符的平台存檔。 SnapOtter 應用與線上安裝相同的 Ed25519 簽章、工件雜湊、相容性、擷取和冒煙測試檢查：

```bash
curl -X POST http://localhost:1349/api/v1/admin/features/import \
  -H "Authorization: Bearer <admin-token>" \
  -F "index=@ocr-runtime-index.json" \
  -F "archive=@ocr-linux-amd64-cpu-py312.tar.gz"
```

在 arm64 上使用 `linux-arm64-cpu-py312` 檔案。另一個目標的簽名工件被拒絕而不是安裝。

## 管理操作 {#admin-operations}

用於可觀測性、支援、使用量報告與備份狀態的維運端點。

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/admin/log-level` | Admin（`settings:write`） | 讀取目前執行時的日誌層級 |
| `POST` | `/api/v1/admin/log-level` | Admin（`settings:write`） | 變更執行時的日誌層級（`fatal`、`error`、`warn`、`info`、`debug`、`trace` 或 `silent`） |
| `GET` | `/api/v1/metrics` | Admin（`system:health`） | 文字格式的 Prometheus metrics |
| `GET` | `/api/v1/admin/support-bundle` | Admin（`system:health`） | 下載已遮蔽的診斷支援 bundle ZIP |
| `GET` | `/api/v1/admin/usage` | Admin（`audit:read`） | 使用量儀表板資料，含選用的 `days` 查詢參數 |
| `GET` | `/api/v1/admin/backup-status` | Admin（`system:health`） | 讀取最近一次備份的中繼資料與新鮮度狀態 |
| `POST` | `/api/v1/admin/backup-status` | Admin（`system:health`） | 記錄一次已完成的備份（`type`、選用 `sizeBytes`、選用 `notes`） |

## 企業 API {#enterprise-apis}

這些路由受其相關企業功能的授權控管。它們仍需要所列的 SnapOtter 權限。

**擁有完整權限的內建管理員**是指已驗證的主體具有 `admin` 角色以及完整的有效管理員權限集。若 API 金鑰的權限範圍缺少任何管理員權限，則不符合此要求。

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/enterprise/audit/export` | Admin（`audit:read`） | 以 JSON 或 CSV 匯出稽核項目，可加篩選 |
| `GET` | `/api/v1/enterprise/config/export` | 擁有完整權限的內建管理員 | 匯出已遮蔽的執行個體設定、自訂角色與團隊 |
| `POST` | `/api/v1/enterprise/config/import` | 擁有完整權限的內建管理員 | 匯入設定，可選乾跑 |
| `GET` | `/api/v1/enterprise/ip-allowlist` | Admin（`security:manage`） | 讀取已設定的 CIDR 允許清單 |
| `PUT` | `/api/v1/enterprise/ip-allowlist` | Admin（`security:manage`） | 更新 CIDR 允許清單，並防止自我鎖定 |
| `GET` | `/api/v1/enterprise/legal-hold` | Admin（`compliance:manage`） | 列出使用者與團隊的法律保留 |
| `PUT` | `/api/v1/enterprise/legal-hold` | Admin（`compliance:manage`） | 對使用者或團隊套用或解除法律保留 |
| `POST` | `/api/v1/enterprise/scim/token` | 擁有完整權限的內建管理員 | 產生 SCIM bearer token，僅回傳一次 |
| `DELETE` | `/api/v1/enterprise/scim/token` | 擁有完整權限的內建管理員 | 撤銷目前的 SCIM bearer token |
| `GET` | `/api/v1/enterprise/siem/config` | Admin（`webhooks:manage`） | 讀取 SIEM 轉發設定 |
| `PUT` | `/api/v1/enterprise/siem/config` | Admin（`webhooks:manage`） | 更新 SIEM 轉發設定 |
| `GET` | `/api/v1/enterprise/webhooks` | Admin（`webhooks:manage`） | 列出 webhook 目的地 |
| `POST` | `/api/v1/enterprise/webhooks` | Admin（`webhooks:manage`） | 建立 webhook 目的地 |
| `PUT` | `/api/v1/enterprise/webhooks/:index` | Admin（`webhooks:manage`） | 更新 webhook 目的地 |
| `DELETE` | `/api/v1/enterprise/webhooks/:index` | Admin（`webhooks:manage`） | 刪除 webhook 目的地 |
| `POST` | `/api/v1/enterprise/webhooks/:index/test` | Admin（`webhooks:manage`） | 送出測試 webhook 酬載 |
| `POST` | `/api/v1/enterprise/users/:id/export` | Admin（`compliance:manage`） | 啟動 GDPR 使用者匯出工作 |
| `GET` | `/api/v1/enterprise/users/:id/export/:jobId` | Admin（`compliance:manage`） | 讀取 GDPR 匯出狀態與下載 URL |
| `DELETE` | `/api/v1/enterprise/users/:id/purge` | Admin（`compliance:manage`；目標權限） | 確認後永久清除某使用者的資料 |
| `DELETE` | `/api/v1/enterprise/teams/:id/purge` | Admin（`compliance:manage`；所有成員權限） | 確認後永久清除某團隊的資料 |
| `GET` | `/api/v1/admin/version` | Admin（`system:health`） | 讀取 app、build、Node 與 schema 版本中繼資料 |
| `GET` | `/api/v1/admin/migrations/pending` | Admin（`system:health`） | 比較封裝的遷移與已套用的遷移 |
| `GET` | `/api/v1/admin/upgrade-check` | Admin（`system:health`） | 執行升級就緒性檢查 |

### SCIM 2.0 {#scim-2-0}

SCIM 探索端點為公開。使用者與群組端點需要上方產生的 SCIM bearer token。舊版無版本號的 token 無效，必須由擁有完整權限的內建管理員重新核發為 `so_scim_v2_...` token。

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/scim/v2/ServiceProviderConfig` | Public | SCIM 伺服器能力 |
| `GET` | `/api/v1/scim/v2/Schemas` | Public | SCIM schema 探索 |
| `GET` | `/api/v1/scim/v2/ResourceTypes` | Public | SCIM 資源類型探索 |
| `GET` | `/api/v1/scim/v2/Users` | SCIM token | 列出使用者，可加選用的 SCIM 篩選 |
| `POST` | `/api/v1/scim/v2/Users` | SCIM token | 建立使用者 |
| `GET` | `/api/v1/scim/v2/Users/:id` | SCIM token | 取得使用者 |
| `PUT` | `/api/v1/scim/v2/Users/:id` | SCIM token | 取代使用者 |
| `DELETE` | `/api/v1/scim/v2/Users/:id` | SCIM token | 軟性停用使用者 |
| `GET` | `/api/v1/scim/v2/Groups` | SCIM token | 以 SCIM 群組列出團隊 |
| `POST` | `/api/v1/scim/v2/Groups` | SCIM token | 建立團隊 |
| `GET` | `/api/v1/scim/v2/Groups/:id` | SCIM token | 取得團隊 |
| `PUT` | `/api/v1/scim/v2/Groups/:id` | SCIM token | 取代團隊與群組成員資格 |
| `DELETE` | `/api/v1/scim/v2/Groups/:id` | SCIM token | 刪除團隊 |

## 迷因範本 {#meme-templates}

支援迷因產生器工具的 API。

| Method | Path | 存取權限 | 說明 |
|--------|------|--------|-------------|
| `GET` | `/api/v1/meme-templates` | Auth | 列出所有可用的迷因範本及文字方塊位置 |
| `GET` | `/api/v1/meme-templates/full/:filename` | Auth | 提供全尺寸範本圖片 |
| `GET` | `/api/v1/meme-templates/thumbs/:filename` | Auth | 提供範本縮圖 |
| `GET` | `/api/v1/meme-templates/fonts/:filename` | Auth | 提供迷因文字繪製所用的字型檔 |

## 錯誤回應 {#error-responses}

所有錯誤都回傳 JSON：

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

| 狀態 | 意義 |
|--------|---------|
| 400 | 無效請求／驗證失敗 |
| 401 | 未驗證 |
| 403 | 權限不足 |
| 404 | 找不到資源 |
| 413 | 檔案太大（見 `MAX_UPLOAD_SIZE_MB`） |
| 422 | 通過驗證後處理失敗 |
| 429 | 受速率限制（見 `RATE_LIMIT_PER_MIN`） |
| 409 | 未安裝所需的 AI 功能 bundle（`FEATURE_NOT_INSTALLED`） |
| 500 | 內部伺服器錯誤 |
| 503 | 伺服器無法儲存上傳內容或結果，或無法執行所需的引擎。`code` 指出是哪一種情況。儲存故障是下列之一：`workspace-cap`（上傳內容放不進剩餘的工作區儲存空間）、`disk-free-floor`（磁碟可用空間低於下限）、`storage-full`、`storage-not-writable`、`storage-write-failed` 或 `storage-unavailable`（無法連線到本機檔案系統或 S3 服務）。`ENGINE_UNAVAILABLE` 表示解碼器、ffprobe 或 qpdf 無法執行。請稍後再試。儲存故障會在釋出空間或儲存服務恢復後消失；`ENGINE_UNAVAILABLE` 會在管理員修復或重新安裝引擎後消失。 |
