---
description: "Điền các trường biểu mẫu của PDF và làm phẳng kết quả."
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: cb509842bdd4
i18n_hash_version: 2
---

# Điền biểu mẫu PDF {#fill-pdf-form}

Nhập giá trị vào các trường AcroForm của PDF và theo mặc định, ghi chúng vào trang để tệp tải xuống không còn là biểu mẫu có thể chỉnh sửa.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

Chấp nhận dữ liệu biểu mẫu multipart với tệp PDF và trường JSON `settings`.

## Parameters {#parameters}

| Tham số | Loại | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| fields | object | Không | `{}` | Tên trường đến giá trị. Khóa là tên trường AcroForm của biểu mẫu, mỗi khóa tối đa 500 ký tự và ánh xạ chứa tối đa 200 mục. |
| flatten | boolean | Không | `true` | Ghi các widget đã điền vào nội dung trang. Đặt thành `false` để giữ biểu mẫu có thể chỉnh sửa. |

### Loại trường {#field-values}

| Loại trường | Giá trị |
|------------|-------|
| Văn bản và văn bản nhiều dòng | chuỗi, tối đa 20.000 ký tự |
| Hộp kiểm | boolean (`true` sẽ đánh dấu) |
| Nhóm nút chọn | chuỗi ghi tên tùy chọn đã chọn, chẳng hạn `"Yes"` |
| Hộp tổ hợp | chuỗi ghi tên tùy chọn đã chọn |
| Hộp danh sách | chuỗi, hoặc mảng chuỗi cho danh sách chọn nhiều (tối đa 100 giá trị, mỗi giá trị tối đa 2.000 ký tự) |

Tên đến từ chính PDF. Một tên được nhiều widget dùng chung sẽ xử lý cả nhóm: nhóm nút chọn nhận tùy chọn có trạng thái bật mà bạn đặt tên, và một trường lặp lại trên nhiều trang được điền trên mọi trang. Một trường được tài liệu đánh dấu là chỉ đọc sẽ được giữ nguyên và liệt kê trong `readOnly`. Một tên được yêu cầu mà tài liệu không có widget nào sẽ được liệt kê trong `unmatched`. Không thể nhập vào trường chữ ký, nên tên chữ ký được yêu cầu sẽ bị bỏ qua và báo là không khớp.

Ứng dụng web đọc cùng các tên đó khi bạn tải PDF lên: ứng dụng hiển thị mọi trường, để các trường chỉ đọc ở trạng thái tắt, bỏ qua chữ ký và gửi các giá trị có thể chỉnh sửa dưới dạng `fields`.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Notes {#notes}

- Định dạng đầu vào được chấp nhận: `.pdf`.
- Đây là công cụ nhanh (đồng bộ) trả kết quả trực tiếp.
- `flatten` mặc định là `true`. Các giá trị đã ghi vẫn hiển thị dưới dạng văn bản tĩnh và đầu ra không có trường tương tác. Với `flatten: false`, các giá trị vẫn có thể chỉnh sửa trong trình xem PDF.
- `filled` đếm số tên trường mà yêu cầu đã đặt. `unmatched` và `readOnly` liệt kê các tên được yêu cầu nhưng không được ghi.
- Biểu mẫu XFA là định dạng khác và không thể điền ở đây; yêu cầu thất bại với `XFA_FORM_UNSUPPORTED`.
- PDF không có trường điền được, kể cả bản quét không có lớp văn bản, sẽ thất bại với `NO_FORM_FIELDS`.
- Việc điền cần PyMuPDF. Khi chưa cài đặt, yêu cầu thất bại với `ENGINE_UNAVAILABLE` (503).
