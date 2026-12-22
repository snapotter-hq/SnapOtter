---
description: "Cắt chữ ký theo vùng mực, đặt khung pixel chính xác và giữ dung lượng dưới giới hạn KB."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: 24593a582325
i18n_hash_version: 2
---

# Chữ ký cho biểu mẫu {#signature-for-forms}

Biến ảnh chụp hoặc bản quét chữ ký thành một ảnh sạch, đúng kích thước cho biểu mẫu trực tuyến. Công cụ phân ngưỡng bản quét thành mực và giấy, cắt phần lề trống, đặt mực vừa vào khung bạn chọn, rồi nén kết quả dưới giới hạn dung lượng.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Nhận dữ liệu biểu mẫu multipart gồm một tệp ảnh và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| width | integer | Không | `140` | Chiều rộng của khung chữ ký tính bằng pixel |
| height | integer | Không | `60` | Chiều cao của khung chữ ký tính bằng pixel |
| background | string | Không | `"white"` | `white` giữ nền trắng không trong suốt; `transparent` chỉ giữ mực và buộc đầu ra là PNG |
| format | string | Không | `"png"` | `png` hoặc `jpeg`. Nền trong suốt luôn trả về PNG |
| maxSizeKb | number | Không | `10` | Dung lượng tệp lớn nhất mà công cụ được trả về, tính bằng KB (1 KB = 1000 byte), tối đa 10240 |
| threshold | integer | Không | `180` | Ngưỡng cắt từ 1 đến 254. Các pixel tối hơn mức này được tính là mực |

### Công cụ làm gì {#what-the-tool-does}

- Trải phần trong suốt lên nền trắng, chuyển ảnh sang thang xám và phân ngưỡng tại `threshold`.
- Tìm vùng mực và cắt phần giấy xung quanh.
- Đặt phần mực đã cắt vừa vào khung `width` x `height` mà không kéo giãn, nên tỷ lệ khung hình được giữ nguyên. Phần còn lại của khung vẫn là màu trắng hoặc trong suốt.
- Nén kết quả xuống dưới `maxSizeKb` mà không thu nhỏ khung.

## Ví dụ yêu cầu {#example-request}

Một PNG trong suốt trong khung 140 x 60, dưới 10 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` báo vùng mực trước khi được đặt vừa vào đầu ra.
- `formatChanged` là `true` khi một yêu cầu JPEG bị chuyển thành PNG do nền trong suốt.

## Ghi chú {#notes}

- Nếu không có pixel nào đủ tối tại `threshold`, yêu cầu thất bại với `NO_SIGNATURE_INK`. Hãy tăng ngưỡng hoặc tải lên bản quét đậm hơn.
- Nếu không thể xuống dưới `maxSizeKb` mà không thu nhỏ khung, yêu cầu thất bại với `TARGET_SIZE_UNREACHABLE`. Hãy tăng `maxSizeKb` hoặc dùng khung nhỏ hơn.
- Một yêu cầu `jpeg` kèm `background: "transparent"` trả về PNG và đặt `formatChanged` thành `true`.
