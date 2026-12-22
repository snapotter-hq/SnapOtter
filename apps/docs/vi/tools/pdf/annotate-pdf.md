---
description: "Thêm hộp văn bản, hình chữ nhật và đường thẳng vào bất kỳ vị trí nào trên PDF."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: d4ce607f6250
i18n_hash_version: 2
---

# Chú thích PDF {#annotate-pdf}

Thêm văn bản, hình chữ nhật và đường thẳng mới vào các trang của một PDF. Trong ứng dụng, nhấp **Thêm văn bản và hình**, chọn một công cụ rồi kéo trên trang. Chọn một mục để đổi văn bản, phông chữ, cỡ chữ, màu, màu nền hoặc độ dày nét của nó.

Công cụ này chỉ thêm nội dung mới. Chỉnh sửa văn bản đã có trong PDF không được hỗ trợ. Để xóa văn bản hiện có, hãy dùng [Redact PDF](/vi/tools/pdf/redact-pdf).

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

Chấp nhận multipart form data gồm một tệp PDF và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| items | object[] | Có | - | 1-200 mục cần vẽ. Mỗi mục có `kind` là `text`, `rect` hoặc `line`, cùng các trường vị trí đặt bên dưới |

Mỗi mục mang một vị trí đặt, dùng cùng tỉ lệ trang như [Sign PDF](/vi/tools/pdf/sign-pdf):

| Trường | Kiểu | Mô tả |
|-------|------|-------------|
| page | integer | Chỉ số trang PDF bắt đầu từ 0 |
| x, y | number | Góc trên bên trái theo tỉ lệ của trang như được hiển thị (đã áp dụng xoay trang và crop box) |
| w, h | number | Chiều rộng và chiều cao theo tỉ lệ của trang |

Mục văn bản (`kind: "text"`):

| Trường | Kiểu | Mặc định | Mô tả |
|-------|------|---------|-------------|
| text | string | - | Tối đa 2000 ký tự. Chỉ chữ cái Latin, chữ số và dấu câu thông dụng |
| fontSize | number | `12` | Cỡ chữ tính bằng point, 4-144. Văn bản tràn khỏi hộp sẽ được thu nhỏ cho đến khi vừa |
| font | string | `"helv"` | `helv` (không chân), `tiro` (có chân) hoặc `cour` (monospace) |
| bold | boolean | `false` | Dùng kiểu đậm |
| color | string | `"#000000"` | Màu hex |

Mục hình chữ nhật (`kind: "rect"`): `color` (đường viền, mặc định `#000000`), `fill` (màu hex hoặc `null`, mặc định `null`) và `strokeWidth` (point, 0-24, mặc định `2`).

Mục đường thẳng (`kind: "line"`): `color`, `strokeWidth` (point, 0.25-24, mặc định `2`) và `flip`. Một đường chạy từ góc trên bên trái của hộp đến góc dưới bên phải; `flip: true` cho nó chạy từ dưới bên trái lên trên bên phải.

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Ghi chú {#notes}

- Định dạng đầu vào được chấp nhận: `.pdf`.
- Đây là công cụ nhanh (đồng bộ) và trả kết quả trực tiếp.
- Các mục được ghi vào nội dung trang, nên không thể chỉnh sửa lại sau đó trong trình xem PDF.
- Văn bản dùng các phông chữ PDF chuẩn, nên không phụ thuộc vào phông chữ cài trên máy chủ. Các ký tự ngoài dải Latin bị từ chối với lỗi 400.
- Trang bị xoay và trang có crop box lệch đều được xử lý: vị trí đặt là tỉ lệ của trang như trình xem hiển thị.
