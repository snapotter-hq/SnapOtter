---
description: "从波形图片重建音频包络。"
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: e77acca8311a
i18n_hash_version: 2
---

# 波形转音频 {#waveform-to-audio}

把波形图片变回声音。结果跟随图片的振幅包络，而不是原始录音。波形图片保留随时间的响度，丢失原始相位和频率内容，因此这个工具写入由该包络塑形的新音调或噪声。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

接受包含图片文件和 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必需 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| duration | number | 否 | `5` | 输出时长，单位为秒（0.5 到 120） |
| carrier | string | 否 | `"tone"` | `tone` 或 `noise`，即包络塑形的信号 |
| frequency | number | 否 | `220` | 音调频率，单位为 Hz（40 到 12000），噪声时忽略 |
| gainDb | number | 否 | `0` | 增益，单位为 dB（-30 到 24） |
| channelMode | string | 否 | `"mono"` | `mono` 读取一个波形；`stereo` 读取上下两个波形，上方为左，下方为右 |

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## 说明 {#notes}

- 工具把墨迹最多的行当作基线，为图片的每一列取一个振幅，再把这些列铺开到输出时长上。
- 纯色背景效果最好；背景色从图片四角读取。没有可读波形的图片会返回 400，而不是生成静音文件。
- 输出始终是 44.1 kHz 的 16 位 PCM WAV。单声道为一个声道；立体声需要上下两个波形。
- 这是把图片可听化，不是还原。需要原始声音时请使用原始音频文件。
