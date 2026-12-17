---
description: "Phóng to video 2x hoặc 4x bằng Real-ESRGAN, từng khung hình, và giữ nguyên âm thanh gốc."
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: 7d4ce9a7bd73
i18n_hash_version: 2
---

# Phóng to video {#upscale-video}

Phóng to video lên 2x hoặc 4x kích thước. Mỗi khung hình đi qua cùng mô hình Real-ESRGAN với công cụ ảnh [Phóng to ảnh](/vi/tools/image/upscale), và video được dựng lại ở tốc độ khung hình gốc, âm thanh gốc được sao chép sang. Công cụ này cần GPU.

## Requirements {#requirements}

- Tính năng AI Upscale & Enhance, cài đặt từ Settings > AI Features.
- Một GPU NVIDIA dành cho sidecar AI. Trên máy chủ chỉ có CPU, công cụ từ chối khởi động (HTTP 400) thay vì bắt đầu một tác vụ mất hàng giờ cho mỗi clip. Trang web báo điều này trước khi bạn tải lên. Công cụ Phóng to ảnh vẫn chạy được trên CPU.
- Việc phóng to video luôn chạy trên sidecar của chính máy chủ, không bao giờ chạy trên [worker AI từ xa](/vi/guide/configuration).

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

Nhận dữ liệu multipart với tệp video và trường JSON `settings`.

## Parameters {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| scale | number | No | `2` | Hệ số phóng to, `2` hoặc `4` |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Limits {#limits}

Mỗi giới hạn là một biến môi trường, và `0` tắt giới hạn đó.

| Biến | Mặc định | Giới hạn |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Độ dài clip tính bằng giây |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Tổng số khung hình sau khi giải mã |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Chiều rộng nhân chiều cao của mỗi khung hình đầu ra (khoảng 4K) |

Clip vượt giới hạn nhận câu trả lời 400 trước khi bất kỳ tác vụ nào bắt đầu. Các khung hình nằm trên đĩa dưới dạng tệp PNG trong khi tác vụ chạy, nên khi tăng các giới hạn này hãy tính đến dung lượng đĩa trống của thư mục scratch. `MAX_VIDEO_DURATION_S` và hạn chót của tác vụ vẫn áp dụng thêm.

## Notes {#notes}

- Đầu ra giữ nguyên container và tốc độ khung hình của nguồn. Mọi luồng âm thanh được sao chép không mã hóa lại, nên đồng bộ không bị lệch. Luồng phụ đề và dữ liệu không được mang theo.
- Đầu ra là H.264 8-bit (hoặc codec gốc của container). Nguồn HDR và 10-bit cho ra SDR 8-bit.
- Tiến độ được báo theo từng khung hình. Mô hình tải một lần cho mỗi clip, và sidecar đang nóng giữ nó trong bộ nhớ cho clip tiếp theo.
- Nguồn không đọc được tốc độ khung hình sẽ trả 400.
