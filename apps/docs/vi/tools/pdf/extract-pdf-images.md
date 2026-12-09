---
description: "Trích xuất các hình ảnh mà PDF nhúng ở độ phân giải gốc."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: d3868add1495
i18n_hash_version: 2
---

# Trích xuất ảnh từ PDF {#extract-pdf-images}

Lấy các đối tượng hình ảnh lưu trong PDF ra thành các tệp ảnh riêng, ở độ phân giải mà nhà xuất bản đã nhúng. Việc này khác với [PDF sang ảnh](/vi/tools/pdf/pdf-to-image): công cụ đó raster hóa toàn bộ trang ở DPI bạn chọn, còn công cụ này trả về ảnh gốc và bỏ lại bố cục trang.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

Nhận dữ liệu biểu mẫu multipart với một tệp PDF và trường JSON `settings` tùy chọn.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| pages | string | Không | `"all"` | Các trang cần đọc: `all` hoặc danh sách như `1-3, 5, 8-10` |
| minSize | integer | Không | `0` | Bỏ qua ảnh hẹp hơn hoặc thấp hơn số pixel này (0-16383). 0 giữ mọi kích thước |
| format | string | Không | `"original"` | `original` giữ các byte lưu trong PDF. `png` hoặc `jpg` mã hóa lại từng ảnh |

## Yêu cầu mẫu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## Phản hồi mẫu {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## Ghi chú {#notes}

- Một hình ảnh trong tệp thường là nhiều đối tượng hình ảnh, vì mặt nạ mềm (độ trong suốt) là đối tượng thứ hai. Mặt nạ được hợp nhất vào kênh alpha của ảnh, nên mỗi hình ảnh nhìn thấy chỉ ra một lần.
- Một hình ảnh đặt trên nhiều trang chỉ được trích xuất một lần. `duplicates` đếm các lần lặp bị bỏ qua.
- `original` giữ byte của nhà xuất bản khi chúng dùng được độc lập. Luồng CMYK, màu chỉ mục, mặt nạ mềm và các định dạng luồng mà trình xem không mở được sẽ được giải mã và ghi thành PNG.
- Đầu ra là ZIP khi trích xuất nhiều hơn một ảnh. Một ảnh duy nhất trả về dưới dạng chính tệp ảnh đó.
- Mỗi ảnh giới hạn 100 megapixel, và một lần chạy dừng ở 1000 ảnh hoặc 512 MB dữ liệu ảnh.
- Công cụ này cần PyMuPDF trong image của máy chủ. Nó có trong image chính thức, và API trả lời `503 ENGINE_UNAVAILABLE` khi một bản dựng tùy chỉnh bỏ nó ra.
