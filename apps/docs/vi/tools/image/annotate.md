---
description: "Vẽ mũi tên, hình khối, chú thích chữ, đánh dấu và vùng làm mờ trên ảnh."
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: 295106002bfd
i18n_hash_version: 2
---

# Chú thích ảnh {#annotate}

Đánh dấu ảnh bằng mũi tên, hình chữ nhật, hình tròn, đường thẳng, văn bản, nét vẽ tay, đánh dấu và vùng làm mờ. Công cụ mở thẳng vào khung vẽ với mũi tên màu đỏ làm mặc định, nên bạn có thể chú thích ảnh chụp màn hình chỉ trong vài giây.

## Sử dụng khung vẽ {#using-the-canvas}

Tải ảnh lên, chọn một công cụ và kéo trên ảnh để vẽ. Khung vẽ dùng lại vùng vẽ của trình chỉnh sửa ảnh, nên các đối tượng vẫn chỉnh sửa được cho đến khi bạn áp dụng.

| Công cụ | Phím tắt | Vẽ gì |
|------|----------|---------------|
| Mũi tên | `A` | Mũi tên từ điểm bạn nhấn đến điểm bạn thả |
| Hình chữ nhật | `R` | Một hình chữ nhật |
| Hình tròn | `O` hoặc `E` | Một hình elip. Giữ Shift để có hình tròn chuẩn |
| Đường thẳng | `L` | Một đường thẳng. Giữ Shift để căn cho thẳng |
| Văn bản | `T` | Nhấp, rồi gõ chữ |
| Vẽ tay | `D` | Một nét vẽ tay |
| Đánh dấu | `H` | Một nét bút đánh dấu trong mờ |
| Làm mờ | `B` | Một vùng bị làm mờ, dùng để ẩn thông tin nhạy cảm |
| Chọn | `V` | Chọn, di chuyển và đổi kích thước các đối tượng đã đặt |

Hoàn tác là `Ctrl+Z` (`Cmd+Z` trên macOS) và làm lại là `Ctrl+Shift+Z` hoặc `Ctrl+Y`. `Delete` hoặc `Backspace` xóa các đối tượng đang chọn. Phím tắt bị bỏ qua khi bạn đang gõ trong ô văn bản.

### Điều khiển trong bảng {#panel-controls}

- **Màu sắc:** một hàng màu mẫu cùng bộ chọn màu tùy chỉnh. Mặc định là màu đỏ (`#EF4444`).
- **Tô hình:** `Outline`, `Tint` hoặc `Solid`, áp dụng cho hình chữ nhật và hình tròn.
- **Độ dày nét:** độ dày của đường. Mặc định là 4 px.
- **Cỡ chữ:** dành cho công cụ Văn bản.
- **Kích thước làm mờ** và **Độ mờ:** dành cho công cụ Làm mờ.
- **Hoàn tác**, **Làm lại**, **Xóa mục chọn**, **Xóa tất cả** và **Vừa màn hình**.
- **Định dạng đầu ra:** `Same as original`, PNG, JPEG, WebP, AVIF hoặc TIFF, kèm thanh trượt **Chất lượng** cho các định dạng nén mất dữ liệu.

Nút **Áp dụng chú thích** bị vô hiệu hóa cho đến khi bạn vẽ ít nhất một chú thích.

### Sau khi áp dụng {#after-you-apply}

