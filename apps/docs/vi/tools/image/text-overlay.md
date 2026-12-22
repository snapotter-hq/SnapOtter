---
description: "Thêm lớp phủ văn bản có kiểu dáng với bóng đổ và hộp nền."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 75b9cc9efeaf
i18n_hash_version: 2
---

# Lớp phủ văn bản {#text-overlay}

Thêm văn bản có kiểu dáng vào ảnh với tùy chọn bóng đổ và hộp nền bán trong suốt. Phù hợp cho tiêu đề, chú thích, hoặc ghi chú trên ảnh.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Chấp nhận dữ liệu form multipart với một tệp ảnh và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| text | string | Có | - | Văn bản để phủ. Không có giới hạn độ dài cố định; kích thước payload cài đặt là giới hạn. |
| fontSize | number | Không | `48` | Cỡ chữ tính bằng pixel (8 đến 200) |
| color | string | Không | `"#FFFFFF"` | Màu chữ dạng hex (`#RRGGBB`) |
| position | string | Không | `"bottom"` | Vị trí đặt: `top`, `center`, `bottom`, hoặc `custom` để đặt văn bản tại `x` và `y` |
| x | number | Không | `50` | Tâm ngang của khối văn bản, tính theo phần trăm chiều rộng ảnh (0 đến 100). Chỉ dùng khi `position` là `custom` |
| y | number | Không | `50` | Tâm dọc của khối văn bản, tính theo phần trăm chiều cao ảnh (0 đến 100). Chỉ dùng khi `position` là `custom` |
| wrap | boolean | Không | `true` | Ngắt văn bản dài thành nhiều dòng |
| maxWidth | number | Không | `90` | Độ rộng tối đa của một dòng đã ngắt, tính theo phần trăm chiều rộng ảnh (10 đến 100) |
| backgroundBox | boolean | Không | `false` | Hiển thị hình chữ nhật nền bán trong suốt phía sau văn bản |
| backgroundColor | string | Không | `"#000000"` | Màu hộp nền dạng hex (`#RRGGBB`) |
| shadow | boolean | Không | `true` | Áp dụng bóng đổ phía sau văn bản |

## Ví dụ Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

Đặt tại vị trí tùy chỉnh, ngắt dòng theo nửa chiều rộng ảnh:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

Với một hộp nền:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Ví dụ Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Ghi chú {#notes}

- Với `top`, `center` hoặc `bottom`, văn bản được căn giữa theo chiều ngang. `top` và `bottom` giữ lề bằng cỡ chữ tính từ mép ảnh.
- Với `custom`, khối văn bản được căn giữa tại `x` và `y` và được giữ trong ảnh khi vừa.
- Các dòng đã ngắt được căn giữa. Một từ đơn rộng hơn `maxWidth` sẽ bị ngắt giữa các ký tự.
- Bóng đổ dùng độ lệch 2px với độ mờ 3px ở độ mờ đục màu đen 70%.
- Hộp nền trải rộng toàn bộ chiều rộng ảnh ở độ mờ đục 70% và bao phủ khối văn bản cùng phần đệm bằng 0,4 lần cỡ chữ ở phía trên và phía dưới.
- Văn bản được kết xuất bằng font sans-serif mặc định của máy chủ.
- Đầu vào GIF và WebP động được thêm văn bản lên mọi khung hình.
- Văn bản sẽ được kết xuất lớn hơn 32767 pixel ở một cạnh sẽ bị từ chối với mã 400. Hãy dùng cỡ chữ nhỏ hơn hoặc văn bản ngắn hơn.
- Định dạng đầu ra khớp với định dạng đầu vào. Đầu vào HEIC, RAW, PSD, và SVG được tự động giải mã trước khi xử lý.
