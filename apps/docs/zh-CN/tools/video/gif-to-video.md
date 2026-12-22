---
description: "将动画 GIF 转换为 MP4、WebM 或 MOV 视频。"
i18n_source_hash: c3737b31146d
i18n_provenance: human
i18n_output_hash: 6ca9b1d058c3
---

# GIF 转视频 {#gif-to-video}

将动画 GIF 转换为紧凑的 MP4、WebM 或 MOV 视频文件。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/video/gif-to-video`

接受包含 GIF 文件和 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| format | string | 否 | `"mp4"` | 输出格式：`mp4`、`webm`、`mov` |

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/gif-to-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@animation.gif" \
  -F 'settings={"format": "mp4"}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/animation.mp4",
  "originalSize": 8500000,
  "processedSize": 950000
}
```

## 说明 {#notes}

- 将 GIF 转换为视频通常可在保持相同视觉质量的同时将文件大小减小 80-90%。
- 仅接受动画 GIF 文件。静态图像应使用图像 Convert 工具。
- MP4 和 MOV 使用 H.264 编码，WebM 使用 VP9。
