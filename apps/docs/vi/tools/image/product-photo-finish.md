---
description: "Cắt ảnh sản phẩm chụp studio quanh vật thể và nâng độ phơi sáng cho từng ảnh, dùng tính năng xóa nền bằng AI để cắt."
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: 475850a9ae11
i18n_hash_version: 2
---

# Hoàn thiện ảnh sản phẩm {#product-photo-finish}

Tìm vật thể trong ảnh sản phẩm chụp studio, cắt quanh vật thể với một khoảng lề và nâng độ phơi sáng cho từng ảnh. Công cụ này dành cho mọi thứ được chụp trên phông studio trơn: vùng cắt bám theo vật thể chứ không theo nền, nên phông chuyển sắc, bóng đổ mềm và đạo cụ chạm mép khung hình không làm nó sai lệch như Auto Trim của Smart Crop có thể gặp.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**Xử lý:** Bất đồng bộ (trả về 202, kiểm tra trạng thái qua SSE tại `/api/v1/jobs/{jobId}/progress`)

**Gói mô hình:** `background-removal` (4-5 GB), bắt buộc cho mọi ảnh

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| file | file | Có | - | Tệp ảnh (multipart) |
| margin | integer | Không | `6` | Khoảng trống giữ quanh vật thể, tính theo phần trăm kích thước vật thể, chia đều cho hai bên (0-50). Mặc định chừa 3% mỗi bên. Cùng ý nghĩa với margin trong chế độ trim của Smart Crop |
| liftStrength | number | Không | `1` | Hệ số nhân của mức nâng phơi sáng (0-2). `0` giữ nguyên độ phơi sáng và `1` là quy tắc đã được hiệu chuẩn |
| backdrop | string | Không | `"keep"` | `keep` giữ nguyên nền gốc trong vùng cắt. `color` dàn phẳng vật thể lên `backgroundColor` |
| backgroundColor | string | Không | `"#ffffff"` | Màu hex sáu chữ số dùng khi `backdrop` là `color` |
| outputFormat | string | Không | `"png"` | `png`, `jpeg`, `webp` hoặc `avif` |
| quality | integer | Không | `95` | Chất lượng đầu ra cho `jpeg`, `webp` và `avif` (1-100). PNG luôn không mất dữ liệu |

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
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
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## Cách hoạt động {#how-it-works}

1. Tính năng xóa nền cho ra mặt nạ ở độ phân giải đầy đủ. Hộp bao quanh mọi điểm ảnh có alpha từ 40 trở lên là vật thể. Các điểm ảnh mờ hơn, chẳng hạn bóng đổ, nằm ngoài hộp.
2. Hộp được mở rộng thêm `margin` và cắt từ ảnh gốc, nên phần lề là nền thật chứ không phải khung nền được độn thêm.
3. Trung vị của viền và độ sáng trung bình ở giữa được đo trên ảnh đã thu nhỏ.
4. Mức nâng gamma được áp dụng ở độ phân giải đầy đủ: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. Vật thể tối được nâng mạnh nhất còn đồ sứ sáng gần như không đổi. `liftStrength` điều chỉnh mức gamma lệch khỏi 1.
5. Nền có trung vị viền dưới 60 được coi là màu đen và không bao giờ bị nâng sáng. Một lần kéo điểm đen nhỏ, bằng một phần tư quãng đường đến mức nền và không quá 20, làm sâu màu đen nhưng vẫn giữ lại một chút xám.
6. Khi `backdrop` được đặt là `color`, vật thể được dàn phẳng lên màu đã chọn.

## Ghi chú {#notes}

- Yêu cầu gói tính năng **background-removal**. Trả về `409` với mã `FEATURE_NOT_INSTALLED` nếu chưa được cài đặt.
- Tác vụ thất bại với lỗi đầu vào khi không tìm thấy vật thể nào trong ảnh.
- Tệp GIF, WebP và APNG động cùng TIFF nhiều trang bị từ chối với mã `400` và mã lỗi `MULTI_FRAME_UNSUPPORTED`, vì công cụ hoàn thiện từng ảnh một. Hãy tách tệp thành các ảnh riêng trước.
- PNG hoặc TIFF 16 bit vẫn giữ 16 bit khi định dạng đầu ra là PNG và `backdrop` là `keep`. Với nền màu, hoặc với đầu ra JPEG, WebP hay AVIF, kết quả là 8 bit.
- Mọi thứ trừ margin, mức nâng, nền và định dạng đầu ra đều được tính riêng cho từng ảnh. Các giá trị mặc định được hiệu chuẩn trên một bộ ảnh studio chỉnh sửa thủ công, nên hãy tinh chỉnh `liftStrength` theo ý bạn.
