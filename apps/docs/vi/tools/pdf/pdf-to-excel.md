---
description: "Trích xuất bảng trong PDF sang sổ làm việc Excel hoặc tệp CSV."
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: 619b3fdbb483
i18n_hash_version: 2
---

# PDF sang Excel {#pdf-to-excel}

Đưa các bảng trong PDF vào bảng tính. Mặc định mỗi bảng phát hiện được trở thành một trang tính riêng trong một sổ làm việc `.xlsx`, đặt tên theo trang gốc (ví dụ `Page 3 Table 1`).

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

Nhận dữ liệu biểu mẫu multipart với tệp PDF và trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Mặc định | Mô tả |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` chỉ trích xuất các bảng phát hiện được. `text` ghi một trang tính mỗi trang, mỗi dòng văn bản một hàng. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` trả về một sổ làm việc có một trang tính mỗi bảng hoặc mỗi trang. `csv` trả về một `.csv` khi chỉ có một trang tính, ngược lại trả về `.zip` với một tệp mỗi trang tính. |
| `pages` | string | mọi trang | Các trang cần đọc, cùng cú pháp với các công cụ trang khác: `1-3, 5, 8-10`. `z` là trang cuối. |

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## Ghi chú {#notes}

- Định dạng đầu vào được chấp nhận: `.pdf`.
- Đây là công cụ chạy lâu: một tệp trả về `202` kèm `jobId`, và tiến trình được truyền từ `/api/v1/jobs/{jobId}/progress`.
- Việc phát hiện bảng đọc các đường kẻ mà PDF vẽ quanh ô. Bảng chỉ phân cách bằng khoảng trắng có thể trả về với ô bị gộp hoặc tách, hoặc không trả về gì; chế độ `text` là phương án dự phòng trung thực cho những trang đó. OCR không thuộc công cụ này, nên trang quét phải qua [PDF OCR](./ocr-pdf) trước.
- Các ô được ghi dưới dạng văn bản, nên số 0 ở đầu và số tài khoản dài vẫn giữ nguyên. Sau khi mở tệp, Excel có thể đề nghị chuyển các ô trông như số.
- Với đầu ra `csv`, ô bắt đầu bằng `=`, `+`, `-` hoặc `@` được ghi kèm dấu nháy đơn ở đầu, để Excel và LibreOffice hiển thị nó dưới dạng văn bản thay vì chạy như công thức. Các số thông thường như `-3` được giữ nguyên. Đầu ra `xlsx` vốn đã lưu mọi ô dưới dạng văn bản.
- Chỉ những trang có lớp văn bản và bảng phát hiện được mới thành trang tính. Khi mọi trang đều là bản quét, yêu cầu thất bại với `NO_TEXT_LAYER` 422 kèm gợi ý OCR; khi các trang có văn bản nhưng không có bảng kẻ đường, yêu cầu thất bại với 422 nêu chế độ `text`. Các trang bị bỏ qua trong tài liệu hỗn hợp được đếm trong trường `scannedPages`.
- Các trường `sheets`, `tables` và `pages` trong phản hồi cho biết đã trích xuất được bao nhiêu.
