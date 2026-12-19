---
description: "Đặt hoặc kiểm tra độ phân giải in (DPI) của ảnh."
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: fa87d6e17ded
i18n_hash_version: 2
---

# Đặt DPI cho ảnh {#image-dpi}

Đặt độ phân giải in được lưu trong ảnh, hoặc lấy mẫu lại các pixel để ảnh giữ nguyên kích thước vật lý ở độ phân giải mới. Phản hồi cũng báo mật độ mà tệp mang trước khi thay đổi.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

Nhận dữ liệu biểu mẫu multipart gồm một tệp ảnh và một trường JSON `settings`.

## Tham số {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| dpi | integer | No | `300` | Độ phân giải in tính bằng số chấm trên mỗi inch (1-2400) |
| mode | string | No | `"metadataOnly"` | `metadataOnly` chỉ đổi thẻ; `resample` co giãn các pixel để kích thước in giữ nguyên |

### Chế độ {#modes}

- `metadataOnly` ghi một thẻ mật độ mới và không động đến pixel nào. Kích thước in thay đổi, còn số pixel thì không.
- `resample` co giãn các pixel để giữ nguyên kích thước vật lý ở độ phân giải mới. Nếu đầu vào không có mật độ thì không có kích thước vật lý nào để giữ, nên công cụ chỉ ghi thẻ mà không lấy mẫu lại.

Một ảnh JPEG 3000 x 2000 gắn thẻ 72 DPI được in ở 41,7 x 27,8 inch. Lấy mẫu lại ảnh đó lên 300 DPI cần 12.500 x 8.333 pixel, vượt quá giới hạn 67.108.864 pixel, nên hướng hữu ích là giảm xuống. Lấy mẫu lại tệp đó xuống 36 DPI cho ra 1.500 x 1.000 pixel và giữ nguyên kích thước in.

PNG, JPEG và TIFF có lưu mật độ. WebP, GIF, AVIF và JXL âm thầm bỏ giá trị này, nên công cụ từ chối chúng với `DPI_UNSUPPORTED_FORMAT`.

TIFF nhiều trang giữ nguyên mọi trang ở chế độ `metadataOnly`. `resample` bị từ chối với tệp nhiều trang vì thẻ mật độ áp dụng cho toàn tệp, và yêu cầu thất bại với `INVALID_SETTINGS`.

APNG hoạt ảnh bị từ chối vì đổi mật độ sẽ làm phẳng hoạt ảnh thành một khung hình. Hãy chuyển nó sang PNG tĩnh trước.

## Ví dụ yêu cầu {#example-request}

Đặt thẻ thành 300 DPI mà không động đến pixel:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` là `null` khi đầu vào không mang mật độ.
- `resampled` là `true` chỉ khi `mode` là `resample` và các pixel đã được co giãn.

## Ghi chú {#notes}

- `metadataOnly` là mặc định an toàn: nó không bao giờ đổi pixel và không nén lại ảnh.
- Việc lấy mẫu lại cũng tuân theo giới hạn 16.383 pixel mỗi cạnh và giới hạn số pixel đầu ra, và thất bại với `RESULT_TOO_LARGE` khi ảnh sau khi co giãn vượt quá một trong hai giới hạn.
- Mật độ tối đa là 2400 DPI.
- Đầu ra giữ nguyên định dạng của đầu vào.
