---
description: "Xóa bảo vệ trang tính và sổ làm việc khỏi tệp Office, hoặc giải mã tệp bằng mật khẩu đã biết."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 1436971a96c8
i18n_hash_version: 2
---

# Mở khóa tệp Office {#unlock-office}

Xóa bảo vệ trang tính và sổ làm việc khỏi tệp Excel, hoặc giải mã tệp .xlsx, .docx hay .pptx khi bạn biết mật khẩu.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Chấp nhận dữ liệu biểu mẫu multipart với tệp Office và trường JSON `settings` .

## Parameters {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| password | string | No | - | Mật khẩu để giải mã tệp được mã hóa (1-256 ký tự) |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Notes {#notes}

- Bảo vệ trang tính và sổ làm việc không phải là mã hóa. Để trống mật khẩu để xóa bảo vệ mà không cần mật khẩu.
- Với tệp được mã hóa bằng mật khẩu mở, nhập mật khẩu đó vào trường cài đặt.
- Chỉ các phần tử bảo vệ bị xóa. Giá trị ô, công thức, kiểu dáng và quan hệ giữ nguyên.
- Mật khẩu sai trả về lỗi 400 và không tạo tệp đầu ra.
- Tệp .xls, .doc và .ppt cũ dùng định dạng nhị phân khác và không được hỗ trợ.
