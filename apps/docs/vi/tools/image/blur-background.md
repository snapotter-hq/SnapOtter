---
description: "Làm mờ nền trong khi giữ chủ thể sắc nét bằng AI."
i18n_source_hash: b48c76c97662
i18n_provenance: human
i18n_output_hash: eaa5d6f604e9
i18n_hash_version: 2
---

# Làm mờ nền {#blur-background}

Làm mờ nền của một hình ảnh trong khi giữ chủ thể sắc nét. Mô hình AI tách chủ thể, làm mờ nền gốc và ghép chủ thể sắc nét lên trên.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/blur-background`

Chấp nhận dữ liệu biểu mẫu multipart với một tệp hình ảnh và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| intensity | integer | Không | `50` | Cường độ làm mờ (1-100) |
| feather | integer | Không | `0` | Bán kính làm mờ viền (0-20) |
| format | string | Không | `"png"` | Định dạng đầu ra: `png` hoặc `webp` |

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/blur-background \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"intensity": 75, "feather": 3}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Theo dõi tiến trình qua SSE tại `GET /api/v1/jobs/{jobId}/progress`. Khi công việc hoàn tất, luồng SSE phát ra một sự kiện `completed` với URL tải xuống.

## Ghi chú {#notes}

- Đây là một công cụ dựa trên AI trả về `202 Accepted` và xử lý bất đồng bộ. Kết nối tới endpoint SSE để nhận cập nhật tiến trình và kết quả cuối cùng.
- Yêu cầu cài đặt gói tính năng **background-removal**. Trả về `409` nếu gói không có sẵn.
- Giá trị cường độ cao hơn tạo hiệu ứng làm mờ mạnh hơn. Giá trị trên 80 tạo sự tách biệt kiểu bokeh rõ rệt.
- Các đầu vào HEIC, RAW, PSD và SVG được tự động giải mã trước khi xử lý.
