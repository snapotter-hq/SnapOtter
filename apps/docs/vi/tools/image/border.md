---
description: "Thêm viền, khoảng đệm, góc bo tròn và bóng đổ vào hình ảnh theo một thứ tự có thể dự đoán và kiểm soát được."
i18n_source_hash: 31062a6764c3
i18n_provenance: human
i18n_output_hash: d9d1fb16be9e
i18n_hash_version: 2
---

# Viền & Khung {#border-frame}

Thêm viền, khoảng đệm, góc bo tròn và bóng đổ vào hình ảnh. Công cụ áp dụng các hiệu ứng theo thứ tự: khoảng đệm, viền, bán kính bo góc, rồi bóng đổ.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/border`

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| borderWidth | number | Không | 10 | Độ dày viền tính bằng pixel (0 đến 16383). Đầu ra cũng bị giới hạn bởi giới hạn pixel đầu ra. |
| borderColor | string | Không | `"#000000"` | Màu viền dạng hex (ví dụ `#FF0000`) |
| padding | number | Không | 0 | Khoảng đệm bên trong giữa hình ảnh và viền tính bằng pixel (0 đến 200) |
| paddingColor | string | Không | `"#FFFFFF"` | Màu lấp khoảng đệm dạng hex |
| cornerRadius | number | Không | 0 | Bán kính bo góc tính bằng pixel (0 đến 2000) |
| shadow | boolean | Không | `false` | Có thêm bóng đổ hay không |
| shadowBlur | number | Không | 15 | Bán kính làm mờ bóng đổ (1 đến 200) |
| shadowOffsetX | number | Không | 0 | Độ lệch ngang của bóng đổ (-50 đến 50) |
| shadowOffsetY | number | Không | 5 | Độ lệch dọc của bóng đổ (-50 đến 50) |
| shadowColor | string | Không | `"#000000"` | Màu bóng đổ dạng hex |
| shadowOpacity | number | Không | 40 | Phần trăm độ mờ của bóng đổ (0 đến 100) |

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/border \
  -F "file=@photo.jpg" \
  -F 'settings={"borderWidth":20,"borderColor":"#333333","cornerRadius":16,"shadow":true,"shadowBlur":25,"shadowOpacity":50}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.png",
  "originalSize": 456789,
  "processedSize": 523456
}
```

## Ghi chú {#notes}

- Sử dụng factory `createToolRoute` tiêu chuẩn. Chấp nhận một tệp hình ảnh duy nhất qua tải lên multipart.
- Hỗ trợ các định dạng đầu vào HEIC, RAW, PSD và SVG (được giải mã tự động).
- Thứ tự xử lý: khoảng đệm được thêm trước, rồi viền bọc quanh, rồi bán kính bo góc được áp dụng, rồi bóng đổ được ghép vào.
- Khi bật `cornerRadius` hoặc `shadow` trên định dạng không hỗ trợ alpha đầy đủ, ảnh tĩnh sẽ được chuyển sang PNG và đầu vào động sẽ được chuyển sang WebP động để giữ nguyên cả kênh alpha 8-bit lẫn các khung hình động. Các định dạng vốn đã hỗ trợ alpha (PNG, WebP, AVIF và TIFF nhiều trang) giữ nguyên định dạng gốc.
- Bóng đổ nhận biết hình dạng: nó bám theo các góc bo tròn thay vì tạo một bóng đổ hình chữ nhật.
- Đặt `borderWidth` bằng 0 và chỉ dùng `cornerRadius` + `shadow` tạo hiệu ứng bóng đổ bo tròn không khung.
