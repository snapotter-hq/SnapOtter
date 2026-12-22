---
description: "使用 AI 驱动的转写将语音转换为文本。"
i18n_source_hash: 359eab312bad
i18n_provenance: human
i18n_output_hash: 901fc55e97b1
i18n_hash_version: 2
---

# 音频转文字 {#transcribe-audio}

使用 AI 驱动的转写（faster-whisper）将语音转换为文本。支持纯文本、SRT 和 VTT 输出格式，并可自动或手动选择语言。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/audio/transcribe-audio`

接受包含音频文件和 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| language | string | 否 | `"auto"` | 语言：`auto`、`en`、`de`、`fr`、`es`、`zh`、`ja`、`ko`、`id`、`th`、`vi` |
| model | string | 否 | `"small"` | Whisper 模型大小：`tiny`、`base`、`small`、`medium`。转录包中仅附带 `small`；其他大小需要在 `<MODELS_PATH>/faster-whisper-<size>` 下放置模型目录，或设置 `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1`，并且在 CPU 上更慢 |
| outputFormat | string | 否 | `"txt"` | 输出格式：`txt`、`srt`、`vtt` |

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/transcribe-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"language": "en", "outputFormat": "srt"}'
```

## 响应示例 {#example-response}

这是一个异步工具。API 会立即返回 `202 Accepted`：

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

通过 `GET /api/v1/jobs/{jobId}/progress` 处的 SSE 跟踪进度。作业完成后，SSE 流会传递带有 `downloadUrl` 的最终结果。

## 说明 {#notes}

- 需要安装 **transcription** 功能包。如果该功能包不可用，会返回 `409`，其代码为 `FEATURE_NOT_INSTALLED`，并包含缺失的 `feature`、`featureName` 和 `estimatedSize`。
- 使用 faster-whisper 进行转写。语言设为 `auto` 时会自动检测所说的语言。
- `srt` 和 `vtt` 格式为每个片段包含时间戳，适合用作字幕。
- `txt` 格式返回不带时间戳的纯文本。
- 这是一个长时间运行的 AI 工具，处理时间取决于音频长度和服务器硬件。
