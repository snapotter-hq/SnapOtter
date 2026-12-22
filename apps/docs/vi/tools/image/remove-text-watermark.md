---
description: "Tự động xóa hình mờ văn bản khỏi ảnh, từ các vùng cố định được lưu thành preset hoặc bằng cách phát hiện văn bản qua OCR, rồi lấp khoảng trống bằng LaMa inpainting."
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: 55d9ecfd84aa
i18n_hash_version: 2
---

# Xóa hình mờ văn bản {#remove-text-watermark}

Tự tạo mặt nạ xóa cho bạn và lấp vùng đó bằng chính LaMa inpainting mà Xóa đối tượng sử dụng. Không cần tô tay, nên công cụ chạy được trên cả loạt ảnh và qua API.

Có hai cách chỉ ra vị trí hình mờ, và có thể kết hợp cả hai:

- **Vùng cố định.** Một hình chữ nhật cho theo tỷ lệ của ảnh, chẳng hạn góc dưới bên phải. Cùng một vùng co giãn theo mọi kích thước ảnh, nên một preset đã lưu dùng được cho nhà cung cấp luôn đặt hình mờ ở cùng một chỗ.
- **Phát hiện.** OCR tìm văn bản và chỉ văn bản đó bị xóa. Khi đã đặt vùng, việc phát hiện chỉ diễn ra trong các vùng đó, nhờ vậy tránh nhãn sản phẩm ở chỗ khác trong khung hình.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**Xử lý:** Bất đồng bộ (trả về 202, thăm dò `/api/v1/jobs/{jobId}/progress` để lấy trạng thái qua SSE)

**Bộ mô hình:** `object-eraser-colorize` (1-2 GB), bắt buộc. Bộ phát hiện `balanced` và `best` còn cần gói `ocr`. Bộ phát hiện `fast` dùng Tesseract có sẵn trong image.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| file | file | Có | - | Tệp ảnh (multipart) |
| regions | array | Không | `[]` | Tối đa 8 hình chữ nhật `{x, y, width, height}`, mỗi giá trị là một tỷ lệ từ 0 đến 1 của ảnh, tính từ góc trên bên trái. Bắt buộc trừ khi `detect` được bật |
| detect | boolean | Không | `false` | `false` xóa các vùng đúng như đã vẽ. `true` tìm văn bản bằng OCR và chỉ xóa phần đó, trong các vùng nếu có cho vùng |
| sensitivity | integer | Không | `50` | 0-100. Giá trị cao hơn cũng xóa cả văn bản mà bộ phát hiện kém chắc chắn hơn. Áp dụng cho bộ phát hiện `fast`, vốn báo độ tin cậy cho từng từ |
| padding | integer | Không | `20` | 0-100. Phần trăm chiều cao của mỗi khung văn bản được thêm vào mọi cạnh trước khi xóa, để phủ cả viền mềm và khử răng cưa |
| detector | string | Không | `"fast"` | `fast`, `balanced` hoặc `best` |
| language | string | Không | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko` hoặc `ar`. `fast` hỗ trợ `en`, `de`, `fr`, `es`, `zh` và `ja` |
| outputFormat | string | Không | `"png"` | `png`, `jpeg`, `webp` hoặc `avif` |
| quality | integer | Không | `95` | Chất lượng đầu ra cho `jpeg`, `webp` và `avif` (1-100). PNG luôn không mất dữ liệu |

## Ví dụ yêu cầu {#example-request}

Một hình mờ cố định ở góc dưới bên phải của mọi ảnh:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

Phát hiện giới hạn ở dải phía dưới:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## Phản hồi {#response}

### Phản hồi ban đầu (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Kết quả cuối cùng (qua SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## Preset và xử lý hàng loạt {#presets-and-batches}

Trên trang công cụ, **Presets** lưu các vùng và mọi cài đặt khác dưới một cái tên. Vì các vùng là tỷ lệ của ảnh, một preset tạo trên một ảnh sẽ vừa với mọi kích thước khác. Thêm nhiều tệp để chạy hàng loạt, hoặc gọi endpoint một lần cho mỗi tệp từ một quy trình như n8n.

## Ghi chú {#notes}

- Yêu cầu gói tính năng **object-eraser-colorize**. Trả về `409` với mã `FEATURE_NOT_INSTALLED` nếu chưa được cài đặt. `balanced` và `best` trả về `503` khi thiếu gói OCR.
- Khi quá trình phát hiện không tìm thấy văn bản, ảnh được trả về nguyên vẹn kèm một `warning` trong kết quả.
- Một khung được phát hiện được tính là nằm trong vùng khi có ít nhất một nửa diện tích của nó nằm trong vùng đó. Một từ nằm vắt qua mép vùng vẫn được giữ lại nếu phần lớn của nó nằm bên trong.
- Quá trình phát hiện đọc toàn bộ ảnh một lần rồi mới lọc theo vùng. OCR có thể bỏ sót các hình mờ rất mờ hoặc cách điệu mạnh, nên với chúng hãy hạ ngưỡng độ nhạy (tăng `sensitivity`) hoặc dùng vùng cố định.
- Tệp GIF, WebP và APNG động cùng TIFF nhiều trang bị từ chối với `400` và mã `MULTI_FRAME_UNSUPPORTED`. Hãy tách tệp thành các ảnh riêng trước.
- Dùng LaMa inpainting nhanh. Chế độ khuếch tán Chất lượng cao của Xóa đối tượng không được cung cấp ở đây.
