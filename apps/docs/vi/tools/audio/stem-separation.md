---
description: "Tách một bài hát thành các stem giọng hát, trống, bass và phần còn lại bằng Demucs, dưới dạng các tệp riêng trong một ZIP."
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: f54a21ccbd3d
i18n_hash_version: 2
---

# Tách stem {#stem-separation}

Tách một bài hát thành các stem để bạn phối lại, lấy mẫu hoặc hát đè lên. Chế độ hai stem cho bạn giọng hát và mọi thứ còn lại (bản acapella và bản nhạc nền). Chế độ bốn stem cho bạn trống, bass, phần còn lại và giọng hát. Việc tách chạy trên máy chủ của bạn bằng Demucs, nên bản nhạc không bao giờ rời khỏi mạng của bạn.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Nhận dữ liệu multipart form với một tệp âm thanh và một chuỗi JSON `settings` tùy chọn.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"two-stem"` | `two-stem` trả về `vocals` và `accompaniment`. `four-stem` trả về `drums`, `bass`, `other` và `vocals`. |
| model | string | No | `"htdemucs"` | `htdemucs` là mô hình tiêu chuẩn. `htdemucs_ft` chạy bốn mô hình được tinh chỉnh, mất khoảng gấp bốn lần thời gian và tách sạch hơn một chút. |
| outputFormat | string | No | `"mp3"` | Định dạng của mọi stem: `mp3` (320 kbps), `wav` (16 bit) hoặc `flac` (16 bit). |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Example Response {#example-response}

Đây là một công cụ bất đồng bộ. API trả về `202 Accepted` ngay lập tức:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Theo dõi tiến trình qua SSE tại `GET /api/v1/jobs/{jobId}/progress`. Khi tác vụ hoàn tất, luồng SSE gửi kết quả cuối cùng kèm theo một `downloadUrl`. Bản tải xuống là một ZIP có tên `<file>_stems.zip`, chứa một tệp cho mỗi stem, chẳng hạn `song_vocals.wav` và `song_drums.wav`. Kết quả tác vụ liệt kê tên các stem trong `resultPayload.stems`.

## Notes {#notes}

- Yêu cầu cài đặt gói tính năng **stem-separation**. Trả về `409` với mã `FEATURE_NOT_INSTALLED`, cùng `feature`, `featureName` và `estimatedSize` còn thiếu nếu gói không khả dụng. Gói nặng khoảng 2-3 GB và gồm cả hai bộ trọng số mô hình, nên không có gì được tải xuống tại thời điểm yêu cầu.
- Việc tách chậm trên CPU: hãy dự kiến lâu gấp vài lần độ dài bài hát, và khoảng gấp bốn lần con số đó với `htdemucs_ft`. GPU NVIDIA giúp tăng tốc đáng kể.
- Máy chủ giải mã được định dạng nào thì dùng được định dạng đó làm đầu vào. Bản thân quá trình tách chạy ở 44,1 kHz stereo, nên nguồn mono sẽ cho hai kênh giống hệt nhau trong mỗi stem. Sau đó mỗi stem được lấy mẫu lại về tần số lấy mẫu của nguồn (stem MP3 tối đa 48 kHz).
- Bản nhạc dài hơn `STEM_MAX_DURATION_S` (mặc định 20 phút) sẽ nhận mã `400`, vì mô hình giữ toàn bộ bản nhạc trong bộ nhớ nhiều lần. Chỉ tăng giá trị này, hoặc đặt 0 để không giới hạn, khi container có đủ bộ nhớ.
- Một stem có thể mang dấu vết mờ của các nhạc cụ khác. Đó là cách mô hình hoạt động, không phải lỗi của tệp.
- Việc tách stem luôn chạy trên sidecar AI cục bộ và không được chuyển sang worker AI từ xa.
