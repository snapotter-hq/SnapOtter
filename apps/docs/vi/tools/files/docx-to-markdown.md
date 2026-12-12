---
description: "Chuyển tài liệu Word sang Markdown, hình ảnh được giữ trong thư mục media."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 46095e6c4703
i18n_hash_version: 2
---

# Word sang Markdown {#word-to-markdown}

Biến tài liệu Word (DOCX) thành Markdown để lưu trong wiki, trang tài liệu hoặc kho Git.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Nhận dữ liệu biểu mẫu multipart kèm tệp `.docx`.

## Parameters {#parameters}

Công cụ này không có tham số nào để cấu hình. Tải lên tài liệu Word và nhận lại Markdown.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## Bạn nhận được gì {#what-you-get-back}

Tài liệu không có hình ảnh trả về một tệp `.md` duy nhất. Tài liệu có hình ảnh trả về tệp `.zip` chứa `<name>.md` và thư mục `media/`. Liên kết hình ảnh trong Markdown là tương đối, nên hãy giữ thư mục cạnh tệp.

Tiêu đề, danh sách, in đậm, in nghiêng, liên kết, khối mã và bảng được chuyển thành Markdown. Việc chuyển đổi chạy trên máy chủ bằng Pandoc.

## Notes {#notes}

- Định dạng đầu vào được chấp nhận: `.docx`.
- Tệp DOCX hỏng hoặc không đọc được sẽ bị từ chối với `400` và mã `DOCUMENT_UNREADABLE` thay vì trả về tệp rỗng.
- Chiều ngược lại, [Markdown sang Word](./markdown-to-docx) đọc các tệp `.md`.
- [PDF sang Markdown](../pdf/pdf-to-markdown) làm điều tương tự với PDF.
