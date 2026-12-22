---
description: "Khử nhiễu và hạt do AI hỗ trợ với các tùy chọn chất lượng nhiều cấp."
i18n_source_hash: f0dfc876e0e0
i18n_provenance: human
i18n_output_hash: e84afc5fb1a9
---

# Khử nhiễu {#noise-removal}

Khử nhiễu và hạt do AI hỗ trợ với các tùy chọn chất lượng nhiều cấp, sử dụng Python sidecar (mô hình SCUNet).

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/noise-removal`

**Processing:** Bất đồng bộ (trả về 202, thăm dò `/api/v1/jobs/{jobId}/progress` để lấy trạng thái qua SSE)

**Model bundle:** `upscale-enhance` (5-6 GB)

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| file | file | Có | - | Tệp ảnh (multipart) |
| tier | string | Không | `"balanced"` | Cấp chất lượng: `quick`, `balanced`, `quality`, `maximum` |
| strength | number | Không | `50` | Cường độ khử nhiễu (0-100) |
| detailPreservation | number | Không | `50` | Mức độ giữ lại chi tiết (0-100). Giá trị càng cao càng giữ nhiều kết cấu |
| colorNoise | number | Không | `30` | Cường độ khử nhiễu màu (0-100) |
| format | string | Không | `"original"` | Định dạng đầu ra: `original`, `png`, `jpeg`, `webp`, `avif`, `jxl` |
| quality | number | Không | `90` | Chất lượng mã hóa đầu ra (1-100) |

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/noise-removal \
  -F "file=@noisy-photo.jpg" \
  -F 'settings={"tier":"quality","strength":60,"detailPreservation":70,"colorNoise":40}'
```

## Phản hồi {#response}

### Phản hồi ban đầu (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Tiến độ (SSE tại `/api/v1/jobs/{jobId}/progress`) {#progress-sse-at-api-v1-jobs-jobid-progress}

```
event: progress
data: {"phase":"processing","stage":"Denoising...","percent":65}
```

### Kết quả cuối cùng (qua SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/noisy-photo_denoised.jpg",
    "originalSize": 500000,
    "processedSize": 380000
  }
}
```

## Ghi chú {#notes}

- Yêu cầu cài đặt model bundle `upscale-enhance` (5-6 GB).
- Các cấp chất lượng đánh đổi tốc độ lấy chất lượng: `quick` nhanh nhất với khử nhiễu cơ bản, `maximum` dùng phương pháp nhiều lượt kỹ lưỡng nhất.
- Tham số `detailPreservation` rất quan trọng với các đối tượng có kết cấu (vải, tóc, tán lá). Giá trị càng cao càng ngăn bộ khử nhiễu làm mịn mất các chi tiết nhỏ.
- Khi `format` được đặt thành `"original"`, định dạng đầu ra khớp với định dạng tệp đầu vào.
- Hỗ trợ các định dạng đầu vào HEIC/HEIF, RAW, TGA, PSD, EXR và HDR thông qua giải mã tự động.