Máy chủ vẽ các chú thích lên ảnh gốc của bạn ở độ phân giải đầy đủ, và kết quả mở ra trong chế độ so sánh trước và sau. Nhấp **Điều chỉnh cài đặt** để quay lại khung vẽ với các đối tượng vẫn còn nguyên, sau đó chỉnh sửa và áp dụng lại. Rời khỏi công cụ sẽ xóa khung vẽ.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/annotate`

Nhận dữ liệu biểu mẫu multipart gồm một ảnh `file` và một trường JSON `settings`. Bạn có thể gửi thêm một phần `file` nữa: một ảnh PNG trong suốt được ghép lên trên ảnh (xem [Chế độ lớp phủ](#overlay-mode)).

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| annotations | array | Không | `[]` | Tối đa 200 mục chú thích, được vẽ theo thứ tự (xem bên dưới) |
| format | string | Không | `"auto"` | `auto` giữ nguyên định dạng đầu vào. Nếu không thì là `png`, `jpeg`, `jpg`, `webp`, `avif` hoặc `tiff` |
| quality | number | Không | `95` | Chất lượng đầu ra cho các định dạng nén mất dữ liệu (1 đến 100) |

### Các mục chú thích {#annotation-items}

Tọa độ và kích thước tính bằng pixel của ảnh nguồn.

| Trường | Kiểu | Mặc định | Mô tả |
|-------|------|---------|-------------|
| type | string | - | Bắt buộc. `arrow`, `rect`, `ellipse`, `line`, `text` hoặc `blur` |
| x, y | number | `0` | Góc trên bên trái (điểm bắt đầu của `arrow` và `line`; điểm gốc văn bản của `text`). 0 đến 50000 |
| width, height | number | `100` | Kích thước của hình hoặc vùng làm mờ. 1 đến 50000 |
| x2, y2 | number | - | Điểm kết thúc của `arrow` và `line`. Khi bỏ qua, điểm cuối là `x + width`, `y` |
| points | number[] | - | Danh sách tọa độ phẳng. Với `arrow` và `line`, bốn giá trị đầu (`x1, y1, x2, y2`) ghi đè các trường vị trí khác. Tối đa 2000 giá trị |
| text | string | - | Nội dung văn bản của mục `text`, tối đa 1000 ký tự |
| color | string | `"#EF4444"` | Màu nét, mũi tên hoặc văn bản ở dạng hex (`#RRGGBB`) |
| fill | string | - | Màu tô của `rect` và `ellipse`. Khi bỏ qua, hình chỉ có viền. Với mũi tên, nó chỉ tô màu đầu mũi tên |
| strokeWidth | number | `4` | Độ dày nét (1 đến 100) |
| fontSize | number | `28` | Cỡ chữ tính bằng pixel (8 đến 300) |
| opacity | number | `1` | Từ `0.05` đến `1` |
| blurSigma | number | `12` | Độ mờ của các mục `blur` (1 đến 100) |

## Ví dụ yêu cầu {#example-request}

Một mũi tên, một vùng được khoanh khung và một chú thích:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

Làm mờ một vùng, chẳng hạn địa chỉ email:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### Chế độ lớp phủ {#overlay-mode}

Gửi phần `file` thứ hai chứa ảnh PNG trong suốt để ghép lớp vẽ của riêng bạn lên ảnh. Lớp phủ được kéo giãn theo kích thước ảnh, nên tỷ lệ khung hình của nó phải khớp với ảnh. Khung vẽ trên web gửi bản vẽ theo cách này. Bạn có thể kết hợp với `annotations`.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## Ghi chú {#notes}

- Các mục được vẽ theo thứ tự đã cho, trong đó vùng làm mờ được áp dụng lên điểm ảnh gốc trước, còn các mục khác vẽ lên trên. Vùng làm mờ không bao giờ làm mờ mũi tên hay văn bản đặt phía trên nó.
- Ảnh GIF, WebP và APNG động giữ nguyên mọi khung hình, và mỗi khung hình nhận cùng các chú thích.
- Văn bản dùng phông sans-serif mặc định của máy chủ và tự xuống dòng ở mép phải của ảnh. Văn bản sẽ hiển thị quá lớn bị từ chối với mã 400. Hãy dùng cỡ chữ nhỏ hơn hoặc văn bản ngắn hơn.
- Làm mờ không thể hoàn lại trong tệp đầu ra: các điểm ảnh bị che không thể khôi phục từ kết quả.
- Khi `format` được đặt là `auto`, đầu ra có cùng định dạng với đầu vào. Đầu vào HEIC, RAW, PSD và SVG được giải mã trước khi xử lý.
