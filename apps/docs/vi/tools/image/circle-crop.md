---
description: "Cắt một hình ảnh thành một hình tròn được căn giữa với các góc trong suốt."
i18n_source_hash: 790a646f9af2
i18n_provenance: human
i18n_output_hash: dde3ec34d744
i18n_hash_version: 2
---

# Cắt hình tròn {#circle-crop}

Cắt một hình ảnh thành một hình tròn được căn giữa với các góc trong suốt. Hỗ trợ thu phóng, độ lệch, viền và kích thước đầu ra có thể điều chỉnh.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/circle-crop`

Chấp nhận dữ liệu biểu mẫu multipart với một tệp hình ảnh và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| zoom | number | Không | `1` | Hệ số thu phóng (1-5); giá trị cao hơn cắt sát hơn |
| offsetX | number | Không | `0.5` | Vị trí tâm theo chiều ngang (0-1) |
| offsetY | number | Không | `0.5` | Vị trí tâm theo chiều dọc (0-1) |
| borderWidth | integer | Không | `0` | Độ rộng viền tính bằng pixel (0-200) |
| borderColor | string | Không | `"#ffffff"` | Màu hex của viền |
| background | string | Không | `"transparent"` | Lấp góc: `"transparent"` hoặc một màu hex |
| outputSize | integer | Không | - | Kích thước vuông cuối cùng tính bằng pixel (16-16383). Đầu ra cũng bị giới hạn bởi giới hạn pixel đầu ra. |

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/circle-crop \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"zoom": 1.2, "borderWidth": 4, "borderColor": "#333333"}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo_circle.png",
  "originalSize": 2450000,
  "processedSize": 185000
}
```

## Ghi chú {#notes}

- Đầu ra là PNG (`_circle.png`) cho ảnh tĩnh và WebP động (`_circle.webp`) cho đầu vào nhiều khung hình: cả hai đều giữ nguyên kênh alpha 8-bit cho các góc trong suốt, trong khi WebP cũng giữ lại toàn bộ khung hình động (phần mở rộng tệp phụ thuộc vào số khung hình của đầu vào).
- Hình tròn được nội tiếp trong chiều ngắn hơn của hình ảnh. Dùng `zoom` để cắt sát hơn và `offsetX`/`offsetY` để dịch chuyển vùng hiển thị.
- Khi `outputSize` được cung cấp, kết quả được đổi kích thước thành kích thước vuông đó sau khi cắt.
- Các đầu vào HEIC, RAW, PSD và SVG được tự động giải mã trước khi xử lý.
