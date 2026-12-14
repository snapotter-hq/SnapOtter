---
description: "Chuyển đổi âm thanh giữa các định dạng MP3, WAV, OGG, FLAC và M4A, hoặc đến kích thước tệp mục tiêu."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: cf788d5cef6a
i18n_hash_version: 2
---

# Chuyển đổi âm thanh {#convert-audio}

Chuyển đổi tệp âm thanh giữa các định dạng phổ biến gồm MP3, WAV, OGG, FLAC và M4A, với bitrate và tần số lấy mẫu đầu ra có thể cấu hình, hoặc nén đến kích thước tệp mục tiêu để vừa giới hạn tải lên.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

Chấp nhận dữ liệu form multipart với một tệp âm thanh và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| format | string | Không | `"mp3"` | Định dạng đầu ra: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | Không | `"bitrate"` | Chế độ chuyển đổi: `bitrate` hoặc `targetSize` |
| bitrateKbps | integer | Không | `192` | Bitrate đầu ra tính bằng kbps (32 đến 320). Dùng khi chế độ là `bitrate` |
| targetSizeKb | number | Không | - | Kích thước tệp mục tiêu tính bằng KB (1 KB = 1000 byte). Bắt buộc khi chế độ là `targetSize`. Chỉ `mp3` và `m4a` mới đáp ứng được |
| sampleRate | integer | Không | tần số gốc | Tần số lấy mẫu đầu ra tính bằng Hz: `8000`, `16000`, `22050`, `32000`, `44100`, `48000` hoặc `96000`. 96000 khả dụng cho các định dạng khác mp3; mp3 tối đa 48000. Bỏ qua để giữ nguyên tần số gốc |

## Yêu cầu ví dụ {#example-request}

Chuyển sang MP3 ở 192 kbps:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

Nén đến mục tiêu 5 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## Phản hồi ví dụ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## Ghi chú {#notes}

- Các định dạng đầu vào được hỗ trợ gồm MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF và OPUS.
- Bitrate chỉ áp dụng cho các định dạng mất dữ liệu (MP3, OGG, M4A). Các định dạng không mất dữ liệu như WAV và FLAC bỏ qua cài đặt này.
- Đầu ra MP3 hỗ trợ tần số lấy mẫu tối đa 48000 Hz. Tùy chọn 96000 Hz chỉ áp dụng cho WAV, OGG, FLAC và M4A.
- Bitrate MP3 bị giới hạn bởi tần số lấy mẫu: tối đa 64 kbps ở 8000 Hz và 160 kbps ở 16000 hoặc 22050 Hz. Các yêu cầu vượt quá giới hạn sẽ bị từ chối thay vì bị âm thầm hạ xuống.
- Tên tệp đầu ra giữ tên gốc với phần mở rộng mới.
- Ở chế độ `targetSize`, công cụ tính bitrate không đổi từ mục tiêu và thời lượng âm thanh đã dò, để đầu ra ở mức hoặc dưới mục tiêu. Kết quả tác vụ thêm `targetKb`, `targetMet: true` và `bitrateKbps` đã chọn.
- Chế độ mục tiêu cần đầu ra `mp3` hoặc `m4a`: đây là các bộ mã hóa bitrate không đổi có kích thước theo bitrate. `wav`, `flac` và `ogg` bị từ chối với `AUDIO_TARGET_FORMAT_UNSUPPORTED`.
- Chế độ mục tiêu không bao giờ xuống dưới 32 kbps. Mục tiêu quá nhỏ cho đoạn âm thanh ở ngưỡng này bị từ chối với `AUDIO_TARGET_UNREACHABLE`, và thông báo nêu kích thước nhỏ nhất mà âm thanh có thể đạt. Nếu không dò được thời lượng, yêu cầu thất bại với `AUDIO_DURATION_UNKNOWN`.
- Ở chế độ mục tiêu MP3, bitrate tính được bị hạ xuống giới hạn của định dạng khi tần số lấy mẫu đầu ra thấp (64 kbps ở 8000 Hz, 160 kbps ở 16000 hoặc 22050 Hz). Tệp khi đó chỉ có thể nhỏ hơn.
