---
description: "Tăng tốc độ khung hình của video bằng cách tạo khung hình trung gian mới."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: e67c060a7f9f
i18n_hash_version: 2
---

# Nội suy video {#interpolate-video}

Tăng tốc độ khung hình bằng cách tạo khung hình trung gian với ước lượng chuyển động. Một clip 30 fps thành 60 fps thật thay vì lặp lại từng khung. Việc này ngốn CPU và chậm hơn nhiều so với [Đổi FPS](/vi/tools/video/change-fps).

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Nhận dữ liệu multipart với tệp video và trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| mode | string | Không | `fps` | `fps` đặt tốc độ đích tuyệt đối. `multiplier` nhân tốc độ nguồn |
| fps | number | Không | `60` | Tốc độ khung hình đích (1-240), dùng khi `mode` là `fps` |
| multiplier | number | Không | `2` | Hệ số nhân tốc độ nguồn, `2` hoặc `4`, dùng khi `mode` là `multiplier` |
| quality | string | Không | `standard` | `standard` hoặc `high`. `high` mở rộng tìm kiếm chuyển động và tốn nhiều CPU hơn hẳn |

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Ghi chú {#notes}

- Đầu ra giữ nguyên container và âm thanh của nguồn. Track âm thanh được sao chép nên thời lượng và đồng bộ không đổi.
- Ước lượng chuyển động gặp khó ở chỗ che khuất và cắt cảnh nhanh, có thể làm nhòe viền. Chất lượng `high` tìm rộng hơn nhưng không loại bỏ điều đó.
- Hệ số nhân cần đọc được tốc độ khung hình nguồn. Tệp thiếu tốc độ hoặc có tốc độ `0/0` trả 400 và yêu cầu tốc độ đích.
- Công cụ này chạy như tác vụ dài. Clip 1080p mười phút ở mục tiêu 2x có thể mất nhiều phút.
