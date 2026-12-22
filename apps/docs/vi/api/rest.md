---
description: "Tài liệu tham khảo REST API đầy đủ. Endpoint công cụ, xử lý hàng loạt, pipeline, thư viện tệp, xác thực, nhóm và các thao tác quản trị."
i18n_source_hash: 2be5240e2303
i18n_provenance: human
i18n_output_hash: fc3580e60d11
i18n_hash_version: 2
---

# Tài liệu tham khảo REST API {#rest-api-reference}

Tài liệu API tương tác kèm ví dụ request/response có sẵn tại [http://localhost:1349/api/docs](http://localhost:1349/api/docs).

Đặc tả có thể đọc bằng máy:
- `/api/v1/openapi.yaml` - đặc tả OpenAPI 3.1
- `/llms.txt` - bản tóm tắt thân thiện với LLM
- `/llms-full.txt` - tài liệu đầy đủ thân thiện với LLM

## Giới hạn tần suất {#rate-limits}

Mọi thao tác đều đi qua bộ giới hạn tần suất toàn cục, nên bất kỳ endpoint nào cũng có thể trả về `429` khi máy khách vượt quá cửa sổ của mình, kể cả khi thao tác không đặt giới hạn riêng. Các thao tác có giới hạn riêng cũng liệt kê `429` trong phản hồi. Tiêu đề `Retry-After` cho biết khi nào nên thử lại.

## Xác thực {#authentication}

Mọi endpoint đều yêu cầu xác thực trừ khi `AUTH_ENABLED=false`.

### Token phiên {#session-token}

Trên bản cài đặt mới, tài khoản mặc định `admin` phải đổi mật khẩu trước thì lệnh gọi công cụ bên dưới mới hoạt động. Xem [Đăng nhập lần đầu](#first-login).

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

Phiên hết hạn sau 7 ngày (có thể cấu hình qua `SESSION_DURATION_HOURS`).

### Đăng nhập lần đầu {#first-login}

Cho đến khi tài khoản mặc định `admin` đổi mật khẩu, token phiên của nó nhận `403` với mã lỗi `MUST_CHANGE_PASSWORD` từ hầu hết endpoint, kể cả lệnh gọi công cụ và việc tạo khóa API. Điều này cũng áp dụng cho mọi tài khoản có mật khẩu đã bị quản trị viên đặt lại. Phản hồi đăng nhập đánh dấu điều này bằng `user.mustChangePassword: true`. Đổi mật khẩu bằng token phiên nhận được khi đăng nhập:

```bash
curl -X POST http://localhost:1349/api/auth/change-password \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"admin","newPassword":"<new-password>"}'
```

Phiên đã gửi yêu cầu vẫn còn hiệu lực. Mọi phiên khác của tài khoản bị đăng xuất và tất cả khóa API của tài khoản bị thu hồi. Đặt `SKIP_MUST_CHANGE_PASSWORD=true` sẽ tắt yêu cầu này; nó dành cho CI và môi trường phát triển.

### Khóa API {#api-keys}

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

Khóa có tiền tố `si_` và được lưu dưới dạng hash scrypt - khóa thô chỉ hiển thị một lần và không bao giờ lấy lại được nữa.

### Endpoint xác thực {#auth-endpoints}

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `POST` | `/api/auth/login` | Công khai | Đăng nhập, lấy token phiên |
| `POST` | `/api/auth/logout` | Xác thực | Hủy phiên hiện tại |
| `GET` | `/api/auth/session` | Xác thực | Xác thực phiên hiện tại |
| `POST` | `/api/auth/change-password` | Xác thực | Đổi mật khẩu của chính mình (vô hiệu hóa mọi phiên khác + khóa API) |
| `GET` | `/api/auth/users` | Admin | Liệt kê tất cả người dùng |
| `POST` | `/api/auth/register` | Admin (`users:manage`; thẩm quyền với vai trò đề xuất) | Tạo người dùng mới |
| `PUT` | `/api/auth/users/:id` | Admin (`users:manage`; thẩm quyền với mục tiêu) | Cập nhật vai trò hoặc nhóm của người dùng |
| `POST` | `/api/auth/users/:id/reset-password` | Admin (`users:manage`; thẩm quyền với mục tiêu) | Đặt lại mật khẩu của người dùng |
| `DELETE` | `/api/auth/users/:id` | Admin (`users:manage`; thẩm quyền với mục tiêu) | Xóa một người dùng |
| `GET` | `/api/v1/config/auth` | Công khai | Kiểm tra xác thực có được bật hay không và những phương thức SSO nào được cung cấp |
| `POST` | `/api/auth/mfa/enroll` | Xác thực | Bắt đầu đăng ký TOTP MFA. Yêu cầu tính năng enterprise `mfa` |
| `POST` | `/api/auth/mfa/verify` | Xác thực | Xác nhận đăng ký MFA bằng mã TOTP |
| `POST` | `/api/auth/mfa/complete` | Công khai | Hoàn tất thử thách đăng nhập MFA đang chờ |
| `POST` | `/api/auth/mfa/disable` | Xác thực | Tắt MFA cho người dùng hiện tại |
| `POST` | `/api/auth/users/:id/mfa/reset` | Admin (`users:manage`; thẩm quyền với mục tiêu) | Đặt lại MFA cho một người dùng |
| `GET` | `/api/auth/oidc/login` | Công khai | Bắt đầu đăng nhập OIDC khi OIDC được bật |
| `GET` | `/api/auth/oidc/callback` | Công khai | Callback ủy quyền OIDC |
| `GET` | `/api/auth/saml/metadata` | Công khai | XML metadata SAML SP khi SAML được bật |
| `GET` | `/api/auth/saml/login` | Công khai | Bắt đầu đăng nhập SAML |
| `POST` | `/api/auth/saml/callback` | Công khai | Dịch vụ tiêu thụ khẳng định SAML |

Khi MFA được bật cho một người dùng, `POST /api/auth/login` trả về `{"requiresMfa":true,"mfaToken":"..."}` thay vì token phiên. Gửi `mfaToken` đó cùng mã TOTP hoặc mã khôi phục tới `/api/auth/mfa/complete`.

`GET /api/v1/config/auth` returns `authEnabled`, `authMode`, `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled`, `toolPresetsEnabled` and `ssoEnforced` on every instance. `authMode` is `required`, `optional`, `disabled` or `sso`, and `breakGlassActive` reports whether an SSO-only instance has its time-limited local recovery window open. `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled` and `toolPresetsEnabled` are false on a no-login instance whose restricted anonymous role withholds the shared file library, saved pipelines, API keys, job history and cancellation, or tool presets. `authOptional` is true when the app stays open without a login and still shows a sign-in entry. OIDC adds `oidcEnabled`, `oidcProviderName` (null when unset) and `oidcLoginUrl` only when OIDC is enabled. SAML adds `samlEnabled`, `samlProviderName` and `samlLoginUrl` only when SAML is enabled and licensed. `defaultCredentialsActive` is present only when authentication is enabled. When authentication is disabled, or when it is optional and nobody has signed in, `anonymousRole` and `anonymousPermissions` describe the synthetic user. `ssoEnforced` stays false unless the instance is licensed for SSO enforcement.

### Quyền hạn {#permissions}

| Quyền hạn | Admin | User |
|-----------|:-----:|:----:|
| Dùng công cụ | ✓ | ✓ |
| Tệp/pipeline/khóa API của riêng mình | ✓ | ✓ |
| Xem tệp/pipeline/khóa của mọi người dùng | ✓ | - |
| Ghi cài đặt | ✓ | - |
| Quản lý người dùng & nhóm | ✓ | - |
| Quản lý thương hiệu | ✓ | - |

## Kiểm tra tình trạng {#health-check}

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `GET` | `/api/v1/health` | Công khai | Kiểm tra tình trạng cơ bản. Trả về `{"status":"healthy","version":"..."}` với 200, hoặc `{"status":"unhealthy"}` với 503 nếu không kết nối được cơ sở dữ liệu. |
| `GET` | `/api/v1/readyz` | Công khai | Kiểm tra sẵn sàng. Kiểm tra PostgreSQL, Redis, dung lượng đĩa và S3 khi được cấu hình. Trả về 503 khi instance không nên nhận lưu lượng. |
| `GET` | `/api/v1/admin/health` | Admin (`system:health`) | Chẩn đoán chi tiết bao gồm thời gian hoạt động, chế độ lưu trữ, trạng thái cơ sở dữ liệu, trạng thái hàng đợi và khả năng dùng GPU. |

## Sử dụng công cụ {#using-tools}

Mọi công cụ đều theo cùng một mẫu:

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

`<section>` là một trong `image`, `video`, `audio`, `pdf`, hoặc `files`.

- Tải lên là `multipart/form-data`.
- `settings` là một chuỗi JSON chứa các tùy chọn riêng của công cụ.
- `clientJobId` là một trường form tùy chọn để đối chiếu tiến trình do bên gọi cung cấp.
- `fileId` là một trường form tùy chọn tham chiếu đến một mục có sẵn trong thư viện tệp. Khi có mặt, đầu ra đã xử lý được lưu thành phiên bản mới và response bao gồm `savedFileId`.
- **Công cụ nhanh** thường trả về 200 JSON: `{"jobId":"...","downloadUrl":"/api/v1/download/<jobId>/<filename>","originalSize":1234,"processedSize":567}`. Tải tệp đã xử lý từ `downloadUrl`.
- **Bất kỳ công cụ nào được xếp hàng** có thể trả về 202 JSON nếu chạy lâu hoặc vượt quá khung chờ đồng bộ: `{"jobId":"...","async":true,"statusUrl":"/api/v1/jobs/<jobId>","progressUrl":"/api/v1/jobs/<jobId>/progress"}`. Header `Location` mang cùng `statusUrl` đó. Kết nối SSE để theo dõi tiến trình, hoặc thăm dò [Trạng thái tác vụ](#job-status), rồi tải xuống khi hoàn tất (xem [Theo dõi tiến trình](#progress-tracking)).
- **Route hàng loạt** trả về một kho lưu trữ ZIP được stream trực tiếp (kèm header `X-Job-Id`) cho các công cụ được đăng ký trong registry hàng loạt tổng quát.

## Tham khảo công cụ {#tools-reference}

### Cấu hình chuyển đổi sẵn {#conversion-presets}

Danh mục dùng chung bao gồm 121 endpoint cấu hình chuyển đổi chuyên biệt như `jpg-to-png`, `mov-to-mp4`, `m4a-to-mp3`, `pdf-to-jpg`, và `excel-to-csv`. Cấu hình sẵn là các route công cụ hạng nhất:

`POST /api/v1/tools/<section>/<presetId>`

Mỗi cấu hình sẵn khóa định dạng đầu ra và ủy thác cho một công cụ nền tảng như `convert`, `convert-video`, `extract-audio`, `convert-audio`, `image-to-pdf`, `pdf-to-image`, `svg-to-raster`, hoặc `convert-spreadsheet`. Xem [Cấu hình chuyển đổi sẵn](/vi/tools/conversion-presets) để biết bảng route đầy đủ và các cài đặt tùy chọn.

Các preset nén hoạt động theo cách tương tự. `compress-image-to-20kb`, `compress-image-to-50kb`, `compress-image-to-100kb`, `compress-image-to-200kb` và `compress-image-to-500kb` chạy `compress`; `compress-pdf-to-100kb`, `compress-pdf-to-200kb`, `compress-pdf-to-500kb`, `compress-pdf-to-1mb` và `compress-pdf-to-2mb` chạy `compress-pdf`. Mỗi preset cố định `mode` là `targetSize` và `targetSizeKb` là dung lượng ghi trong tên của nó. Năm đường dẫn `compress-image-to-*kb` đã bị đánh dấu lỗi thời nhưng vẫn hoạt động. Hãy gọi `compress` với `{"mode":"targetSize","targetSizeKb":N}` thay thế.

### Cơ bản {#essentials}

| ID công cụ | Tên | Cài đặt chính |
|---------|------|-------------|
| `resize` | Đổi kích thước | `width`, `height` (pixel, hoặc kích thước vật lý khi `unit` là `cm`/`mm`/`in`), `unit` (`px`/`cm`/`mm`/`in`), `dpi` (1-2400, mặc định 300), `fit` (cover/contain/fill/inside/outside), `percentage`, `withoutEnlargement`, `preset` (23 ID canvas mạng xã hội), `background` (màu đệm hex cho contain) |
| `crop` | Cắt | `left`, `top`, `width`, `height`, `unit` (px/percent) |
| `document-scanner` | Quét tài liệu | `corners` (percent), `mode` (color/grayscale/black-white), `maxDimension` |
| `rotate` | Xoay & Lật | `angle`, `horizontal` (bool), `vertical` (bool), `transparent` (bool; chỉ PNG/WebP/AVIF/TIFF/JXL, JPEG/GIF vẫn đen) |
| `convert` | Chuyển đổi | `format` (jpg/png/webp/avif/tiff/gif/heic/heif), `quality` |
| `compress` | Nén | `mode` (quality/targetSize), `quality` (1–100), `targetSizeKb` |
| `signature-for-forms` | Chữ ký cho biểu mẫu | `width`, `height`, `background` (white/transparent), `format` (png/jpeg), `maxSizeKb`, `threshold` (1-254) |

### Tối ưu hóa {#optimization}

| ID công cụ | Tên | Cài đặt chính |
|---------|------|-------------|
| `optimize-for-web` | Tối ưu cho Web | `format` (webp/jpeg/avif/png), `quality`, `maxWidth`, `maxHeight`, `progressive`, `stripMetadata` |
| `optimize-svg` | Tối ưu SVG | `precision` (0-8), `multipass` (bool), `removeMetadata` (bool), `pretty` (bool) |
| `strip-metadata` | Xóa Metadata | - |
| `edit-metadata` | Sửa Metadata | `title`, `description`, `author`, `copyright`, `keywords`, `gps` (lat/lon), `dateTime` |
| `image-dpi` | Đặt DPI cho ảnh | `dpi` (1-2400, cài sẵn 72/96/150/300/600), `mode` (metadataOnly/resample) |
| `bulk-rename` | Đổi tên hàng loạt | `pattern` (hỗ trợ `{n}`, `{date}`, `{original}`), `startIndex`, `padding` |
| `image-to-pdf` | Ảnh sang PDF | `pageSize` (A4/Letter/...), `orientation`, `margin`, `targetSize` ({value, unit}) |
| `favicon` | Trình tạo Favicon | `padding`, `backgroundColor`, `borderRadius` - tạo mọi kích thước tiêu chuẩn |

### Điều chỉnh {#adjustments}

| ID công cụ | Tên | Cài đặt chính |
|---------|------|-------------|
| `adjust-colors` | Điều chỉnh màu | `brightness`, `contrast`, `exposure`, `saturation`, `temperature`, `tint`, `hue`, `sharpness`, `red`, `green`, `blue`, `effect` (none/grayscale/sepia/invert) |
| `sharpening` | Làm sắc nét | `method` (adaptive/unsharp-mask/high-pass), `sigma`, `m1`, `m2`, `x1`, `y2`, `y3`, `amount`, `radius`, `threshold`, `strength`, `kernelSize` (3/5), `denoise` (off/light/medium/strong) |
| `replace-color` | Thay màu | `sourceColor`, `targetColor` (thay thế), `makeTransparent`, `tolerance` |
| `color-blindness` | Mô phỏng mù màu | `simulationType` (protanopia/deuteranopia/tritanopia/protanomaly/deuteranomaly/tritanomaly/achromatopsia/blueConeMonochromacy, mặc định "deuteranomaly") |
| `duotone` | Duotone | `shadow` (hex), `highlight` (hex), `intensity` (0-100) |
| `pixelate` | Làm mờ pixel | `blockSize` (2-128), `region` ({left, top, width, height} để làm mờ pixel một phần) |
| `vignette` | Vignette | `strength` (0.1-1), `color` (hex), `radius`, `softness`, `roundness`, `centerX`, `centerY` |

### Công cụ AI {#ai-tools}

Mọi công cụ AI đều chạy trên phần cứng của bạn: mặc định là CPU, hoặc NVIDIA CUDA khi có GPU NVIDIA được hỗ trợ. Tăng tốc iGPU của Intel/AMD qua VA-API, Quick Sync hoặc OpenCL hiện chưa được hỗ trợ cho suy luận AI. Không cần internet.

| ID công cụ | Tên | Mô hình AI | Cài đặt chính |
|---------|------|---------|-------------|
| `remove-background` | Xóa nền | rembg (BiRefNet / U2-Net) | Giai đoạn 1: `model`, `edgeRefine` (0-3), `decontaminate`. Giai đoạn 2 (`/api/v1/tools/image/remove-background/effects`), `/batch` và pipeline: `backgroundType` (transparent/color/gradient/blur, cùng image trên `/effects`), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurEnabled`, `blurIntensity`, `shadowEnabled`, `shadowOpacity`, `outputFormat` (png/webp/avif) |
| `remove-gif-background` | Xóa nền GIF | rembg, từng khung hình | `model`, `outputFormat` (webp/gif/apng), `backgroundType` (transparent/color/gradient/blur/image), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurIntensity` (0-100), `shadowEnabled`, `shadowOpacity` (0-100), `edgeRefine` (0-3), `decontaminate` |
| `upscale` | Phóng to ảnh | RealESRGAN | `scale` (2/4), `model`, `faceEnhance`, `denoise`, `format`, `quality` |
| `erase-object` | Xóa vật thể | LaMa (ONNX) | Mặt nạ được gửi làm phần tệp thứ hai (tên trường `mask`), `format`, `quality` |
| `ocr` | OCR / Trích xuất văn bản | Tesseract (nhanh); RapidOCR + PP-OCR ONNX (cân bằng/tốt nhất) | `quality` (nhanh/cân bằng/tốt nhất), `language`, `enhance` |
| `blur-faces` | Làm mờ khuôn mặt / PII | MediaPipe | `blurRadius`, `sensitivity` |
| `smart-crop` | Cắt thông minh | MediaPipe + Sharp | `mode` (subject/face/trim), `strategy` (attention/entropy), `width`, `height`, `padding`, `facePreset` (closeup/head-shoulders/upper-body/half-body), `sensitivity`, `threshold`, `padToSquare`, `padColor`, `targetSize`, `quality` |
| `remove-text-watermark` | Xóa hình mờ văn bản | LaMa (ONNX) + Tesseract / RapidOCR | `regions`, `detect`, `sensitivity`, `padding`, `detector` (fast/balanced/best), `language`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `product-photo-finish` | Hoàn thiện ảnh sản phẩm | rembg (BiRefNet) + Sharp | `margin`, `liftStrength`, `backdrop` (keep/color), `backgroundColor`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `image-enhancement` | Nâng cao ảnh | Dựa trên phân tích | `mode` (auto/exposure/contrast/color/sharpness), `strength` |
| `enhance-faces` | Nâng cao khuôn mặt | GFPGAN / CodeFormer | `model` (gfpgan/codeformer), `strength`, `sensitivity`, `centerFace` |
| `colorize` | Tô màu bằng AI | DDColor | `intensity`, `model` |
| `alt-text` | AI Alt Text | Salesforce BLIP | `length` (short/medium/detailed), `style` (neutral/descriptive) |
| `noise-removal` | Khử nhiễu | Khử nhiễu phân tầng | `tier` (quick/balanced/quality/maximum), `strength`, `detailPreservation`, `colorNoise`, `format`, `quality` |
| `red-eye-removal` | Xóa mắt đỏ | Điểm mốc khuôn mặt + phân tích màu | `sensitivity`, `strength` |
| `restore-photo` | Phục hồi ảnh | Pipeline nhiều bước | `mode` (auto/light/heavy), `scratchRemoval`, `faceEnhancement`, `fidelity`, `denoise`, `denoiseStrength`, `colorize` |
| `passport-photo` | Ảnh hộ chiếu | Điểm mốc MediaPipe | Luồng hai giai đoạn. Phân tích dùng multipart `file`; tạo dùng JSON với `countryCode`, `bgColor`, `printLayout` (none/4x6/a4), điểm mốc, kích thước ảnh |
| `content-aware-resize` | Đổi kích thước nhận biết nội dung | Seam carving (caire) | `width`, `height`, `protectFaces`, `blurRadius`, `sobelThreshold`, `square` |
| `transparency-fixer` | Sửa độ trong suốt PNG | BiRefNet HR-matting | `defringe` (0-100), `outputFormat` (png/webp) |
| `background-replace` | Thay nền | rembg (BiRefNet) | `backgroundType` (color/gradient), `color` (hex), `gradientColor1`, `gradientColor2`, `gradientAngle`, `feather` (0-20), `format` (png/webp) |
| `blur-background` | Làm mờ nền | rembg (BiRefNet) | `intensity` (1-100), `feather` (0-20), `format` (png/webp) |
| `ai-canvas-expand` | Mở rộng khung vẽ bằng AI | LaMa (outpainting) | `extendTop`, `extendRight`, `extendBottom`, `extendLeft` (px), `tier` (fast/balanced/high), `format`, `quality` |

### Đóng dấu & Lớp phủ {#watermark-overlay}

| ID công cụ | Tên | Cài đặt chính |
|---------|------|-------------|
| `watermark-text` | Dấu chìm văn bản | `text`, `font`, `fontSize`, `color`, `opacity`, `position`, `rotation`, `tile` |
| `watermark-image` | Dấu chìm hình ảnh | `opacity`, `position`, `scale` - tệp thứ hai là dấu chìm |
| `text-overlay` | Lớp phủ văn bản | `text`, `font`, `fontSize`, `color`, `x`, `y`, `background`, `padding`, `borderRadius` |
| `compose` | Ghép ảnh | `x`, `y`, `opacity`, `blend` - tệp thứ hai được xếp lớp lên trên |
| `meme-generator` | Trình tạo Meme | `templateId`, `textLayout` (top-bottom/top-only/bottom-only/center/side-by-side), `textBoxes` ([{id, text}]), `fontFamily` (anton/arial-black/comic-sans/montserrat/bebas-neue/permanent-marker/roboto), `fontSize`, `textColor`, `strokeColor`, `textAlign`, `allCaps`. Hỗ trợ chế độ mẫu (thân JSON với `templateId`) hoặc chế độ ảnh tùy chỉnh (multipart kèm tệp). |
| `annotate` | Chú thích ảnh | `file` thứ hai dạng lớp phủ PNG trong suốt (tùy chọn) hoặc `annotations` khai báo (`arrow`, `rect`, `ellipse`, `line`, `text`, `blur`), `format` (auto/png/jpeg/webp/avif/tiff), `quality` (1-100) |

### Tiện ích {#utilities}

| ID công cụ | Tên | Cài đặt chính |
|---------|------|-------------|
| `info` | Thông tin ảnh | - (trả về width, height, format, size, channels, hasAlpha, DPI, EXIF) |
| `compare` | So sánh ảnh | `mode` (side-by-side/overlay/diff), `diffThreshold` - tệp thứ hai là đối tượng so sánh |
| `find-duplicates` | Tìm ảnh trùng | `threshold` (khoảng cách hash tri giác, mặc định 8) - đa tệp |
| `color-palette` | Bảng màu | `count` (số lượng màu chủ đạo), `format` (hex/rgb) |
| `qr-generate` | Trình tạo mã QR | `data`, `size`, `margin`, `colorDark`, `colorLight`, `errorCorrectionLevel`, `dotStyle`, `cornerStyle`, `logo` (tệp tùy chọn) |
| `barcode-read` | Đọc mã vạch | - (tự động phát hiện QR, EAN, Code128, DataMatrix, v.v.) |
| `image-to-base64` | Ảnh sang Base64 | `format` (data-uri/plain), `mimeType` |
| `html-to-image` | HTML sang ảnh | `url`, `format` (png/jpg/webp), `quality`, `fullPage`, `devicePreset` (desktop/tablet/mobile/custom), `viewportWidth`, `viewportHeight` |
| `histogram` | Biểu đồ tần suất | `scale` (linear/log) - trả về biểu đồ histogram RGB + thống kê từng kênh |
| `lqip-placeholder` | LQIP Placeholder | `width` (4-64), `blur`, `strategy` (blur/pixelate/solid), `format` (webp/png/jpeg), `quality` |
| `barcode-generate` | Trình tạo mã vạch | `text`, `type` (code128/ean13/upca/code39/itf14/datamatrix), `scale` (1-8), `includeText` (bool). Thân JSON, không tải tệp lên. |
| `aspect-ratio-calculator` | Máy tính tỷ lệ khung hình | `width`, `height`, `newWidth`, `newHeight`, `round` (bool). Thân JSON, không tải tệp lên; trả về giá trị còn thiếu. |

### Bố cục & Sắp xếp {#layout-composition}

| ID công cụ | Tên | Cài đặt chính |
|---------|------|-------------|
| `collage` | Ghép ảnh / Lưới | `template`, `gap`, `backgroundColor`, `borderRadius` - đa tệp |
| `stitch` | Ghép nối / Kết hợp | `direction` (horizontal/vertical/grid), `gap`, `backgroundColor`, `alignment` - đa tệp |
| `split` | Chia ảnh | `mode` (grid/rows/cols), `rows`, `cols`, `tileWidth`, `tileHeight` |
| `multi-photo-extract` | Tách ảnh | `backgroundTolerance` (1-255), `minArea` (0.1-50, percent of page), `maxPhotos` (1-50), `padding` (0-200 px), `outputFormat` (png/jpg/webp), `quality` (1-100) |
| `border` | Viền & Khung | `width`, `color`, `style` (solid/gradient/pattern), `borderRadius`, `padding`, `shadow` |
| `beautify` | Làm đẹp ảnh chụp màn hình | `backgroundType` (solid/linear-gradient/radial-gradient/image/transparent), `gradientStops`, `padding`, `borderRadius`, `shadowPreset`, `frame` (none/macos-light/macos-dark/windows-light/windows-dark/browser-light/browser-dark/iphone/macbook/ipad/...), `socialPreset` (none/twitter/linkedin/instagram-square/instagram-story/facebook/producthunt), `watermarkText`, `outputFormat` |
| `mockup-generator` | Trình tạo mockup | `template` (iphone/ipad/macbook/phone-tilted/monitor/poster-frame/poster-angled/mug/tshirt/custom), `customCorners`, `fit` (cover/contain/stretch), `backgroundType`, `padding`, `shadowPreset`, `outputFormat` |
| `circle-crop` | Cắt tròn | `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `rounded-crop` | Cắt bo tròn | `shape` (rounded-square/squircle), `cornerRadius` (0-50, phần trăm của cạnh ngắn hơn), `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `image-pad` | Đệm ảnh | `target` (16:9/9:16/1:1/4:3/3:4/custom), `ratioW`, `ratioH`, `background` (color/transparent/blur), `color` (hex), `padding` (0-50%) |
| `sprite-sheet` | Sprite Sheet | `columns` (1-16), `padding`, `background` (hex), `format` (png/webp/jpeg), `quality` - đa tệp (2-64 ảnh) |

### Định dạng & Chuyển đổi {#format-conversion}

| ID công cụ | Tên | Cài đặt chính |
|---------|------|-------------|
| `svg-to-raster` | SVG sang Raster | `format` (png/jpeg/webp/avif/tiff/gif/heif), `width`, `height`, `scale`, `dpi`, `background` |
| `vectorize` | Ảnh sang SVG | `colorMode` (bw/color), `threshold`, `colorPrecision`, `filterSpeckle`, `pathMode` (none/polygon/spline) |
| `gif-tools` | Công cụ GIF | `mode` (resize/optimize/speed/reverse/extract/rotate), `width`, `height`, `percentage`, `colors` (2/4/16/256), `dither`, `effort`, `speedFactor`, `extractMode` (single/range/all), `frameNumber`, `frameStart`, `frameEnd`, `extractFormat` (png/webp), `angle` (90/180/270), `flipH`, `flipV`, `loop` |
| `gif-webp` | Trình chuyển đổi GIF/WebP | `quality` (1-100), `lossless` (bool), `resizePercent` (10-100) |

### Công cụ Video {#video-tools}

| ID công cụ | Tên | Cài đặt chính |
|---------|------|-------------|
| `convert-video` | Chuyển đổi Video | `format` (mp4/mov/webm/avi/mkv), `quality` (high/balanced/small) |
| `compress-video` | Nén Video | `mode` (quality/targetSize), `quality` (light/balanced/strong), `resolution` (original/1080p/720p/480p), `targetSizeKb` |
| `trim-video` | Cắt Video | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS`, `precise` (bool, cắt chính xác từng khung hình) |
| `mute-video` | Tắt tiếng Video | - |
| `video-to-gif` | Video sang GIF | `fps` (1-30), `width`, `startS`, `durationS` (tối đa 60 giây) |
| `resize-video` | Đổi kích thước Video | `width`, `height`, `preset` (custom/2160p/1440p/1080p/720p/480p/360p) |
| `crop-video` | Cắt xén Video | `width`, `height`, `x`, `y` |
| `rotate-video` | Xoay Video | `transform` (cw90/ccw90/180/hflip/vflip) |
| `change-fps` | Đổi FPS | `fps` (1-120) |
| `interpolate-video` | Nội suy video | `mode` (fps/multiplier), `fps` (1-240), `multiplier` (2/4), `quality` (standard/high) |
| `upscale-video` | Phóng to video | `scale` (2/4) |
| `video-color` | Màu Video | `brightness`, `contrast`, `saturation`, `gamma` |
| `video-speed` | Tốc độ Video | `factor` (0.25-4), `keepPitch` (bool) |
| `reverse-video` | Đảo ngược Video | - (mặc định tối đa 5 phút; `REVERSE_VIDEO_MAX_DURATION_S`) |
| `video-loudnorm` | Chuẩn hóa âm thanh | - (EBU R128) |
| `aspect-pad` | Đệm tỷ lệ khung hình | `target` (16:9/9:16/1:1/4:5/4:3/3:4/custom), `ratioW`, `ratioH`, `fill` (pad/blur/crop), `color` (hex), `blur` (2-50) |
| `blur-pad` | Đệm mờ | `target` (16:9/9:16/1:1/4:3/3:4), `blur` (2-50) |
| `watermark-video` | Đóng dấu Video | `text`, `position`, `fontSize`, `opacity`, `color` |
| `stabilize-video` | Ổn định Video | `smoothing` (5-60, theo khung hình) |
| `gif-to-video` | GIF sang Video | `format` (mp4/webm/mov) |
| `video-to-webp` | Video sang WebP | `fps`, `width`, `quality`, `loop` (bool) |
| `video-to-avif` | Video sang AVIF | `fps` (1-30), `width` (64-1280), `startS`, `durationS` (tối đa 60 giây), `quality` (1-100), `loop` (bool) |
| `video-to-frames` | Video sang khung hình | `mode` (all/nth/timestamps), `n`, `timestamps`, `format` (png/jpg) |
| `merge-videos` | Ghép Video | - (đa tệp, chuẩn hóa theo độ phân giải của video đầu tiên) |
| `replace-audio` | Thay âm thanh | - (tệp video + âm thanh, hai tệp) |
| `burn-subtitles` | Gắn phụ đề cứng | `fontSize` (8-72) - tệp video + phụ đề |
| `embed-subtitles` | Nhúng phụ đề | `language` (mã ISO 639-2/B) - tệp video + phụ đề |
| `extract-subtitles` | Trích xuất phụ đề | - (xuất SRT) |
| `convert-subtitles` | Chuyển đổi phụ đề | `format` (srt/vtt/ass), `encoding` (auto/utf-8/windows-1252/windows-1250/windows-1251/windows-1256/iso-8859-2/gb18030/big5/shift_jis/euc-kr) |
| `images-to-video` | Ảnh sang Video | `secondsPerImage` (0.5-10), `resolution` (1080p/720p/square), `fps` - đa tệp |
| `video-metadata` | Dọn Metadata Video | - |
| `auto-subtitles` | Phụ đề tự động (AI) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `format` (srt/vtt) |
| `extract-audio` | Trích xuất âm thanh | `format` (mp3/wav/m4a/ogg) |

### Công cụ Âm thanh {#audio-tools}

| ID công cụ | Tên | Cài đặt chính |
|---------|------|-------------|
| `convert-audio` | Chuyển đổi âm thanh | `format` (mp3/wav/ogg/flac/m4a), `mode` (bitrate/targetSize), `bitrateKbps` (32-320), `targetSizeKb`, `sampleRate` |
| `trim-audio` | Cắt âm thanh | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS` |
| `volume-adjust` | Điều chỉnh âm lượng | `gainDb` (-30 đến 30) |
| `normalize-audio` | Chuẩn hóa âm thanh | - (EBU R128, -16 LUFS) |
| `fade-audio` | Làm mờ dần âm thanh | `fadeInS` (0-30), `fadeOutS` (0-30); ít nhất một trong hai phải lớn hơn 0 |
| `reverse-audio` | Đảo ngược âm thanh | - |
| `audio-speed` | Tốc độ âm thanh | `factor` (0.25-4) |
| `pitch-shift` | Dịch cao độ | `semitones` (-12 đến 12) |
| `audio-channels` | Kênh âm thanh | `mode` (stereo-to-mono/mono-to-stereo/swap) |
| `silence-removal` | Loại bỏ khoảng lặng | `thresholdDb` (-80 đến -20), `minSilenceS` (0.1-5) |
| `noise-reduction` | Giảm nhiễu | `strength` (light/medium/strong) |
| `merge-audio` | Ghép âm thanh | `format` (mp3/wav/flac/m4a) - đa tệp |
| `split-audio` | Chia âm thanh | `mode` (time/parts/silence), `segmentS`, `parts`, `thresholdDb`, `minSilenceS` |
| `ringtone-maker` | Trình tạo nhạc chuông | `startS`, `durationS` (1-30) |
| `waveform-image` | Ảnh dạng sóng | `width`, `height`, `color` (hex) |
| `waveform-to-audio` | Dạng sóng thành âm thanh | `duration` (0.5-120), `carrier` (tone/noise), `frequency` (40-12000), `gainDb` (-30 to 24), `channelMode` (mono/stereo) |
| `audio-metadata` | Metadata âm thanh | `strip` (bool), `title`, `artist`, `album` |
| `transcribe-audio` | Chuyển giọng nói thành văn bản (AI) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `outputFormat` (txt/srt/vtt) |
| `stem-separation` | Tách stem (AI) | `mode` (two-stem/four-stem), `model` (htdemucs/htdemucs_ft), `outputFormat` (mp3/wav/flac) |

### Công cụ Tài liệu {#document-tools}

| ID công cụ | Tên | Cài đặt chính |
|---------|------|-------------|
| `merge-pdf` | Ghép PDF | - (đa tệp, tối đa 20 PDF) |
| `split-pdf` | Chia PDF | `mode` (range/every), `range`, `everyN` (1-500) |
| `compress-pdf` | Nén PDF | `mode` (quality/targetSize), `quality` (1-100), `targetSizeKb` |
| `rotate-pdf` | Xoay PDF | `angle` (90/180/270), `range` (khoảng trang) |
| `extract-pages` | Trích xuất trang | `range` (cú pháp qpdf, ví dụ "1-5,8,10-z") |
| `remove-pages` | Xóa trang | `pages` (khoảng qpdf cần xóa) |
| `organize-pdf` | Sắp xếp PDF | `order` (thứ tự trang qpdf, ví dụ "3,1,2,5-z") |
| `multi-tool-pdf` | PDF Đa công cụ | `items` (kế hoạch trang, `[{doc, page, rot}]`, tối đa 1200 trang), `pageCounts` - đa tệp (tối đa 20 PDF) |
| `protect-pdf` | Bảo vệ PDF | `userPassword`, `ownerPassword` (AES-256) |
| `unlock-pdf` | Mở khóa PDF | `password` |
| `repair-pdf` | Sửa chữa PDF | - |
| `linearize-pdf` | Tối ưu PDF cho Web | - (tuyến tính hóa để xem web nhanh) |
| `grayscale-pdf` | PDF thang xám | - |
| `pdfa-convert` | Chuyển đổi PDF/A | - (PDF/A-2 lưu trữ) |
| `crop-pdf` | Cắt PDF | `mode` (uniform/sides/region), `margin` (0-2000 điểm), `top`/`right`/`bottom`/`left`, `x`/`y`/`width`/`height` |
| `resize-pdf-pages` | Đổi kích thước trang PDF | `pageSize` (`4x6in`, `100x150mm`, `a4`, `a5`, `a6`, `letter`, `legal`, `custom`), `width`, `height`, `unit` (`in`, `mm`), `keepOrientation` |
| `nup-pdf` | N-up PDF | `perSheet` (2/3/4/8/9/12/16), `border` (mặc định: true), `margin` (point, 0-72, mặc định 0) |
| `booklet-pdf` | Booklet PDF | `perSheet` (2/4/6/8) |
| `watermark-pdf` | Đóng dấu PDF | `text`, `position`, `fontSize`, `opacity`, `rotation` |
| `pdf-page-numbers` | Đánh số trang PDF | `position` (bl/bc/br/tl/tc/tr), `fontSize` |
| `flatten-pdf` | Làm phẳng PDF | - (nướng biểu mẫu và chú thích) |
| `fill-pdf-form` | Điền biểu mẫu PDF | `fields` (object), `flatten` (bool) |
| `redact-pdf` | Che thông tin PDF | `terms` (string[]), `areas` (`{page,x,y,w,h}[]`), `fill` (black/white), `caseSensitive` (bool) |
| `annotate-pdf` | Chú thích PDF | `items` (`{page,x,y,w,h}`) |
| `edit-pdf` | PDF Editor | Route multipart tùy chỉnh với PDF `file` (và `password` khi đã mã hóa) hoặc `sessionId` của trình chỉnh sửa, cùng JSON tài liệu chỉnh sửa `ops` |
| `sign-pdf` | Ký PDF | Route multipart tùy chỉnh với PDF `file`, tệp chữ ký `sig0`, `sig1`, và mảng JSON `placements` |
| `pdf-to-text` | PDF sang Text | - |
| `pdf-to-excel` | PDF sang Excel | `mode` (tables/text), `output` (xlsx/csv), `pages` |
| `pdf-to-word` | PDF sang Word | - |
| `extract-pdf-images` | Trích xuất ảnh từ PDF | `pages` (all/range), `minSize`, `format` (original/png/jpg) |
| `pdf-to-markdown` | PDF sang Markdown | - (trả về tệp `.md`) |
| `pdf-metadata` | Metadata PDF | `title`, `author`, `subject`, `keywords`, `stripAll` |
| `convert-document` | Chuyển đổi tài liệu | `format` (docx/odt/rtf/txt) |
| `convert-presentation` | Chuyển đổi bản trình bày | `format` (pptx/odp) |
| `convert-spreadsheet` | Chuyển đổi bảng tính | `format` (xlsx/ods/csv) |
| `excel-to-pdf` | Excel sang PDF | - |
| `word-to-pdf` | Word sang PDF | - |
| `unlock-office` | Mở khóa tệp Office | `password` (tùy chọn) |
| `powerpoint-to-pdf` | PowerPoint sang PDF | - |
| `html-to-pdf` | HTML sang PDF | - (tài nguyên từ xa bị tắt) |
| `docx-to-markdown` | Word sang Markdown | - (ZIP khi tài liệu có hình ảnh) |
| `markdown-to-docx` | Markdown sang Word | - |
| `markdown-to-html` | Markdown sang HTML | - |
| `markdown-to-pdf` | Markdown sang PDF | - (tài nguyên từ xa bị tắt) |
| `epub-convert` | Chuyển đổi EPUB | `format` (pdf/docx/html/md) |
| `to-epub` | Chuyển đổi sang EPUB | - (nhận .docx, .md, .html, .txt) |
| `ocr-pdf` | PDF OCR (AI) | `quality` (fast/balanced/best), `language` (auto/en/de/fr/es/zh/ja/ko), `pages` |
| `pdf-to-image` | PDF sang ảnh | `pages` (all/range), `format`, `dpi`, `quality` |
| `pdf-to-jpg` | PDF sang JPG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-png` | PDF sang PNG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-tiff` | PDF sang TIFF | `pages`, `dpi`, `quality`, `colorMode` |

### Công cụ Tệp {#file-tools}

| ID công cụ | Tên | Cài đặt chính |
|---------|------|-------------|
| `chart-maker` | Trình tạo biểu đồ | `kind` (bar/line/pie), `title`, `width`, `height` |
| `csv-excel` | CSV sang Excel | `sheet` (số trang tính cho đầu vào XLSX) - hai chiều |
| `csv-json` | CSV sang JSON | `pretty` (bool) - hai chiều |
| `csv-to-sql` | CSV / Excel sang SQL | `tableName`, `dialect` (postgres/mysql/sqlite), `createTable` (bool), `rowsPerInsert` (1-1000), `sheet` (trang tính XLSX) |
| `json-xml` | JSON sang XML | `pretty` (bool) - hai chiều |
| `split-csv` | Chia CSV | `rowsPerFile` (1-1000000), `keepHeader` (bool) |
| `merge-csvs` | Ghép CSV | - (đa tệp, cột khớp nhau) |
| `merge-text` | Ghép tệp văn bản | `separator` (blank-line/rule/filename-heading) - đa tệp, 2-50 tệp |
| `yaml-json` | YAML / JSON | - (hai chiều) |
| `xml-to-csv` | XML sang CSV | - (tự động tìm các phần tử lặp) |
| `convert-font` | Chuyển đổi phông chữ | `format` (ttf, otf, woff, woff2) |
| `convert-case` | Đổi chữ hoa/thường | `text`, `mode` (upper/lower/sentence/title/capitalized/inverse/alternating/camel/pascal/snake/kebab), `locale` (thẻ BCP 47). Thân JSON, không tải tệp lên; trả về văn bản đã chuyển đổi. |
| `proportion-calculator` | Máy tính tỉ lệ | `a`, `b`, `c`, `mode` (direct/inverse). Thân JSON, không tải tệp lên; trả về giá trị còn thiếu. |
| `base64` | Mã hóa / giải mã Base64 | `text`, `mode` (encode/decode), `urlSafe` (bool). Thân JSON, không tải tệp lên; trả về văn bản đã chuyển đổi. |
| `excel-to-csv` | Excel sang CSV | cấu hình chuyển đổi chuyên biệt được hỗ trợ bởi `convert-spreadsheet` |
| `otf-to-ttf` | OTF sang TTF | cấu hình chuyển đổi chuyên biệt được hỗ trợ bởi `convert-font` |
| `woff-to-ttf` | WOFF sang TTF | cấu hình chuyển đổi chuyên biệt được hỗ trợ bởi `convert-font` |
| `woff2-to-ttf` | WOFF2 sang TTF | cấu hình chuyển đổi chuyên biệt được hỗ trợ bởi `convert-font` |
| `ttf-to-woff2` | TTF sang WOFF2 | cấu hình chuyển đổi chuyên biệt được hỗ trợ bởi `convert-font` |
| `create-zip` | Tạo ZIP | - (đa tệp, 2-50 tệp) |
| `extract-zip` | Giải nén ZIP | - (chống bom nén) |

### HTML sang ảnh {#html-to-image}

Chụp một trang web thành ảnh. Khác với các công cụ khác, endpoint này nhận `application/json` thay vì dữ liệu form multipart (không cần tải tệp lên).

**Endpoint:** `POST /api/v1/tools/image/html-to-image`

**Content-Type:** `application/json`

| Tham số | Kiểu | Mặc định | Mô tả |
|-----------|------|---------|-------------|
| `url` | string | (bắt buộc) | URL cần chụp (chỉ http/https) |
| `format` | string | `"png"` | Định dạng đầu ra: `jpg`, `png`, `webp` |
| `quality` | number | `90` | Chất lượng 1-100 (chỉ JPG/WebP) |
| `fullPage` | boolean | `false` | Chụp toàn bộ trang cuộn được |
| `devicePreset` | string | `"desktop"` | `desktop`, `tablet`, `mobile`, `custom` |
| `viewportWidth` | number | `1280` | Chiều rộng viewport tùy chỉnh 320-3840 |
| `viewportHeight` | number | `720` | Chiều cao viewport tùy chỉnh 320-2160 |
| `clientJobId` | string | (tự tạo) | ID công việc của riêng bạn, để mở luồng tiến trình trước khi có phản hồi |

**Ví dụ:**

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

Việc chụp chạy như một công việc trong hàng đợi. Nếu hoàn tất trong khoảng chờ đồng bộ, bạn nhận kết quả ở trên với `200`. Lần chụp chậm hơn trả về `202` cùng `{"jobId":"...","async":true}`; hãy theo dõi như mô tả trong [Theo dõi tiến trình](#progress-tracking). Đến phiên bản 2.3.0, endpoint này luôn chờ và trả về `200`, vì vậy các script chỉ xử lý `200` cũng nên xử lý `202`.

### Route con của công cụ {#tool-sub-routes}

Một số công cụ cung cấp thêm endpoint ngoài `POST /api/v1/tools/<section>/<toolId>` tiêu chuẩn:

| Phương thức | Đường dẫn | Mô tả |
|--------|------|-------------|
| `GET` | `/api/v1/tools/popular` | Trả về ID công cụ phổ biến, quay lại danh sách mặc định được tuyển chọn khi dữ liệu sử dụng còn ít |
| `POST` | `/api/v1/tools/image/remove-background/effects` | Áp dụng hiệu ứng nền (color/gradient/blur/shadow) mà không chạy lại AI. Dùng mặt nạ được cache từ lần xóa ban đầu. |
| `POST` | `/api/v1/tools/image/edit-metadata/inspect` | Đọc metadata EXIF/IPTC/XMP có sẵn từ một ảnh |
| `POST` | `/api/v1/tools/image/strip-metadata/inspect` | Kiểm tra các trường metadata trước khi xóa |
| `POST` | `/api/v1/tools/image/passport-photo/analyze` | Giai đoạn 1: Phát hiện khuôn mặt bằng AI + xóa nền. Trả về điểm mốc khuôn mặt và dữ liệu được cache. |
| `POST` | `/api/v1/tools/image/passport-photo/generate` | Giai đoạn 2: Cắt, đổi kích thước và xếp ô bằng phân tích được cache. Không chạy lại AI. |
| `POST` | `/api/v1/tools/image/gif-tools/info` | Lấy metadata GIF (số khung hình, kích thước, thời lượng) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/info` | Lấy metadata PDF (số trang, kích thước) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/preview` | Tạo bản xem trước của một trang PDF cụ thể |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/info` | Lấy metadata PDF cho cấu hình JPG chuyên biệt |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/preview` | Tạo bản xem trước trang PDF cấu hình JPG |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/info` | Lấy metadata PDF cho cấu hình PNG chuyên biệt |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/preview` | Tạo bản xem trước trang PDF cấu hình PNG |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/info` | Lấy metadata PDF cho cấu hình TIFF chuyên biệt |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/preview` | Tạo bản xem trước trang PDF cấu hình TIFF |
| `POST` | `/api/v1/tools/image/svg-to-raster/batch` | Chuyển đổi hàng loạt nhiều SVG sang raster |
| `POST` | `/api/v1/tools/image/image-enhancement/analyze` | Phân tích chất lượng ảnh và trả về đề xuất nâng cao |
| `POST` | `/api/v1/tools/image/optimize-for-web/preview` | Bản xem trước nhẹ để tinh chỉnh tham số trực tiếp. Trả về ảnh được tối ưu kèm header kích thước. |

## Xử lý hàng loạt {#batch-processing}

Áp dụng một công cụ hỗ trợ hàng loạt tổng quát cho nhiều tệp cùng lúc. Trả về một kho lưu trữ ZIP. Các route đa tệp hoặc nhiều bước tùy chỉnh, chẳng hạn ký PDF và các route cấu hình PDF-sang-ảnh, dùng hợp đồng endpoint riêng thay vì route `/batch` tổng quát.

Công cụ `ocr-pdf` hỗ trợ route `/batch` tổng quát này.

```bash example
curl -X POST http://localhost:1349/api/v1/tools/image/compress/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F "files=@c.jpg" \
  -F 'settings={"quality":80}'
```

Độ đồng thời được kiểm soát bởi `CONCURRENT_JOBS` (mặc định: tự động phát hiện từ số lõi CPU). `MAX_BATCH_SIZE` giới hạn số tệp mỗi lô (mặc định: 100; đặt 0 để không giới hạn).

## Pipeline {#pipelines}

### Thực thi một pipeline {#execute-a-pipeline}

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

Đầu ra của mỗi bước là đầu vào của bước tiếp theo. Pipeline mặc định cho phép 20 bước, có thể cấu hình qua `MAX_PIPELINE_STEPS`. Đặt `MAX_PIPELINE_STEPS=0` để bỏ giới hạn.

### Lưu và quản lý pipeline {#save-and-manage-pipelines}

| Phương thức | Đường dẫn | Mô tả |
|--------|------|-------------|
| `POST` | `/api/v1/pipeline/save` | Lưu một pipeline có tên (`name`, `description`, `steps[]`) |
| `GET` | `/api/v1/pipeline/list` | Liệt kê pipeline đã lưu (admin thấy tất cả; người dùng thấy của riêng mình) |
| `GET` | `/api/v1/pipeline/:id` | Đọc một pipeline đã lưu (chủ sở hữu, admin hoặc pipeline cũ không có chủ sở hữu) |
| `PUT` | `/api/v1/pipeline/:id` | Cập nhật tên, mô tả và các bước của một pipeline (chủ sở hữu hoặc admin) |
| `DELETE` | `/api/v1/pipeline/:id` | Xóa (chủ sở hữu hoặc admin) |
| `GET` | `/api/v1/pipeline/tools` | Liệt kê các ID công cụ hợp lệ cho các bước pipeline, kèm tên, phương thức và đầu vào được chấp nhận khi công cụ có siêu dữ liệu danh mục |

## Theo dõi tiến trình {#progress-tracking}

Các tác vụ chạy lâu, công cụ được xếp hàng, tác vụ hàng loạt và pipeline phát tiến trình theo thời gian thực qua Server-Sent Events. Luồng này cần xác thực như mọi endpoint khác: gửi token phiên hoặc khóa API trong header `Authorization` (trình duyệt có thể dùng cookie phiên). Chỉ chủ sở hữu tác vụ, người dùng có `files:all`, hoặc, với tác vụ cài đặt tính năng, người dùng có `features:manage` mới đọc được. Mọi người khác nhận `404`.

```bash
# Connect to the SSE stream (jobId is in the JSON response body from the tool endpoint)
curl -N http://localhost:1349/api/v1/jobs/<jobId>/progress \
  -H "Authorization: Bearer <token>"
```

Định dạng sự kiện:
```
data: {"jobId":"...","type":"single","phase":"processing","stage":"Upscaling","percent":42}
data: {"jobId":"...","type":"single","phase":"complete","percent":100,"result":{"downloadUrl":"/api/v1/download/..."}}
data: {"jobId":"...","type":"batch","status":"processing","completedFiles":2,"totalFiles":5,"failedFiles":0,"errors":[]}
data: {"jobId":"...","type":"batch","status":"failed","completedFiles":0,"totalFiles":5,"failedFiles":5,"errors":[{"filename":"","error":"FFmpeg is not available: Check FFMPEG_PATH"}],"code":"ENGINE_UNAVAILABLE","details":"Check FFMPEG_PATH"}
data: {"jobId":"...","type":"batch","status":"completed","completedFiles":5,"totalFiles":5,"failedFiles":0,"errors":[],"result":{"downloadUrl":"/api/v1/download/...","fileResults":{}}}
```

Khi một lô bị hủy sau khi một số tệp đã xong, worker đóng gói các tệp đã hoàn thành và đóng luồng bằng khung cuối `status: "completed"` mang ZIP một phần trong `result`. Cùng tác vụ đó được đọc là `status: "canceled"` từ `GET /api/v1/jobs/:jobId`. Sự khác biệt này là có chủ đích: luồng dùng lại từ vựng completed để các ứng dụng khách chờ kết quả cuối vẫn tải được phần đã tạo ra, và endpoint tác vụ là nơi duy nhất phân biệt lô bị hủy với lô chạy đến cùng. Hãy coi khung `completed` là "xong, tải `result` nếu có", không phải "mọi tệp đã xong".

Bạn có thể yêu cầu hủy một tác vụ đang xếp hàng hoặc đang chạy bằng `POST /api/v1/jobs/:jobId/cancel`. Response là `{"canceled":true|false}`.

### Trạng thái tác vụ {#job-status}

`GET /api/v1/jobs/:jobId` trả về trạng thái đã lưu của một tác vụ mà không giữ kết nối mở. Hãy thăm dò nó sau phản hồi `202`, hoặc dùng nó làm phương án dự phòng khi luồng bị ngắt. Quy tắc truy cập giống như luồng tiến trình.

On a restricted no-login instance, job history (`GET /api/v1/jobs`), job status, cancellation, restore, input download, and the progress stream (`GET /api/v1/jobs/:jobId/progress`) return `403` with code `JOB_CONTROL_DISABLED`. A `202` answer carries a per-job token in its `progressUrl`; following that URL keeps the visitor's own run streaming without sharing another visitor's job. The output download (`GET /api/v1/download/:jobId/:filename`) stays open by its unguessable job id.

```bash
curl http://localhost:1349/api/v1/jobs/<jobId> \
  -H "Authorization: Bearer <token>"
# Returns: {"jobId":"...","status":"completed","createdAt":"...","progress":{"percent":100},"result":{"downloadUrl":"/api/v1/download/..."},"progressUrl":"/api/v1/jobs/.../progress"}
```

`status` là một trong các giá trị `queued`, `processing`, `completed`, `failed` hoặc `canceled`. Tác vụ thất bại có `error.message`, kèm `error.code` nếu có. Tác vụ đã hủy vẫn có thể mang `result` một phần, chẳng hạn một tệp ZIP gồm các tệp đã xong, vì vậy hãy đọc `result` bất cứ khi nào nó xuất hiện. Luồng tiến trình báo cùng tác vụ đó là `status: "completed"` với cùng `result` (xem [Theo dõi tiến trình](#progress-tracking)), vì vậy hãy đọc `status` tại đây, không phải từ luồng, khi cần biết lô có bị hủy hay không.

## Chuyển giao chữ ký {#signature-handoff}

Công cụ `sign-pdf` có thể lấy chữ ký từ điện thoại. Tạo phiên chuyển giao cho công việc ký, hiển thị `/sign/<token>` dưới dạng mã QR và thăm dò ý kiến ​​cho đến khi điện thoại tải lên PNG. Các tuyến trên máy tính để bàn cần mã thông báo phiên; hai tuyến công cộng chỉ lấy mã thông báo chuyển giao.

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `POST` | `/api/v1/tools/pdf/sign-pdf/handoff` | Xác thực | Tạo phiên từ `jobId`. Trả về ID phiên, mã thông báo, đường dẫn di động và thời hạn sử dụng với `201`. |
| `GET` | `/api/v1/tools/pdf/sign-pdf/handoff/:sessionId?jobId=...` | Xác thực | Kiểm tra phiên. Trả về trạng thái pending hoặc ready kèm theo chữ ký. Chỉ người sáng tạo đang kiểm tra cùng một công việc mới có thể đọc được nó. |
| `GET` | `/api/v1/sign-pdf-handoff/:token` | Công khai | Điện thoại kiểm tra liên kết. Trả về trạng thái pending hoặc used và thời hạn sử dụng. |
| `POST` | `/api/v1/sign-pdf-handoff/:token/signature` | Công khai | Tải lên một chữ ký PNG, tối đa 1 MB. Trả về `{"ok":true}`. |

Mã thông báo là toàn bộ khả năng mà điện thoại có được. Nó có hiệu lực một lần, hết hạn sau năm phút và không tiếp cận được tài liệu, hàng công việc hoặc dữ liệu người dùng. Một liên kết chấp nhận một lần tải lên; cuộc thăm dò đầu tiên tìm thấy chữ ký sẽ sử dụng nó. `404` có nghĩa là liên kết chưa từng tồn tại, `409` có nghĩa là liên kết đã được sử dụng và `410` có nghĩa là liên kết đã hết hạn. Tải lên không phải PNG sẽ nhận được `415`, hình ảnh bị thiếu hoặc không hợp lệ sẽ nhận được `400` và tải lên trên 1 MB sẽ nhận được `413`. Các tuyến này không đặt giới hạn tốc độ trên mỗi tuyến; giới hạn toàn cầu vẫn được áp dụng.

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

[PDF Editor](/vi/guide/pdf-editor) hoạt động từ một tài liệu chỉnh sửa: một đối tượng JSON liệt kê thứ tự trang và mọi thay đổi. Máy chủ áp dụng nó lên tệp PDF và trả về kết quả. Bạn có thể dùng chính các route mà trình chỉnh sửa web dùng. Mọi route đều cần cùng cách xác thực như các công cụ khác và nằm dưới `/api/v1/tools/pdf/edit-pdf`.

Với một lần chỉnh sửa một lần không có hình ảnh, PDF được chèn hay chứng chỉ, hãy bỏ qua phiên và gửi `file` cùng `ops` tới `POST /api/v1/tools/pdf/edit-pdf` trong một yêu cầu.

### Luồng phiên {#pdf-editor-session-flow}

Các đường dẫn bên dưới tính tương đối so với `/api/v1/tools/pdf/edit-pdf`.

| Phương thức | Đường dẫn | Mô tả |
|--------|------|-------------|
| `POST` | `/session` | Multipart `file`, tùy chọn `password` và `fileId` (một tệp trong thư viện). Trả về `{"sessionId", "inspect"}` cùng các trang, đoạn văn bản, chú thích, trường biểu mẫu và mục lục của tài liệu cho những trang đầu. Một tệp lớn trả về `202` kèm `jobId`; đọc cùng phần thân đó từ `/session/:id/inspect-result/:jobId` khi công việc kết thúc. |
| `GET` | `/session/:id/inspect?from=0&to=19` | Chi tiết trang cho một phạm vi bắt đầu từ 0, tối đa 20 trang mỗi lần gọi. |
| `POST` | `/session/:id/assets` | Multipart với `kind` trước, rồi đến `file`. `kind` là `image`, `pdf` (các trang cần chèn), `cert` (một tệp `.p12` hoặc `.pfx`, tối đa 100 KB) hoặc `attachment`. Trả về `{"assetId"}`; một `pdf` cũng trả về `inspect` của nó. Tham chiếu id này từ tài liệu chỉnh sửa. |
| `GET` | `/session/:id/signatures` | Các chữ ký số đã có trong tệp: người ký, thời điểm, `intact`, `modifiedAfter`, `coversWholeDocument`. `trusted` luôn là `false`; không có gì được kiểm tra trực tuyến. |
| `POST` | `/session/:id/ocr` | JSON `{"language":"eng"}`. Chạy OCR, thay PDF của phiên bằng kết quả có thể tìm kiếm và trả về `{"ocr", "inspect"}`. |
| `GET` | `/session/:id/source` | PDF hiện tại của phiên (đã giải mã nếu bạn cung cấp mật khẩu). |
| `GET` | `/fonts/:fontId/:style` | Một tệp phông chữ của trình chỉnh sửa đi kèm. |
| `POST` | `/` | Lưu: `sessionId` (hoặc `file` và `password`), `ops`, và tùy chọn `clientJobId`, `fileId` và `saveMode`. Trả về payload công cụ thông thường kèm `warnings`, `replaceSkipped` và `readOnlyFilled`; một lần lưu lâu hơn trả về `202` và các trường tương tự đến trong `result` hoàn tất của công việc. |
| `DELETE` | `/session/:id` | Kết thúc phiên và xóa các tệp của nó. |

Phiên thuộc về người dùng đã tạo ra chúng và hết hạn sau `PDF_EDITOR_SESSION_TTL_HOURS` không hoạt động. Các lệnh gọi session, inspect, OCR và signature được tính vào `MAX_AI_JOBS_PER_USER`, nên hãy chạy từng cái một. Xem [mã lỗi của PDF Editor](/vi/api/errors#pdf-editor-codes) để biết các route trả về gì khi có sự cố.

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

### Tài liệu chỉnh sửa {#pdf-editor-ops}

Máy chủ xác thực `ops` theo lược đồ trong `packages/shared/src/pdf-editor/ops.ts` (`editDocumentSchema`) và trả lời `400` với mã `INVALID_OPS` cùng chuỗi `details` nêu các vấn đề đầu tiên. Các trường tùy chọn nhận giá trị mặc định.

| Trường | Nội dung |
|-------|----------|
| `version` | Luôn là `1`. |
| `pages` | Danh sách trang đầu ra, theo thứ tự. Mỗi mục có một `id` duy nhất và `rotate` là `0`, `90`, `180` hoặc `270`, và là một trong: `{"kind":"source","source":"base","index":N}` (trang N, bắt đầu từ 0, của PDF trong phiên, hoặc `source` đặt thành id asset của một PDF được chèn), `{"kind":"blank","width","height"}` (tính bằng point) hoặc `{"kind":"image","assetId","width","height"}`. `cropBox` tùy chọn đặt vùng cắt. Một trang nguồn bị bỏ khỏi danh sách sẽ bị xóa. |
| `objects` | Mọi thứ được thêm hoặc thay đổi. Mỗi đối tượng có một `id` duy nhất, một `pageId` lấy từ `pages` và một `type`. |
| `document` | `formValues` (theo tên trường), `deleteFields`, `redactSearch`, `replaceAll`, `bookmarks`, `metadata`, `pageLabels`, `headerFooter`, `bates`, `watermark` và `attachments`. |
| `export` | `flatten`, `scrubMetadata`, `linearize`, `encrypt` (mật khẩu và quyền) và `digitalSignature` (một asset `cert`, mật khẩu của nó, một trường, và lý do, địa điểm, liên hệ tùy chọn). |

Hình học tính bằng point PDF trong không gian trang chưa xoay, gốc ở góc trên bên trái. Màu là `#rrggbb`. Phản hồi `inspect` cung cấp cho bạn các span, hộp và xref để dựng từ đó.

Các giá trị `type` của đối tượng:

| `type` | Mục đích |
|--------|---------|
| `textEdit` | Thay một span văn bản có sẵn: `bbox`, `origin`, `dir`, `originalText`, `text`, `font`, `originalFont`, `size`, `color`. |
| `textBox` | Văn bản mới: `rect`, `text`, `font`, `size`, `color`, cùng căn lề, nền, viền, xoay và độ mờ. `mode` là `content` hoặc `annotation`. |
| `image` | Một hình ảnh được đặt: `rect`, `assetId`, xoay, độ mờ, cắt. |
| `whiteout` | Một hình chữ nhật được tô. Che nội dung mà không xóa nó. |
| `link` | Một `rect` nhấp được với `url` (`http`, `https`, `mailto`) hoặc đích `page`. |
| `markup` | `highlight`, `underline`, `strikeout` hoặc `squiggly` trên `quads`. |
| `note`, `ink`, `shape`, `stamp`, `measure` | Chú thích gốc: ghi chú dán, nét vẽ tay, hình (rect, ellipse, line, arrow, polyline, polygon, cloud), tem và phép đo. Chú thích nhận `meta` tùy chọn gồm nội dung bình luận, phản hồi và trạng thái duyệt. |
| `redaction` | Xóa vĩnh viễn bên dưới `rects`, với `fill` và `overlayText` tùy chọn. |
| `formField` | Một trường biểu mẫu mới hoặc được thay: text, checkbox, radio, combo, list, signature hoặc button. |
| `annotPatch`, `annotDelete`, `widgetDelete` | Thay đổi hoặc xóa một chú thích hoặc widget có sẵn theo `xref`. |

Phông chữ được chọn theo `family`: một id trong danh mục như `noto-sans`, `noto-serif`, `noto-sans-mono`, `helvetica`, `times` hoặc `courier`, một họ CJK hoặc chữ viết khác, hoặc `original` để dùng lại phông nhúng của một span khi nó bao phủ văn bản. Giới hạn áp dụng cho số trang, đối tượng, kích thước tài liệu chỉnh sửa và tệp được thêm; xem các biến `PDF_EDITOR_*` trong [Cấu hình](/vi/guide/configuration#processing-limits).

Tài liệu này thêm một hộp văn bản, tô sáng một dòng, biên tập một hình chữ nhật và điền một trường biểu mẫu trên trang 1:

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

Kết quả lưu có thể gồm `warnings`: các đối tượng có `code` (ví dụ `FONT_FALLBACK`, `TEXT_OVERFLOW`, `SIGNATURE_INVALIDATED`, `REDACT_NO_MATCH`), `objectId` mà nó liên quan và một thông điệp. Một cảnh báo không làm lần lưu thất bại. `replaceSkipped` đếm số kết quả tìm và thay thế đi qua văn bản có kiểu khác nhau, và `readOnlyFilled` nêu các trường chỉ đọc vẫn được điền.

## Thư viện tệp {#file-library}

Lưu trữ tệp bền vững kèm lịch sử phiên bản.

| Phương thức | Đường dẫn | Mô tả |
|--------|------|-------------|
| `POST` | `/api/v1/upload` | Tải tệp lên không gian làm việc (xử lý tạm thời) |
| `POST` | `/api/v1/files/upload` | Tải tệp lên thư viện tệp bền vững |
| `POST` | `/api/v1/files/save-result` | Lưu kết quả xử lý của công cụ thành phiên bản tệp mới |
| `GET` | `/api/v1/files` | Liệt kê tệp đã lưu (phân trang, có tìm kiếm) |
| `GET` | `/api/v1/files/:id` | Lấy metadata tệp + chuỗi phiên bản |
| `GET` | `/api/v1/files/:id/download` | Tải tệp xuống |
| `GET` | `/api/v1/files/:id/thumbnail` | Lấy hình thu nhỏ JPEG 300px |
| `DELETE` | `/api/v1/files` | Xóa hàng loạt tệp và chuỗi phiên bản của chúng (thân: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/download` | Tải xuống nhiều tệp dưới dạng một tệp ZIP (thân: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/restore` | Khôi phục các tệp đã xóa và chuỗi phiên bản của chúng trong vòng một giờ sau khi xóa (thân: `{ ids: [...] }`) |
| `POST` | `/api/v1/fetch-urls` | Tải URL từ xa vào không gian làm việc cho các lần nhập dựa trên URL |
| `POST` | `/api/v1/preview` | Tạo bản xem trước WebP tương thích trình duyệt (cho định dạng HEIC/HEIF/RAW) |
| `GET` | `/api/v1/files/:id/preview` | Stream bản xem trước tương thích trình duyệt được cache hoặc tạo mới cho một tệp PDF, tài liệu văn phòng, video hoặc âm thanh đã lưu |
| `POST` | `/api/v1/preview/generate` | Tạo bản xem trước MP4 hoặc MP3 theo yêu cầu cho một tệp phương tiện đã tải lên mà không cần lưu trước |
| `GET` | `/api/v1/download/:jobId/:filename` | Tải một tệp đã xử lý từ không gian làm việc |

Để tự động lưu kết quả công cụ vào thư viện, hãy đưa vào `fileId` làm một trường form multipart tham chiếu đến một tệp có sẵn trong thư viện. Kết quả đã xử lý sẽ được lưu thành phiên bản mới.

## Chia sẻ kết quả {#result-sharing}

Kết quả công cụ đã hoàn thiện có thể được chia sẻ bằng một liên kết công khai. Liên kết mở ra trang `/s/<token>`, không có vỏ ứng dụng và không cần tài khoản: mã thông báo trong URL là thông tin xác thực duy nhất. Mã thông báo là các giá trị base64url gồm 43 ký tự, được trả về một lần khi tạo và được lưu trữ dưới dạng thông báo SHA-256, do đó, việc đọc cơ sở dữ liệu không thể phát lại một liên kết.

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `POST` | `/api/v1/result-shares` | Xác thực | Tạo liên kết cho một đầu ra đã hoàn thành mà người gọi sở hữu. Cơ thể `{jobId,filename,expiresIn,password?}`; `201` trả về `{id,token,path,expiresAt,passwordProtected,clamped}` |
| `DELETE` | `/api/v1/result-shares/:id` | Xác thực | Thu hồi một liên kết. Liên kết bị thu hồi sẽ dừng giải quyết ngay lập tức |
| `GET` | `/api/v1/shares/:token` | Công khai | Giải quyết siêu dữ liệu hoặc `{requiresPassword,expiresAt}` cho đến khi liên kết được mở khóa |
| `POST` | `/api/v1/shares/:token/unlock` | Công khai | Kiểm tra mật khẩu và đặt cấp trình duyệt hàng giờ |
| `GET` | `/api/v1/shares/:token/content` | Công khai | Truyền phát byte để xem trước. Hình ảnh raster nội tuyến, các loại khác buộc phải đính kèm |
| `GET` | `/api/v1/shares/:token/download` | Công khai | Truyền byte dưới dạng tệp đính kèm |

`expiresIn` là `1h`, `24h` hoặc `7d`. Thời hạn hết hạn không bao giờ vượt quá thời hạn lưu giữ kết quả và `clamped: true` cho biết thời hạn đã rút ngắn thời hạn đó. Mật khẩu tùy chọn là 4 đến 128 ký tự. Năm lần thử sai sẽ khóa liên kết trong mười lăm phút và trả lời `429` bằng `Retry-After`; mật khẩu chính xác sẽ đặt ra giới hạn trợ cấp hàng giờ khi hết hạn liên kết.

Tạo phản hồi bằng `404` khi công việc, đầu ra hoặc mức lưu giữ còn lại không còn nữa và `403` khi tính năng chia sẻ bị tắt. Điều đó xảy ra trên một phiên bản mà mọi khách truy cập đều là người dùng ẩn danh bị hạn chế (#778) và trên các phiên bản xác thực tùy chọn cho đến khi có ai đó đăng nhập (#132). Tất cả các liên kết không xác định, bị thu hồi, hết hạn và bị quét đều phản hồi với `404`, không bao giờ có trạng thái khác xác nhận mã thông báo tồn tại. Liên kết được bảo vệ bằng mật khẩu phản hồi với `401` từ nội dung và các tuyến tải xuống cho đến khi `unlock` thành công. `unlock` phản hồi bằng `401` đối với mật khẩu sai, `400` đối với nội dung không đúng định dạng và `404` đối với liên kết chết. Thu hồi phản hồi bằng `404` đối với liên kết bị thiếu hoặc liên kết nước ngoài.

Siêu dữ liệu, nội dung và tuyến tải xuống gửi `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` và `X-Robots-Tag: noindex, nofollow`. Trang `/s/<token>` cũng đặt các thẻ meta `robots` và `referrer`. Không có giới hạn tốc độ trên mỗi tuyến đường được đặt nên giới hạn toàn cầu sẽ được áp dụng.


## Quản lý khóa API {#api-key-management}

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `POST` | `/api/v1/api-keys` | Xác thực | Tạo khóa mới - chỉ hiển thị một lần |
| `GET` | `/api/v1/api-keys` | Xác thực | Liệt kê khóa (name, id, lastUsedAt - không phải khóa thô) |
| `DELETE` | `/api/v1/api-keys/:id` | Xác thực | Xóa khóa |

## Nhóm {#teams}

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `GET` | `/api/v1/teams` | Admin (`teams:manage`) | Liệt kê nhóm |
| `POST` | `/api/v1/teams` | Admin (`teams:manage`) | Tạo nhóm |
| `PUT` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Cập nhật nhóm (bắt buộc ít nhất một trường) |
| `DELETE` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Xóa nhóm (không thể xóa nhóm mặc định hoặc nhóm có thành viên) |

## Cài đặt {#settings}

Cấu hình thời gian chạy sử dụng một tập hợp đóng gồm các khóa được nhận dạng. Việc đọc yêu cầu `settings:read` và việc ghi yêu cầu `settings:write`; các khóa bảo mật và tuân thủ còn yêu cầu `security:manage` hoặc `compliance:manage`. Cài đặt bí mật yêu cầu quyền quản trị viên đầy đủ, còn thông tin xác thực và trạng thái do các điểm cuối chuyên biệt quản lý chỉ có thể đọc tại đây. Các bản cập nhật hàng loạt được xác thực trước khi ghi bất kỳ giá trị nào.

| Phương thức | Đường dẫn | Mô tả |
|--------|------|-------------|
| `GET` | `/api/v1/settings` | Lấy tất cả cài đặt |
| `PUT` | `/api/v1/settings` | Cập nhật hàng loạt cài đặt (thân JSON với các cặp khóa-giá trị) |
| `GET` | `/api/v1/settings/:key` | Lấy một cài đặt cụ thể theo khóa |

Các khóa tiêu biểu: `disabledTools` (mảng JSON gồm các ID công cụ), `enableExperimentalTools` (giá trị boolean), `loginAttemptLimit` (chính sách bảo mật) và `auditRetentionDays` (chính sách tuân thủ). Các khóa không xác định sẽ bị từ chối.

## Tùy chọn {#preferences}

Tùy chọn theo từng người dùng tách biệt với cài đặt instance. Bất kỳ người dùng đã xác thực nào cũng có thể đọc và cập nhật bản đồ tùy chọn của riêng mình.

| Phương thức | Đường dẫn | Mô tả |
|--------|------|-------------|
| `GET` | `/api/v1/preferences` | Lấy tùy chọn của người dùng hiện tại dưới dạng `{ "preferences": { ... } }` |
| `PUT` | `/api/v1/preferences` | Chèn/cập nhật một hoặc nhiều khóa tùy chọn cho người dùng hiện tại |

## Cài đặt trước công cụ đã lưu {#saved-tool-presets}

Giá trị đặt trước là một đối tượng cài đặt được đặt tên cho một công cụ, có phạm vi giống như thư viện tệp: người dùng xem và thay đổi các hàng của riêng họ và `files:all` tiếp cận mọi chủ sở hữu. Trang công cụ lưu các cài đặt mà nó có và tải chúng trở lại cùng một biểu mẫu, vì vậy `settings` chính là đối tượng JSON mà yêu cầu công cụ chấp nhận. Nó được giới hạn ở 16 KB.

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `GET` | `/api/v1/tool-presets?toolId=<id>` | Xác thực | Liệt kê các cài đặt trước của người dùng cho một công cụ, mới nhất trước tiên |
| `POST` | `/api/v1/tool-presets` | Xác thực | Lưu `{toolId,name,settings}` và trả về `{preset}` với `201` |
| `PATCH` | `/api/v1/tool-presets/:id` | Xác thực | Đổi tên cài đặt trước, thay thế cài đặt của nó hoặc cả hai |
| `DELETE` | `/api/v1/tool-presets/:id` | Xác thực | Xóa giá trị đặt trước và quay lại `{ok:true}` |

Tên là duy nhất cho mỗi người dùng và công cụ; một câu trả lời trùng lặp `409` với `CONFLICT`. Câu trả lời đặt trước bị thiếu, ngoại lệ hoặc đã bị xóa `404` với `NOT_FOUND`, không bao giờ `403`. Quá trình xác thực sẽ từ chối ID công cụ không xác định, tên trống hoặc tên dài hơn 80 ký tự và tải trọng cài đặt không phải đối tượng hoặc trên 16 KB với `400` và `VALIDATION_ERROR`. Các tuyến này sử dụng bộ giới hạn toàn cầu và không đặt giới hạn cho mỗi tuyến.


## Vai trò {#roles}

Quản lý vai trò tùy chỉnh với quyền hạn chi tiết.

Việc tạo và sửa đổi vai trò bị ràng buộc bởi giới hạn thẩm quyền: vai trò được đề xuất hoặc hiện tại không được vượt cấp chủ thể, vượt quá các quyền hạn có hiệu lực của chủ thể hoặc mở rộng phạm vi công cụ của chủ thể. Phạm vi khóa API cũng được tính trong bước kiểm tra này. Việc xóa vai trò tùy chỉnh cũng đòi hỏi thẩm quyền gán vai trò dự phòng tích hợp sẵn `user` dùng cho các thành viên của vai trò đó.

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `GET` | `/api/v1/roles` | Admin (`audit:read`) | Liệt kê tất cả vai trò kèm số người dùng |
| `POST` | `/api/v1/roles` | Admin (`security:manage`) | Tạo một vai trò tùy chỉnh (`name`, `description`, `permissions`) |
| `PUT` | `/api/v1/roles/:id` | Admin (`security:manage`) | Cập nhật một vai trò tùy chỉnh (không thể sửa vai trò tích hợp sẵn) |
| `DELETE` | `/api/v1/roles/:id` | Admin (`security:manage`) | Xóa một vai trò tùy chỉnh (không thể xóa vai trò tích hợp sẵn; người dùng bị ảnh hưởng trở về vai trò `user`) |

Các quyền hạn có sẵn (17): `tools:use`, `files:own`, `files:all`, `apikeys:own`, `apikeys:all`, `pipelines:own`, `pipelines:all`, `settings:read`, `settings:write`, `users:manage`, `teams:manage`, `features:manage`, `system:health`, `audit:read`, `compliance:manage`, `webhooks:manage`, `security:manage`.

## Nhật ký kiểm toán {#audit-log}

Endpoint chỉ dành cho admin để xem lại các hành động liên quan đến bảo mật.

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `GET` | `/api/v1/audit-log` | Admin (`audit:read`) | Nhật ký kiểm toán phân trang với bộ lọc tùy chọn |

Các tham số truy vấn:

| Tham số | Mô tả |
|-----------|-------------|
| `page` | Số trang (mặc định: 1) |
| `limit` | Số mục mỗi trang (mặc định: 50, tối đa: 100) |
| `action` | Lọc theo loại hành động (ví dụ `ROLE_CREATED`, `ROLE_DELETED`) |
| `ip` | Lọc theo địa chỉ IP nguồn |
| `from` | Lọc các mục sau ngày ISO 8601 này |
| `to` | Lọc các mục trước ngày ISO 8601 này |

## Phân tích {#analytics}

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `GET` | `/api/v1/config/analytics` | Công khai | Lấy cấu hình phân tích có hiệu lực (khóa PostHog, Sentry DSN, tỷ lệ lấy mẫu). Khóa, DSN và ID instance để trống khi phân tích bị tắt, dù từ việc nướng lúc biên dịch hay từ cài đặt `analyticsEnabled` của instance. |
| `POST` | `/api/v1/feedback` | Xác thực | Gửi phản hồi rõ ràng của người dùng đến dự án PostHog đã cấu hình dưới dạng `feedback_submitted`. Route tuân thủ cổng phân tích, giới hạn tốc độ gửi, loại bỏ các trường liên hệ trừ khi `contactOk` là true, và không bao giờ nhận nội dung tệp, tên tệp, đường dẫn tải lên hoặc văn bản lỗi riêng tư thô. Khi phân tích bị tắt, nó trả về `{ "ok": true, "accepted": false }`. |
| `PUT` | `/api/v1/settings` | Admin (`settings:write`) | Đặt tùy chọn từ chối trên toàn instance. Gửi một thân JSON `{ "analyticsEnabled": "false" }` để tắt phân tích cho tất cả mọi người, hoặc `"true"` để bật lại. |

## Tính năng / Bundle AI {#features-ai-bundles}

Quản lý các bundle tính năng AI (cài đặt/gỡ cài đặt các gói mô hình AI trong môi trường Docker). Ưu tiên endpoint cài đặt ở cấp công cụ khi bật một công cụ từ tự động hóa tùy chỉnh: một số công cụ AI cần nhiều hơn một bundle dùng chung, và endpoint này bỏ qua các bundle đã cài đặt trong khi chỉ xếp hàng những bundle còn thiếu.

OCR là một cải tiến tùy chọn thay vì phụ thuộc cứng. Cấp `fast` Tesseract của nó hoạt động mà không cần gói; `POST /api/v1/admin/features/ocr/install` cài đặt gói RapidOCR đã ký cho `balanced` và `best` trên Linux amd64 hoặc arm64. Thời gian chạy OCR chính xác sử dụng CPU trên máy chủ chỉ dành cho CPU và NVIDIA, đồng thời yêu cầu ít nhất 4 GiB bộ nhớ hiệu dụng (giới hạn vùng chứa cgroup được định cấu hình, nếu không thì bộ nhớ máy chủ). SnapOtter báo cáo lý do tương thích `requiredMemoryBytes`, `effectiveMemoryBytes` và `insufficient-memory`, đồng thời từ chối cài đặt không tương thích trước khi tải xuống. Yêu cầu bộ nhớ này không áp dụng cho `fast`. Gói này có khoảng 208-234 MiB để tải xuống và 409-488 MiB được cài đặt, tùy thuộc vào mục tiêu; chỉ mục đã ký liên kết các kích thước chính xác được thực thi trong quá trình cài đặt.

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `GET` | `/api/v1/features` | Xác thực | Liệt kê tất cả bundle tính năng và trạng thái cài đặt của chúng |
| `POST` | `/api/v1/admin/features/:bundleId/install` | Admin (`features:manage`) | Cài đặt một bundle tính năng (bất đồng bộ, trả về `jobId` để theo dõi tiến trình) |
| `POST` | `/api/v1/admin/tools/:toolId/features/install` | Admin (`features:manage`) | Cài đặt mọi bundle mà một công cụ cần; trả về trạng thái đã xếp hàng/đã bỏ qua theo từng bundle |
| `POST` | `/api/v1/admin/features/:bundleId/uninstall` | Admin (`features:manage`) | Gỡ cài đặt một bundle tính năng và dọn dẹp các tệp mô hình |
| `GET` | `/api/v1/admin/features/disk-usage` | Admin (`features:manage`) | Lấy tổng dung lượng đĩa của các mô hình AI |
| `POST` | `/api/v1/admin/features/import` | Quản trị viên (`features:manage`) | Nhập gói AI kế thừa (`file`) hoặc bản phát hành OCR ngoại tuyến đã ký (`index` cộng với `archive`) |

Quá trình nhập OCR được air-gapped phải bao gồm `ocr-runtime-index.json` đã ký của bản phát hành và kho lưu trữ nền tảng phù hợp. SnapOtter áp dụng cùng chữ ký Ed25519, hàm băm giả, khả năng tương thích, trích xuất và kiểm tra khói được sử dụng trong quá trình cài đặt trực tuyến:

```bash
curl -X POST http://localhost:1349/api/v1/admin/features/import \
  -H "Authorization: Bearer <admin-token>" \
  -F "index=@ocr-runtime-index.json" \
  -F "archive=@ocr-linux-amd64-cpu-py312.tar.gz"
```

Sử dụng kho lưu trữ `linux-arm64-cpu-py312` trên arm64. Một tạo phẩm đã được ký cho một mục tiêu khác sẽ bị từ chối thay vì được cài đặt.

## Thao tác quản trị {#admin-operations}

Các endpoint vận hành cho quan sát, hỗ trợ, báo cáo sử dụng và trạng thái sao lưu.

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `GET` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Đọc mức log lúc chạy hiện tại |
| `POST` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Thay đổi mức log lúc chạy (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, hoặc `silent`) |
| `GET` | `/api/v1/metrics` | Admin (`system:health`) | Số liệu Prometheus ở định dạng văn bản |
| `GET` | `/api/v1/admin/support-bundle` | Admin (`system:health`) | Tải một bundle hỗ trợ chẩn đoán đã ẩn thông tin dưới dạng ZIP |
| `GET` | `/api/v1/admin/usage` | Admin (`audit:read`) | Dữ liệu bảng điều khiển sử dụng, với tham số truy vấn `days` tùy chọn |
| `GET` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Đọc metadata sao lưu gần nhất và trạng thái mới cũ |
| `POST` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Ghi nhận một lần sao lưu đã hoàn tất (`type`, `sizeBytes` tùy chọn, `notes` tùy chọn) |

## API Enterprise {#enterprise-apis}

Các route này bị khóa theo giấy phép của tính năng enterprise liên quan. Chúng vẫn yêu cầu quyền hạn SnapOtter được liệt kê.

**Quản trị viên tích hợp sẵn có đầy đủ quyền** nghĩa là chủ thể đã xác thực có vai trò `admin` và toàn bộ tập quyền quản trị viên có hiệu lực. Phạm vi khóa API thiếu bất kỳ quyền quản trị viên nào sẽ không đủ điều kiện.

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `GET` | `/api/v1/enterprise/audit/export` | Admin (`audit:read`) | Xuất các mục kiểm toán dưới dạng JSON hoặc CSV với bộ lọc |
| `GET` | `/api/v1/enterprise/config/export` | Quản trị viên tích hợp sẵn có đầy đủ quyền | Xuất cấu hình instance, vai trò tùy chỉnh và nhóm đã ẩn thông tin |
| `POST` | `/api/v1/enterprise/config/import` | Quản trị viên tích hợp sẵn có đầy đủ quyền | Nhập cấu hình, với chạy thử tùy chọn |
| `GET` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Đọc danh sách cho phép CIDR đã cấu hình |
| `PUT` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Cập nhật danh sách cho phép CIDR với cơ chế ngăn tự khóa mình ra ngoài |
| `GET` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Liệt kê các lệnh giữ pháp lý của người dùng và nhóm |
| `PUT` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Áp dụng hoặc gỡ bỏ lệnh giữ pháp lý cho một người dùng hoặc nhóm |
| `POST` | `/api/v1/enterprise/scim/token` | Quản trị viên tích hợp sẵn có đầy đủ quyền | Tạo một token bearer SCIM, chỉ trả về một lần |
| `DELETE` | `/api/v1/enterprise/scim/token` | Quản trị viên tích hợp sẵn có đầy đủ quyền | Thu hồi token bearer SCIM hiện tại |
| `GET` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | Đọc cấu hình chuyển tiếp SIEM |
| `PUT` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | Cập nhật cấu hình chuyển tiếp SIEM |
| `GET` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Liệt kê các đích webhook |
| `POST` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Tạo một đích webhook |
| `PUT` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Cập nhật một đích webhook |
| `DELETE` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Xóa một đích webhook |
| `POST` | `/api/v1/enterprise/webhooks/:index/test` | Admin (`webhooks:manage`) | Gửi một payload webhook thử nghiệm |
| `POST` | `/api/v1/enterprise/users/:id/export` | Admin (`compliance:manage`) | Bắt đầu một tác vụ xuất dữ liệu người dùng GDPR |
| `GET` | `/api/v1/enterprise/users/:id/export/:jobId` | Admin (`compliance:manage`) | Đọc trạng thái xuất GDPR và URL tải xuống |
| `DELETE` | `/api/v1/enterprise/users/:id/purge` | Admin (`compliance:manage`; thẩm quyền với mục tiêu) | Xóa vĩnh viễn dữ liệu của một người dùng sau khi xác nhận |
| `DELETE` | `/api/v1/enterprise/teams/:id/purge` | Admin (`compliance:manage`; thẩm quyền với tất cả thành viên) | Xóa vĩnh viễn dữ liệu của một nhóm sau khi xác nhận |
| `GET` | `/api/v1/admin/version` | Admin (`system:health`) | Đọc metadata phiên bản của app, build, Node và schema |
| `GET` | `/api/v1/admin/migrations/pending` | Admin (`system:health`) | So sánh các migration được đóng gói với các migration đã áp dụng |
| `GET` | `/api/v1/admin/upgrade-check` | Admin (`system:health`) | Chạy các kiểm tra sẵn sàng nâng cấp |

### SCIM 2.0 {#scim-2-0}

Các endpoint khám phá SCIM là công khai. Các endpoint người dùng và nhóm yêu cầu token bearer SCIM được tạo ở trên. Các token cũ không có phiên bản không còn hợp lệ và phải được quản trị viên tích hợp sẵn có đầy đủ quyền cấp lại dưới dạng token `so_scim_v2_...`.

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `GET` | `/api/v1/scim/v2/ServiceProviderConfig` | Công khai | Khả năng của máy chủ SCIM |
| `GET` | `/api/v1/scim/v2/Schemas` | Công khai | Khám phá schema SCIM |
| `GET` | `/api/v1/scim/v2/ResourceTypes` | Công khai | Khám phá loại tài nguyên SCIM |
| `GET` | `/api/v1/scim/v2/Users` | Token SCIM | Liệt kê người dùng, với bộ lọc SCIM tùy chọn |
| `POST` | `/api/v1/scim/v2/Users` | Token SCIM | Tạo một người dùng |
| `GET` | `/api/v1/scim/v2/Users/:id` | Token SCIM | Lấy một người dùng |
| `PUT` | `/api/v1/scim/v2/Users/:id` | Token SCIM | Thay thế một người dùng |
| `DELETE` | `/api/v1/scim/v2/Users/:id` | Token SCIM | Vô hiệu hóa mềm một người dùng |
| `GET` | `/api/v1/scim/v2/Groups` | Token SCIM | Liệt kê nhóm dưới dạng nhóm SCIM |
| `POST` | `/api/v1/scim/v2/Groups` | Token SCIM | Tạo một nhóm |
| `GET` | `/api/v1/scim/v2/Groups/:id` | Token SCIM | Lấy một nhóm |
| `PUT` | `/api/v1/scim/v2/Groups/:id` | Token SCIM | Thay thế một nhóm và thành viên nhóm |
| `DELETE` | `/api/v1/scim/v2/Groups/:id` | Token SCIM | Xóa một nhóm |

## Mẫu Meme {#meme-templates}

API hỗ trợ cho công cụ trình tạo meme.

| Phương thức | Đường dẫn | Quyền truy cập | Mô tả |
|--------|------|--------|-------------|
| `GET` | `/api/v1/meme-templates` | Xác thực | Liệt kê tất cả mẫu meme có sẵn kèm vị trí các ô văn bản |
| `GET` | `/api/v1/meme-templates/full/:filename` | Xác thực | Phục vụ ảnh mẫu kích thước đầy đủ |
| `GET` | `/api/v1/meme-templates/thumbs/:filename` | Xác thực | Phục vụ hình thu nhỏ của mẫu |
| `GET` | `/api/v1/meme-templates/fonts/:filename` | Xác thực | Phục vụ tệp phông chữ dùng để hiển thị văn bản meme |

## Phản hồi lỗi {#error-responses}

Mọi lỗi đều trả về JSON:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

| Trạng thái | Ý nghĩa |
|--------|---------|
| 400 | Request không hợp lệ / xác thực thất bại |
| 401 | Chưa xác thực |
| 403 | Không đủ quyền hạn |
| 404 | Không tìm thấy tài nguyên |
| 413 | Tệp quá lớn (xem `MAX_UPLOAD_SIZE_MB`) |
| 422 | Xử lý thất bại sau khi xác thực |
| 429 | Bị giới hạn tốc độ (xem `RATE_LIMIT_PER_MIN`) |
| 409 | Bundle tính năng AI cần thiết chưa được cài đặt (`FEATURE_NOT_INSTALLED`) |
| 500 | Lỗi máy chủ nội bộ |
| 503 | Máy chủ không thể lưu tệp tải lên hoặc kết quả, hoặc không thể chạy công cụ xử lý cần thiết. `code` cho biết trường hợp nào. Lỗi lưu trữ là một trong các mã `workspace-cap` (tệp tải lên không vừa với dung lượng lưu trữ còn lại của không gian làm việc), `disk-free-floor` (đĩa dưới ngưỡng dung lượng trống), `storage-full`, `storage-not-writable`, `storage-write-failed` hoặc `storage-unavailable` (không thể kết nối tới hệ thống tệp cục bộ hoặc dịch vụ S3). `ENGINE_UNAVAILABLE` nghĩa là bộ giải mã, ffprobe hoặc qpdf không thể chạy. Hãy thử lại sau một lát. Lỗi lưu trữ sẽ hết khi dung lượng được giải phóng hoặc dịch vụ lưu trữ phục hồi; `ENGINE_UNAVAILABLE` sẽ hết khi quản trị viên sửa chữa hoặc cài đặt lại công cụ xử lý. |
