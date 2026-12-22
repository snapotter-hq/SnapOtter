---
description: "加快或放慢视频速度。"
i18n_source_hash: 98dfc75c0507
i18n_provenance: human
i18n_output_hash: dbdc2ed96092
---

# 视频速度 {#video-speed}

加快或放慢视频速度，并可选择保留音频音调。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/video/video-speed`

接受包含视频文件和 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| factor | number | 否 | `2` | 速度倍数（0.25-4）。大于 1 加速，小于 1 减速 |
| keepPitch | boolean | 否 | `true` | 改变速度时保留音频音调 |

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-speed \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"factor": 0.5, "keepPitch": true}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 24800000
}
```

## 说明 {#notes}

- `2` 的倍数会使播放速度加倍（时长减半）。`0.5` 的倍数会使播放速度减半（时长加倍）。
- 当 `keepPitch` 为 `true` 时，音频会被时间拉伸，使人声听起来自然。当为 `false` 时，音调会随速度成比例变化。
- 有效范围为 0.25x 到 4x。
