---
description: "用视频的模糊副本填充条框。"
i18n_source_hash: e63392321f5e
i18n_provenance: machine
i18n_output_hash: 8cb811529851
i18n_hash_version: 2
---

# 模糊填充 {#blur-pad}

通过用视频的模糊、缩放副本填充填充区域（而不是纯色条框），使视频适应目标宽高比。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/video/blur-pad`

接受包含一个视频文件和一个 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| target | string | 否 | `"16:9"` | 目标宽高比：`16:9`、`9:16`、`1:1`、`4:3`、`3:4` |
| blur | number | 否 | `20` | 背景的高斯模糊 sigma（2-50） |

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/blur-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "16:9", "blur": 30}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 14100000
}
```

## 说明 {#notes}

- 模糊值越高，背景越柔和、越抽象。值越低，保留的细节越多。
- 如果源已经符合目标比例，就没有需要填充的条，输出保持源的尺寸。
- 若要使用纯色填充，请改用 Aspect Pad 工具。
