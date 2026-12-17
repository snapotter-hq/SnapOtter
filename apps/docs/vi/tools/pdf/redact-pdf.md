---
description: "Xóa vĩnh viễn văn bản, hoặc bất kỳ vùng nào bạn vẽ, khỏi một PDF (biên tập ẩn thật đã xác minh)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 1dea92925403
i18n_hash_version: 2
---

# Redact PDF {#redact-pdf}

Xóa vĩnh viễn văn bản được chỉ định, hoặc bất kỳ vùng nào của trang mà bạn đánh dấu, khỏi một PDF bằng biên tập ẩn thật đã xác minh. Nội dung được biên tập ẩn hoàn toàn bị xóa khỏi tệp, không chỉ bị che bằng một hộp đen.

Trong ứng dụng, nhấp **Draw areas** để mở các trang và kéo các hộp lên mọi thứ cần xóa: văn bản, hình ảnh, nội dung quét, chữ ký. Kéo một hộp để di chuyển, hoặc kéo góc của hộp để đổi kích thước. Các vùng đã đánh dấu áp dụng cho một tệp tại một thời điểm.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

Chấp nhận dữ liệu biểu mẫu multipart với một tệp PDF và một trường JSON `settings`.

## Parameters {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| terms | string[] | Một trong `terms` hoặc `areas` | `[]` | Các chuỗi văn bản cần biên tập ẩn (tối đa 50 mục, mỗi mục tối đa 200 ký tự) |
| areas | object[] | Một trong `terms` hoặc `areas` | `[]` | Các vùng cần biên tập ẩn, tối đa 200. Mỗi vùng là `{page, x, y, w, h}`: `page` bắt đầu từ 0, còn `x`, `y`, `w`, `h` là các phần của trang như được hiển thị (gốc ở góc trên bên trái, đã áp dụng xoay trang và khung cắt) |
| fill | string | Không | `"black"` | Màu của hộp được để lại: `black` hoặc `white` |
| caseSensitive | boolean | Không | `false` | Việc so khớp có phân biệt chữ hoa chữ thường hay không |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

Che đen một vùng theo vị trí (ở đây là một hộp gần đầu trang 1):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Notes {#notes}

- Định dạng đầu vào được chấp nhận: `.pdf`.
- Đây là một công cụ nhanh (đồng bộ) trả về kết quả trực tiếp.
- Việc này thực hiện biên tập ẩn thật: văn bản khớp bị xóa khỏi luồng nội dung PDF, không chỉ bị che khuất về mặt hình ảnh.
- Trường `found` trong phản hồi cho biết có bao nhiêu lần xuất hiện của các mục đã được biên tập ẩn; `areas` là số vùng đã được áp dụng.
- Văn bản và hình ảnh dưới một vùng bị xóa: văn bản trong vùng bị xóa khỏi trang và điểm ảnh của hình ảnh ở đó bị làm trống. Kết quả được mở lại và kiểm tra, và yêu cầu thất bại nếu vẫn còn trích xuất được bất kỳ văn bản nào trong một vùng.
- Bạn có thể biên tập ẩn tối đa 50 mục và 200 vùng trong một yêu cầu. Một yêu cầu cần ít nhất một trong hai.
