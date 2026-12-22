---
description: "Trình tạo ảnh hộ chiếu và ảnh thẻ do AI hỗ trợ với phát hiện khuôn mặt, xóa nền và ghép tấm để in."
i18n_source_hash: 95ef3e208b62
i18n_provenance: machine
i18n_output_hash: cfa1124b14a9
i18n_hash_version: 2
---

# Ảnh hộ chiếu {#passport-photo}

Trình tạo ảnh hộ chiếu và ảnh thẻ do AI hỗ trợ. Quy trình hai giai đoạn: phân tích (phát hiện khuôn mặt + xóa nền) rồi tạo (cắt, thay đổi kích thước và ghép tấm để in).

## Các API Endpoint {#api-endpoints}

Công cụ này sử dụng luồng hai giai đoạn với các endpoint riêng biệt cho phân tích và tạo.

**Model bundles:** `background-removal` và `face-detection`

---

### Giai đoạn 1: Phân tích {#phase-1-analyze}

`POST /api/v1/tools/image/passport-photo/analyze`

Phát hiện các điểm mốc khuôn mặt và xóa nền. Trả về dữ liệu điểm mốc và một bản xem trước để frontend hiển thị bản xem trước cắt.

#### Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| file | file | Có | - | Tệp ảnh (multipart) |
| clientJobId | string | Không | - | ID job tùy chọn để theo dõi tiến trình qua SSE |

#### Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/passport-photo/analyze \
  -F "file=@headshot.jpg"
```

#### Phản hồi (200 OK) {#response-200-ok}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "filename": "headshot.jpg",
  "preview": "<base64-encoded PNG>",
  "previewWidth": 800,
  "previewHeight": 1067,
  "landmarks": {
    "leftEye": { "x": 0.42, "y": 0.35 },
    "rightEye": { "x": 0.58, "y": 0.35 },
    "eyeCenter": { "x": 0.50, "y": 0.35 },
    "chin": { "x": 0.50, "y": 0.65 },
    "forehead": { "x": 0.50, "y": 0.22 },
    "crown": { "x": 0.50, "y": 0.18 },
    "nose": { "x": 0.50, "y": 0.48 },
    "faceCenterX": 0.50
  },
  "imageWidth": 2400,
  "imageHeight": 3200
}
```

#### Tiến trình (SSE, tùy chọn) {#progress-sse-optional}

Nếu `clientJobId` được cung cấp, tiến trình sẽ được truyền phát (0-30% cho phát hiện khuôn mặt, 30-95% cho xóa nền).

#### Lỗi: Không phát hiện khuôn mặt (422) {#error-no-face-detected-422}

```json
{
  "error": "No face detected",
  "details": "Could not detect a face in the uploaded image. Please upload a clear, front-facing photo with good lighting."
}
```

---

### Giai đoạn 2: Tạo {#phase-2-generate}

`POST /api/v1/tools/image/passport-photo/generate`

Cắt, thay đổi kích thước và tùy chọn ghép ảnh lên một tấm in. Sử dụng ảnh đã lưu trong bộ nhớ đệm từ Phase 1 (không chạy lại AI).

