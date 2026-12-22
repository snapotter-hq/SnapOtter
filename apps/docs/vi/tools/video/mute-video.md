---
description: "Loại bỏ track âm thanh khỏi video."
i18n_source_hash: 9a0c60bbcaa3
i18n_provenance: human
i18n_output_hash: 9cad30dc4363
---

# Tắt tiếng video {#mute-video}

Loại bỏ track âm thanh khỏi video, chỉ để lại luồng hình ảnh.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/video/mute-video`

Nhận multipart form data gồm một file video. Công cụ này không có cài đặt nào có thể cấu hình.

## Tham số {#parameters}

Công cụ này không có tham số nào. Nó tách track âm thanh khỏi video được tải lên.

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/mute-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 8900000
}
```

## Ghi chú {#notes}

- Luồng video được sao chép mà không mã hóa lại, nên không có mất mát chất lượng.
- Nếu video đầu vào không có track âm thanh, file được trả về không thay đổi.
