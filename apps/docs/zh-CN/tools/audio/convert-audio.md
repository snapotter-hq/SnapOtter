---
description: "在 MP3、WAV、OGG、FLAC 和 M4A 格式之间转换音频，或转换到目标文件大小。"
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: 9162ddbabf5f
i18n_hash_version: 2
---

# 转换音频 {#convert-audio}

在 MP3、WAV、OGG、FLAC 和 M4A 等常见格式之间转换音频文件，可配置输出比特率和采样率；也可以压缩到目标文件大小，让结果符合上传限制。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

接受包含一个音频文件和一个 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| format | string | No | `"mp3"` | 输出格式：`mp3`、`wav`、`ogg`、`flac`、`m4a` |
| mode | string | No | `"bitrate"` | 转换模式：`bitrate` 或 `targetSize` |
| bitrateKbps | integer | No | `192` | 输出比特率，单位 kbps（32 到 320）。当模式为 `bitrate` 时使用 |
| targetSizeKb | number | No | - | 目标文件大小，单位 KB（1 KB = 1000 字节）。当模式为 `targetSize` 时必填。只有 `mp3` 和 `m4a` 能满足 |
| sampleRate | integer | No | 源采样率 | 输出采样率，单位 Hz：`8000`、`16000`、`22050`、`32000`、`44100`、`48000` 或 `96000`。96000 适用于 mp3 以外的格式；mp3 最高为 48000。省略则保留源采样率 |

## 请求示例 {#example-request}

转换为 192 kbps 的 MP3：

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

压缩到 5 MB 目标：

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## 说明 {#notes}

- 支持的输入格式包括 MP3、WAV、OGG、FLAC、AAC、M4A、WMA、AIFF 和 OPUS。
- 比特率仅适用于有损格式（MP3、OGG、M4A）。像 WAV 和 FLAC 这样的无损格式会忽略此设置。
- MP3 输出支持的采样率最高为 48000 Hz。96000 Hz 选项仅适用于 WAV、OGG、FLAC 和 M4A。
- MP3 比特率受采样率限制：8000 Hz 时最高为 64 kbps，16000 或 22050 Hz 时最高为 160 kbps。超出上限的请求会被拒绝，而不会被静默降低。
- 输出文件名保留原始名称，仅更换扩展名。
- 在 `targetSize` 模式下，工具根据目标和探测到的音频时长计算固定比特率，使输出保持等于或低于目标。任务结果会追加 `targetKb`、`targetMet: true` 以及选定的 `bitrateKbps`。
- 目标模式需要 `mp3` 或 `m4a` 输出：它们是大小随比特率变化的固定比特率编码器。`wav`、`flac` 和 `ogg` 会以 `AUDIO_TARGET_FORMAT_UNSUPPORTED` 拒绝。
- 目标模式不会低于 32 kbps。在该下限下，对片段来说过小的目标会以 `AUDIO_TARGET_UNREACHABLE` 拒绝，并在消息中说明音频能达到的最小大小。如果无法探测时长，请求会以 `AUDIO_DURATION_UNKNOWN` 失败。
- 在 MP3 目标模式下，输出采样率较低时，计算出的比特率会降到该格式的上限（8000 Hz 时 64 kbps，16000 或 22050 Hz 时 160 kbps）。此时文件只会更小。
