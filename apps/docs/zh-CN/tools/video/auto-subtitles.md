---
description: "使用 AI 从视频音轨生成字幕文件。"
i18n_source_hash: fa6ca1d376da
i18n_provenance: human
i18n_output_hash: eeee84c52590
i18n_hash_version: 2
---

# 自动字幕 {#auto-subtitles}

使用 AI 驱动的语音识别（faster-whisper）从视频的音轨生成字幕文件。支持自动检测和 10 种显式指定的语言。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/video/auto-subtitles`

接受包含一个视频文件和一个 JSON `settings` 字段的 multipart 表单数据。这是一个异步端点，它会立即返回 `202 Accepted`，进度通过 SSE 在 `GET /api/v1/jobs/{jobId}/progress` 流式传输。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| language | string | 否 | `"auto"` | 语音语言：`auto`、`en`、`de`、`fr`、`es`、`zh`、`ja`、`ko`、`id`、`th`、`vi` |
| format | string | 否 | `"srt"` | 输出字幕格式：`srt`、`vtt` |

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/auto-subtitles \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"language": "en", "format": "srt"}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## 说明 {#notes}

- 这是一个 AI 工具，需要安装 **transcription** 功能包。如果未安装该功能包，API 将返回 `409 Feature Not Installed`，并附带通过管理界面安装它的说明。
- `auto` 语言选项使用 whisper 内置的语言检测。显式指定语言可提高准确性和速度。
- SRT 是支持最广泛的字幕格式。VTT（WebVTT）是网页视频播放器的标准格式。
- 在作业完成之前，可通过 SSE 在 `GET /api/v1/jobs/{jobId}/progress` 获取进度更新。
