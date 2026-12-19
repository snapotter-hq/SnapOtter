---
description: "Giảm kích thước tệp video với kiểm soát chất lượng hoặc đến kích thước tệp mục tiêu."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: 37873baeea42
i18n_hash_version: 2
---

# Compress Video {#compress-video}

Giảm kích thước tệp video bằng cường độ nén có thể cấu hình và giảm độ phân giải tùy chọn, hoặc nén đến kích thước tệp mục tiêu để vừa giới hạn tải lên.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Nhận multipart form data gồm một file video và một trường JSON `settings`. Đây là endpoint bất đồng bộ - nó trả về `202 Accepted` ngay lập tức và tiến độ được truyền qua SSE tại `GET /api/v1/jobs/{jobId}/progress`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | Chế độ nén: `quality` hoặc `targetSize` |
| quality | string | No | `"balanced"` | Cường độ nén: `light`, `balanced`, `strong`. Dùng khi chế độ là `quality` |
| resolution | string | No | `"original"` | Độ phân giải đầu ra: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | No | - | Kích thước tệp mục tiêu tính bằng KB (1 KB = 1000 byte). Bắt buộc khi chế độ là `targetSize` |

## Example Request {#example-request}

Nén với mức chất lượng và độ phân giải:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Nén đến mục tiêu 10 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Notes {#notes}

- Preset `light` giữ chất lượng gần như gốc. Preset `strong` giảm kích thước file mạnh mẽ với cái giá là độ trung thực hình ảnh.
- Giảm độ phân giải (ví dụ từ 4K xuống 720p) kết hợp với nén để giảm kích thước đáng kể.
- Cập nhật tiến độ có sẵn qua SSE tại `GET /api/v1/jobs/{jobId}/progress` cho đến khi tác vụ hoàn tất.
- Ở chế độ `targetSize`, công cụ tính bitrate video từ mục tiêu và thời lượng video đã dò, trừ đi phần của bản âm thanh và mã hóa MP4 H.264. Công cụ đo kết quả và thử lại một lần với bitrate thấp hơn nếu tệp vẫn vượt mục tiêu; kết quả tác vụ sau đó thêm `targetKb` và `targetMet: true`.
- Chế độ mục tiêu luôn ghi MP4 H.264. `quality` bị bỏ qua và `resolution` vẫn áp dụng.
- Giao diện web có các preset Discord (10 MB), WhatsApp (16 MB) và Email (25 MB), gửi `targetSizeKb` là 10000, 16000 và 25000.
- Mục tiêu quá nhỏ để có hình ảnh xem được sẽ bị từ chối với `TARGET_SIZE_EXCEEDED` thay vì trả về trình chiếu. Video không dò được thời lượng sẽ thất bại với `MEDIA_UNDECODABLE`.
