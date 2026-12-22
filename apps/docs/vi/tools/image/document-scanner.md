---
description: "Tìm cạnh trang trong ảnh, sửa phối cảnh và lưu trang dưới dạng bản quét phẳng."
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: ac6485f03279
i18n_hash_version: 2
---

# Quét tài liệu {#document-scanner}

Biến ảnh chụp một trang giấy bằng điện thoại thành bản quét phẳng. Công cụ tìm cạnh trang, loại bỏ phối cảnh và trả về trang dưới dạng hình chữ nhật thẳng đứng. Bạn cũng có thể tự đặt bốn góc của trang.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

Chấp nhận dữ liệu form multipart với một tệp ảnh và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| corners | array | Không | - | Bốn góc của trang. Mỗi góc là một đối tượng `{ "x": number, "y": number }` với các giá trị từ 0 đến 100, tính theo phần trăm của khung hình. Khi bạn không đặt `corners`, công cụ sẽ tự tìm cạnh trang |
| mode | string | Không | `"color"` | Màu đầu ra: `color`, `grayscale` hoặc `black-white` |
| maxDimension | integer | Không | `2400` | Cạnh dài nhất của bản quét, tính bằng pixel (400-6000). Trang nhỏ hơn giữ nguyên kích thước |

### Chế độ {#modes}

| Chế độ | Kết quả |
|------|--------|
| `color` | Giữ nguyên màu của ảnh |
| `grayscale` | Chuyển trang sang các sắc độ xám |
| `black-white` | Chuyển mỗi pixel thành đen hoặc trắng. Công cụ tính ngưỡng cắt từ chính trang, nên chữ vẫn rõ ràng trên nền xám hoặc vàng |

## Ví dụ yêu cầu {#example-request}

Tự động tìm cạnh trang:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

Tự đặt các góc của trang, tính theo phần trăm của khung hình:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` và `height` là kích thước của bản quét, tính bằng pixel.
- `detected` là `true` khi công cụ tìm thấy cạnh trang. Giá trị là `false` khi công cụ không tìm thấy cạnh trang, và cả khi bạn đặt `corners`.
- `corners` là các góc mà công cụ đã dùng, theo thứ tự trên-trái, trên-phải, dưới-phải, dưới-trái. Các giá trị là phân số của khung hình từ 0 đến 1, không phải phần trăm. Để dùng lại chúng làm thiết lập `corners`, hãy nhân mỗi giá trị với 100.

## Ghi chú {#notes}

- Tính năng phát hiện tự động hoạt động tốt nhất khi trang nằm trước một nền trơn có độ sáng khác, ví dụ một trang giấy trắng trên mặt bàn tối màu.
- Khi không tìm thấy cạnh trang, công cụ sẽ dùng toàn bộ khung hình. Yêu cầu không thất bại, và `detected` là `false`. Để có kết quả tốt hơn, hãy tự đặt `corners`.
- Bạn có thể đưa bốn góc theo bất kỳ thứ tự nào. Công cụ sẽ sắp xếp chúng theo thứ tự trên-trái, trên-phải, dưới-phải, dưới-trái.
- Bốn góc phải là các điểm khác nhau và phải tạo thành một hình lồi. Mỗi cạnh phải dài ít nhất 2% khung hình, và hình phải phủ ít nhất 2% khung hình. Nếu không, yêu cầu sẽ thất bại với lỗi `400`.
- Kích thước đầu ra được tính từ các cạnh trang trong ảnh. Công cụ thu nhỏ bản quét cho đến khi cạnh dài nhất không vượt quá `maxDimension`. Công cụ không phóng to bản quét.
- Nếu bản quét có nhiều pixel hơn [`MAX_RESIZE_OUTPUT_PIXELS`](/vi/guide/configuration#env-max-resize-output-pixels), yêu cầu sẽ thất bại với lỗi `400`.
- Định hướng EXIF được áp dụng trước khi phát hiện, nên các giá trị góc tương ứng với ảnh đã ở tư thế thẳng đứng.
- Vùng trong suốt sẽ chuyển thành màu trắng. Định dạng đầu ra giống với định dạng đầu vào.