Việc cắt chạy dưới dạng một job trong hàng đợi. Nếu hoàn tất trong khoảng chờ đồng bộ, bạn nhận được kết quả bên dưới cùng `200`. Nếu chậm hơn, API trả về `202` kèm `{"jobId":"...","async":true}`, và kết quả đến qua luồng tiến trình của job; hãy theo dõi nó như mô tả trong [Progress Tracking](/vi/api/rest#progress-tracking). Có thể hủy job bằng `POST /api/v1/jobs/{jobId}/cancel`. Đến 2.3.0, endpoint này luôn chờ và trả về `200`, nên các script chỉ xử lý `200` cũng nên xử lý `202`.

#### Tham số (nội dung JSON) {#parameters-json-body}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| jobId | string | Có | - | ID job từ Phase 1 |
| filename | string | Có | - | Tên tệp gốc từ Phase 1 |
| countryCode | string | Có | - | Mã quốc gia cho thông số hộ chiếu (ví dụ: `US`, `GB`, `IN`) |
| documentType | string | Không | `"passport"` | Loại giấy tờ (theo thông số quốc gia) |
| bgColor | string | Không | `"#FFFFFF"` | Màu nền dạng hex |
| printLayout | string | Không | `"none"` | Bố cục giấy in: `none`, `4x6`, `a4` |
| maxFileSizeKb | number | Không | `0` | Kích thước tệp tối đa tính bằng KB, trong đó 1 KB = 1000 byte (0 = không giới hạn) |
| dpi | number | Không | `300` | DPI đầu ra (72-1200) |
| customWidthMm | number | Không | - | Chiều rộng ảnh tùy chỉnh tính bằng mm (ghi đè thông số quốc gia) |
| customHeightMm | number | Không | - | Chiều cao ảnh tùy chỉnh tính bằng mm (ghi đè thông số quốc gia) |
| zoom | number | Không | `1` | Hệ số thu phóng (0.5-3). Giá trị > 1 cắt sát hơn |
| adjustX | number | Không | `0` | Điều chỉnh vị trí theo chiều ngang |
| adjustY | number | Không | `0` | Điều chỉnh vị trí theo chiều dọc |
| landmarks | object | Có | - | Đối tượng điểm mốc từ phản hồi Phase 1 |
| imageWidth | number | Có | - | Chiều rộng ảnh từ phản hồi Phase 1 |
| imageHeight | number | Có | - | Chiều cao ảnh từ phản hồi Phase 1 |
| clientJobId | string | Không | (generated) | ID job của riêng bạn, để có thể mở luồng tiến trình trước khi nhận phản hồi |

#### Ví dụ yêu cầu {#example-request-1}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/passport-photo/generate \
  -H "Content-Type: application/json" \
  -d '{
    "jobId": "a1b2c3d4-...",
    "filename": "headshot.jpg",
    "countryCode": "US",
    "documentType": "passport",
    "bgColor": "#FFFFFF",
    "printLayout": "4x6",
    "dpi": 300,
    "zoom": 1,
    "adjustX": 0,
    "adjustY": 0,
    "landmarks": { "leftEye": {"x":0.42,"y":0.35}, "rightEye": {"x":0.58,"y":0.35}, "eyeCenter": {"x":0.50,"y":0.35}, "chin": {"x":0.50,"y":0.65}, "forehead": {"x":0.50,"y":0.22}, "crown": {"x":0.50,"y":0.18}, "nose": {"x":0.50,"y":0.48}, "faceCenterX": 0.50 },
    "imageWidth": 2400,
    "imageHeight": 3200
  }'
```

#### Phản hồi (200 OK) {#response-200-ok-1}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/{jobId}/headshot_passport.jpg",
  "originalSize": 1843200,
  "processedSize": 48213,
  "dimensions": {
    "widthMm": 51,
    "heightMm": 51,
    "widthPx": 602,
    "heightPx": 602,
    "dpi": 300
  },
  "spec": {
    "country": "United States",
    "countryCode": "US",
    "documentType": "passport",
    "documentLabel": "Passport"
  },
  "printDownloadUrl": "/api/v1/download/{jobId}/headshot_passport_print_4x6.jpg"
}
```

#### Lỗi: Phân tích đã hết hạn (410) {#error-analysis-expired-410}

Generate hoạt động dựa trên ảnh đã xóa nền mà analyze đã lưu cho `jobId`. Các đầu ra đã lưu sẽ bị dọn dẹp sau một thời gian, vì vậy nếu quá nhiều thời gian trôi qua giữa hai lần gọi, ảnh đó sẽ không còn. Hãy gọi lại analyze với cùng ảnh và dùng `jobId` mà nó trả về.

```json
{
  "error": "This photo's analysis has expired. Analyze it again, then generate.",
  "code": "ANALYSIS_EXPIRED"
}
```

Một `jobId` hoặc `filename` không thể chỉ định một tệp đã lưu (dấu phân cách đường dẫn, `..`, chuỗi rỗng) sẽ trả về 400.

---

### Route gốc {#base-route}

`POST /api/v1/tools/image/passport-photo`

Trả về hướng dẫn dùng đúng endpoint con.

```json
{
  "error": "Use /api/v1/tools/image/passport-photo/analyze or /generate"
}
```

## Ghi chú {#notes}

- Yêu cầu cài đặt các model bundle `background-removal` và `face-detection`.
- Phase 1 chạy AI (điểm mốc khuôn mặt + xóa nền) và lưu kết quả vào bộ nhớ đệm. Phase 2 là thao tác ảnh Sharp thuần túy (nhanh, không cần AI).
- Các điểm mốc được trả về dưới dạng tọa độ chuẩn hóa (khoảng 0-1 tương đối với kích thước ảnh).
- Trường `preview` trong phản hồi phân tích là một PNG mã hóa base64 (tối đa rộng 800px) để hiển thị nhanh.
- Thông số quốc gia bao gồm kích thước giấy tờ, tỷ lệ chiều cao đầu và vị trí đường mắt dựa trên yêu cầu ảnh hộ chiếu chính thức.
- Tùy chọn `printLayout` tạo một tấm ghép trên giấy 4x6" hoặc A4 với khoảng cách 2mm giữa các ảnh.
- Khi `maxFileSizeKb` được đặt, chất lượng JPEG của đầu ra được hạ từng bước cho đến khi vừa giới hạn. Kích thước điểm ảnh do thông số quốc gia cố định, nên nếu ảnh vẫn không vừa ở chất lượng thấp nhất, `/generate` trả về 422 kèm thông báo thay vì một tệp vượt giới hạn.
