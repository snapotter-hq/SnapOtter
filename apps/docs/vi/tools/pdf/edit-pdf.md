---
description: "Chỉnh sửa PDF trong trình duyệt hoặc qua API: sửa văn bản, chú thích, điền biểu mẫu, ký, biên tập (redact) và sắp xếp lại trang."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: 458832ad5626
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

Một trình chỉnh sửa PDF đầy đủ. Trong ứng dụng web, nó mở tại `/pdf-editor` và bao gồm sửa văn bản có sẵn, thêm văn bản và hình ảnh, chú thích và bình luận, điền và tạo biểu mẫu, chữ ký trực quan và chữ ký bằng chứng chỉ, biên tập (redaction), quản lý trang, bookmark, siêu dữ liệu, đầu trang, chân trang, số Bates, hình mờ, tùy chọn xuất và so sánh hai tệp PDF. Xem [hướng dẫn PDF Editor](/vi/guide/pdf-editor) để biết mọi tính năng, phím tắt và các giới hạn.

Mỗi lần lưu được dựng trên máy chủ từ một tài liệu chỉnh sửa, nên tệp PDF tải xuống không bao giờ đến từ trình duyệt.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

Chấp nhận dữ liệu biểu mẫu multipart. Đây là một route tùy chỉnh: các chỉnh sửa nằm trong trường JSON `ops` thay cho trường `settings` tiêu chuẩn.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| ops | chuỗi JSON hoặc phần tệp | Có | - | Tài liệu chỉnh sửa (phiên bản 1). Gửi dưới dạng phần tệp khi nó lớn hơn 1 MB |
| sessionId | string | Một trong `sessionId` hoặc `file` | - | Một phiên chỉnh sửa được tạo bằng `POST /api/v1/tools/pdf/edit-pdf/session` |
| file | file | Một trong `sessionId` hoặc `file` | - | Một tệp PDF cho lần chỉnh sửa một lần, không dùng phiên. Các chỉnh sửa cần hình ảnh, PDF hoặc chứng chỉ được thêm vào thì cần một phiên |
| password | string | Không | - | Mật khẩu mở của `file` đã mã hóa |
| clientJobId | string | Không | - | ID tùy chọn để theo dõi tiến độ qua SSE |
| fileId | string | Không | - | ID thư viện tệp tùy chọn để lưu kết quả đã chỉnh sửa vào |
| saveMode | string | Không | - | `new` hoặc `overwrite`, dùng cùng `fileId` |

Các route phiên, lược đồ đầy đủ của tài liệu chỉnh sửa và một ví dụ nằm trong [tài liệu tham khảo REST API](/vi/api/rest#pdf-editor).

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

Một lần lưu không thể hoàn tất trong cửa sổ chờ đồng bộ sẽ trả về `202` kèm `jobId` và `progressUrl`. Kết nối tới `/api/v1/jobs/<jobId>/progress` và đọc cùng các trường đó từ kết quả hoàn tất.

## Ghi chú {#notes}

- Định dạng đầu vào được chấp nhận: `.pdf`.
- `warnings` liệt kê những việc lần lưu không thể làm chính xác, chẳng hạn phông chữ dự phòng hoặc một chữ ký số có sẵn mà các chỉnh sửa làm mất hiệu lực. Mỗi mục có một `code`, `objectId` mà nó liên quan và một thông điệp.
- Các giới hạn (trang, đối tượng, kích thước tài liệu chỉnh sửa, tệp đã thêm, phiên đang mở) đến từ các biến `PDF_EDITOR_*` trong [Cấu hình](/vi/guide/configuration#processing-limits).
