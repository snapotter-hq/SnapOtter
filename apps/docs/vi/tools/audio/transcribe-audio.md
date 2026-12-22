---
description: "Chuyển giọng nói thành văn bản bằng phiên âm hỗ trợ AI."
i18n_source_hash: 359eab312bad
i18n_provenance: human
i18n_output_hash: 795bd55e4c61
i18n_hash_version: 2
---

# Phiên âm thanh {#transcribe-audio}

Chuyển giọng nói thành văn bản bằng phiên âm hỗ trợ AI (faster-whisper). Hỗ trợ các định dạng đầu ra văn bản thuần túy, SRT và VTT với lựa chọn ngôn ngữ tự động hoặc thủ công.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/audio/transcribe-audio`

Nhận dữ liệu multipart form với một tệp âm thanh và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| language | string | Không | `"auto"` | Ngôn ngữ: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `id`, `th`, `vi` |
| model | string | Không | `"small"` | Kích thước mô hình Whisper: `tiny`, `base`, `small`, `medium`. Chỉ `small` có trong gói chuyển âm; các kích thước khác cần thư mục tại `<MODELS_PATH>/faster-whisper-<size>` hoặc `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1`, và chậm hơn trên CPU |
| outputFormat | string | Không | `"txt"` | Định dạng đầu ra: `txt`, `srt`, `vtt` |

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/transcribe-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"language": "en", "outputFormat": "srt"}'
```

## Ví dụ phản hồi {#example-response}

Đây là một công cụ bất đồng bộ. API trả về `202 Accepted` ngay lập tức:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Theo dõi tiến trình qua SSE tại `GET /api/v1/jobs/{jobId}/progress`. Khi tác vụ hoàn tất, luồng SSE gửi kết quả cuối cùng kèm theo một `downloadUrl`.

## Ghi chú {#notes}

- Yêu cầu cài đặt gói tính năng **transcription**. Trả về `409` với mã `FEATURE_NOT_INSTALLED`, cùng `feature`, `featureName` và `estimatedSize` còn thiếu nếu gói không khả dụng.
- Sử dụng faster-whisper để phiên âm. Ngôn ngữ `auto` tự động phát hiện ngôn ngữ được nói.
- Các định dạng `srt` và `vtt` bao gồm dấu thời gian cho từng đoạn, phù hợp làm phụ đề.
- Định dạng `txt` trả về văn bản thuần túy không có dấu thời gian.
- Đây là một công cụ AI chạy lâu; thời gian xử lý phụ thuộc vào độ dài âm thanh và phần cứng máy chủ.
