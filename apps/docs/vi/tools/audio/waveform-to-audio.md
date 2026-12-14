---
description: "Dựng lại đường bao âm thanh từ ảnh dạng sóng."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: 63940b4b4ce1
i18n_hash_version: 2
---

# Dạng sóng thành âm thanh {#waveform-to-audio}

Chuyển ảnh dạng sóng trở lại thành âm thanh. Kết quả bám theo đường bao biên độ của ảnh, không phải bản ghi gốc. Ảnh dạng sóng giữ độ to theo thời gian và mất pha cùng nội dung tần số của bản gốc, nên công cụ này ghi một âm điệu hoặc nhiễu mới được đường bao đó định hình.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

Nhận dữ liệu biểu mẫu multipart với tệp ảnh và trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| duration | number | Không | `5` | Độ dài đầu ra tính bằng giây (0.5 đến 120) |
| carrier | string | Không | `"tone"` | `tone` hoặc `noise`; tín hiệu mà đường bao định hình |
| frequency | number | Không | `220` | Cao độ tính bằng Hz (40 đến 12000); bỏ qua với nhiễu |
| gainDb | number | Không | `0` | Khuếch đại tính bằng dB (-30 đến 24) |
| channelMode | string | Không | `"mono"` | `mono` đọc một dạng sóng; `stereo` đọc hai dạng sóng xếp chồng, trên trái và dưới phải |

## Yêu cầu mẫu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## Phản hồi mẫu {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## Ghi chú {#notes}

- Công cụ ước lượng đường cơ sở là hàng có nhiều mực nhất, lấy một biên độ cho mỗi cột ảnh rồi trải các cột đó theo độ dài đầu ra.
- Nền trơn cho kết quả tốt nhất; màu nền được lấy từ các góc ảnh. Ảnh không có dạng sóng đọc được trả về 400 thay vì tệp im lặng.
- Đầu ra luôn là WAV PCM 16 bit ở 44,1 kHz. Mono là một kênh; stereo cần hai dạng sóng xếp chồng.
- Đây là sonification của ảnh, không phải phục hồi. Dùng tệp âm thanh gốc khi cần âm thanh gốc.
