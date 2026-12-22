---
description: "Tạo hình ảnh trực quan hóa dạng sóng dưới dạng ảnh PNG từ một tệp âm thanh."
i18n_source_hash: 5480106dfe48
i18n_provenance: human
i18n_output_hash: 0ee8f9af1835
---

# Ảnh dạng sóng {#waveform-image}

Tạo hình ảnh trực quan hóa dạng sóng dưới dạng ảnh PNG từ một tệp âm thanh, với kích thước và màu sắc có thể cấu hình.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/audio/waveform-image`

Nhận dữ liệu multipart form với một tệp âm thanh và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| width | integer | Không | `1024` | Chiều rộng ảnh tính bằng pixel (256 đến 3840) |
| height | integer | Không | `256` | Chiều cao ảnh tính bằng pixel (64 đến 1080) |
| color | string | Không | `"#4f46e5"` | Màu hex của dạng sóng (ví dụ `"#4f46e5"`) |

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-image \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"width": 1920, "height": 400, "color": "#e07832"}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.png",
  "originalSize": 4500000,
  "processedSize": 45000
}
```

## Ghi chú {#notes}

- Đầu ra luôn là một ảnh PNG, bất kể định dạng âm thanh đầu vào.
- Dạng sóng được vẽ trên nền trong suốt.
- Hữu ích cho ảnh thu nhỏ, xem trước trên mạng xã hội, hoặc nhúng vào trang web.
