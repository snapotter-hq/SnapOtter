---
description: "Tạo văn bản thay thế một câu cho hình ảnh bằng mô hình BLIP cục bộ."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 85e29ea00fa8
i18n_hash_version: 2
---

# Văn bản thay thế AI {#ai-alt-text}

Mô tả một hình ảnh bằng một câu bạn có thể dán vào thuộc tính `alt`. Chú thích chạy trên máy chủ của bạn bằng mô hình Salesforce BLIP cục bộ, nên hình ảnh không rời khỏi mạng của bạn.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Nhận dữ liệu biểu mẫu multipart với một hình ảnh và chuỗi JSON `settings` tùy chọn.

## Tham số {#parameters}

| Cài đặt | Giá trị | Mặc định | Tác dụng |
|---------|---------|----------|----------|
| `length` | `short`, `medium`, `detailed` | `short` | Giới hạn mô tả khoảng 80, 140 hoặc 220 ký tự. |
| `style` | `neutral`, `descriptive` | `neutral` | Trung tính cho mô tả đơn giản. Mô tả yêu cầu khung cảnh đầy đủ hơn. |

## Yêu cầu mẫu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## Bạn nhận được gì {#what-you-get-back}

Kết quả là tệp `.txt` văn bản thuần chứa chú thích. Kết quả công việc cũng có các trường `caption`, `length`, `style` và `truncated`.

## Ghi chú {#notes}

- Chú thích do mô hình tạo ra. Hãy xem lại và chỉnh sửa trước khi xuất bản.
- Cần gói tính năng `blip-image-captioning`. Không có gói, tuyến trả về `409 FEATURE_NOT_INSTALLED`.
- Yêu cầu đầu tiên tải mô hình và có thể lâu hơn.
- Hình ảnh động được mô tả từ khung hình đầu tiên.
