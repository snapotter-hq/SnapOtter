---
description: "Đặt một thiết kế lên mẫu điện thoại, laptop, áp phích, cốc hoặc áo thun bằng phép biến đổi phối cảnh, hoặc lên ảnh mẫu của riêng bạn."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: 1a6cdb3d8e70
i18n_hash_version: 2
---

# Trình tạo mockup {#mockup-generator}

Đặt một thiết kế lên mẫu sản phẩm. Thiết kế được biến dạng lên màn hình hoặc vùng in của mẫu bằng phép biến đổi phối cảnh, sau đó được ghép với bóng đổ và nền tùy chọn. Các mẫu có sẵn gồm điện thoại, máy tính bảng, laptop, một màn hình, áp phích, một chiếc cốc và một chiếc áo thun. Chế độ custom nhận ảnh mẫu của riêng bạn và bốn góc của vùng in.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Nhận dữ liệu form multipart gồm một tệp ảnh (thiết kế) và một trường JSON `settings`. Ở chế độ custom, hãy gửi hai tệp ảnh: thiết kế trước, rồi đến ảnh mẫu của bạn.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| template | string | Không | `"iphone"` | Id mẫu có sẵn, hoặc `"custom"` |
| customCorners | array | Không | hình chữ nhật thụt vào 10% | Bốn điểm `{x, y}`, mỗi giá trị 0-1, dưới dạng phân số của ảnh mẫu, theo chiều kim đồng hồ từ góc trên bên trái. Chỉ ở chế độ custom |
| fit | string | Không | `"cover"` | Cách thiết kế lấp đầy vùng in: `cover`, `contain` hoặc `stretch` |
| backgroundType | string | Không | `"transparent"` | `transparent`, `solid`, `linear-gradient`, hoặc `radial-gradient` |
| backgroundColor | string | Không | `"#f3f4f6"` | Màu hex cho nền đơn sắc |
| gradientStops | array | Không | dải màu tím | Hai hoặc nhiều điểm dừng `{color, position}` (vị trí 0-100) |
| gradientAngle | number | Không | `135` | Góc dải màu tuyến tính (0-360) |
| padding | integer | Không | `0` | Khoảng cách xung quanh mockup tính bằng pixel (0-256) |
| shadowPreset | string | Không | `"none"` | `none`, `subtle`, `medium`, hoặc `dramatic` |
| outputFormat | string | Không | `"png"` | `png`, `jpeg`, hoặc `webp` |

Id các mẫu có sẵn: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Mẫu tùy chỉnh:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Ghi chú {#notes}

- `designCorners` cho biết vị trí pixel đầu ra của bốn góc thiết kế (trên trái, trên phải, dưới phải, dưới trái), sau khi áp dụng khoảng cách và bóng đổ.
- Bốn góc tùy chỉnh phải tạo thành hình lồi theo đúng thứ tự đó. Hình nơ (bow-tie) hoặc hình lõm sẽ bị từ chối với mã 400.
- Mẫu cốc và áo thun dùng vùng in phẳng với đổ bóng nhẹ. Thiết kế không uốn theo độ cong của cốc.
- Với `contain`, phần màn hình thiết bị không được phủ vẫn là màu đen, còn phần vùng in không được phủ sẽ lộ sản phẩm.
- Kích thước đầu ra theo mẫu (hoặc ảnh mẫu của bạn) cộng với khoảng cách và bóng đổ, và chịu cùng giới hạn đầu ra như Resize.
