---
description: "Chuyển đổi ảnh GIF động thành video MP4, WebM hoặc MOV."
i18n_source_hash: c3737b31146d
i18n_provenance: human
i18n_output_hash: cc47385043bb
---

# GIF sang video {#gif-to-video}

Chuyển đổi ảnh GIF động thành file video MP4, WebM hoặc MOV gọn nhẹ.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/video/gif-to-video`

Nhận multipart form data gồm một file GIF và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| format | string | Không | `"mp4"` | Định dạng đầu ra: `mp4`, `webm`, `mov` |

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/gif-to-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@animation.gif" \
  -F 'settings={"format": "mp4"}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/animation.mp4",
  "originalSize": 8500000,
  "processedSize": 950000
}
```

## Ghi chú {#notes}

- Chuyển đổi GIF sang video thường giảm kích thước file 80-90% trong khi vẫn giữ nguyên chất lượng hình ảnh.
- Chỉ chấp nhận file GIF động. Ảnh tĩnh nên dùng công cụ Convert của hình ảnh.
- MP4 và MOV dùng mã hóa H.264, WebM dùng VP9.
