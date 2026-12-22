---
description: "Thay đổi kích thước ảnh theo pixel, phần trăm, kích thước vật lý tại DPI đã chọn hoặc với các chế độ vừa khít."
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: 9f0ffa42015a
i18n_hash_version: 2
---

# Thay đổi kích thước ảnh {#resize}

Thay đổi kích thước ảnh bằng cách chỉ định kích thước pixel chính xác, kích thước vật lý tính bằng xen-ti-mét, mi-li-mét hoặc inch tại DPI đã chọn, hệ số tỷ lệ phần trăm, hoặc một chế độ vừa khít kiểm soát cách ảnh thích ứng với kích thước đích.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/resize`

Chấp nhận multipart form data với một tệp ảnh và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| width | number | Không | - | Chiều rộng đích tính bằng pixel khi `unit` là `px` (tối đa 16383), hoặc kích thước vật lý theo đơn vị đã chọn |
| height | number | Không | - | Chiều cao đích tính bằng pixel khi `unit` là `px` (tối đa 16383), hoặc kích thước vật lý theo đơn vị đã chọn |
| unit | string | Không | `"px"` | Đơn vị cho `width` và `height`: `px`, `cm`, `mm` hoặc `in`. Đơn vị vật lý được chuyển sang pixel tại `dpi` và không thể kết hợp với `percentage` hoặc `preset` |
| dpi | integer | Không | `300` | Độ phân giải in dùng để chuyển đổi đơn vị vật lý và được ghi vào tệp đầu ra, từ 1 đến 2400 |
| fit | string | Không | `"contain"` | Cách ảnh vừa với kích thước: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | Không | `false` | Ngăn phóng to nếu ảnh nhỏ hơn đích |
| percentage | number | Không | - | Tỷ lệ theo phần trăm (ví dụ 50 để bằng nửa kích thước) |
| preset | string | Không | - | ID canvas mạng xã hội trong danh sách bên dưới. Đặt chiều rộng và chiều cao, và đặt `fit` mặc định là `cover`. |
| background | string | Không | - | Màu đệm hex sáu chữ số cho `fit: "contain"` (ví dụ `"#ffffff"`). Nếu không có, các định dạng có alpha vẫn trong suốt còn JPEG được đệm màu đen. |

Phải cung cấp ít nhất một trong `width`, `height`, `percentage`, hoặc `preset`. Preset đã quyết định kích thước, nên không thể gửi cùng `width`, `height` hoặc `percentage`.

### Các chế độ vừa khung {#fit-modes}

- **contain** - Thay đổi kích thước để vừa trong phạm vi kích thước, giữ tỷ lệ khung hình (có thể để lại khoảng trống)
- **cover** - Thay đổi kích thước để phủ kín kích thước, giữ tỷ lệ khung hình (có thể cắt)
- **fill** - Kéo giãn để khớp chính xác kích thước (bỏ qua tỷ lệ khung hình)
- **inside** - Giống `contain`, nhưng chỉ thu nhỏ, không bao giờ phóng to
- **outside** - Giống `cover`, nhưng chỉ thu nhỏ, không bao giờ phóng to

### Preset mạng xã hội {#social-media-presets}

`preset` đặt tên một canvas của nền tảng và cung cấp chính xác chiều rộng và chiều cao, nên bạn không cần tự tính pixel. Chỉ dùng preset thì ảnh lấp đầy canvas bằng cách cắt (`fit: "cover"`). Đặt `fit: "contain"` để chừa viền thay vào đó, và đặt `background` để chọn màu đệm. API từ chối ID preset không xác định.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### Kích thước vật lý {#physical-sizes}

Đặt `unit` thành `cm`, `mm` hoặc `in` để cung cấp `width` và `height` dưới dạng kích thước in thay vì lưới pixel. Mỗi cạnh được chuyển sang pixel tại `dpi` bằng `Math.round`, nên 3,5 cm tại 300 DPI thành 413 px. Chỉ định một chiều và chiều còn lại sẽ theo tỷ lệ khung hình của nguồn, giống hệt chế độ pixel.

Chế độ vật lý áp dụng giới hạn 16383 pixel mỗi cạnh và mức trần tổng pixel cho kích thước đã chuyển đổi, không phải cho con số bạn gửi. Chế độ này ghi DPI vào thẻ mật độ của tệp đầu ra, để tệp in đúng kích thước bạn yêu cầu. `dpi` mặc định là 300 và chấp nhận số nguyên từ 1 đến 2400.

Kích thước vật lý không thể kết hợp với `percentage` hoặc `preset`. Nó cũng bị từ chối với APNG động, TIFF nhiều trang và các định dạng đầu ra không thể lưu thẻ mật độ (WebP, GIF, AVIF, JXL). Hãy chuyển tệp sang PNG, JPEG hoặc TIFF trước, hoặc thay đổi kích thước theo pixel.

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

Thay đổi kích thước theo phần trăm:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

Thay đổi kích thước đến kích thước in:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Ghi chú {#notes}

- Kích thước tối đa là 16383 pixel trên mỗi trục (giới hạn Sharp/libvips).
- Định dạng đầu ra khớp với định dạng đầu vào. Các đầu vào HEIC, RAW, PSD và SVG được tự động giải mã trước khi xử lý.
- Hướng EXIF được tự động áp dụng trước khi thay đổi kích thước.
- Cờ `withoutEnlargement` hữu ích cho xử lý hàng loạt khi một số ảnh có thể đã nhỏ hơn đích.
