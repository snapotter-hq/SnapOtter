---
description: "通过质量控制或按目标文件大小减小视频文件大小。"
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: 8bb9e6bf745d
i18n_hash_version: 2
---

# Compress Video {#compress-video}

使用可配置的压缩强度和可选的降分辨率来减小视频文件大小，或压缩到目标文件大小，让结果符合上传限制。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

接受包含视频文件和 JSON `settings` 字段的 multipart 表单数据。这是一个异步端点：它会立即返回 `202 Accepted`，进度通过 SSE 在 `GET /api/v1/jobs/{jobId}/progress` 处流式传输。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | 压缩模式：`quality` 或 `targetSize` |
| quality | string | No | `"balanced"` | 压缩强度：`light`、`balanced`、`strong`。当模式为 `quality` 时使用 |
| resolution | string | No | `"original"` | 输出分辨率：`original`、`1080p`、`720p`、`480p` |
| targetSizeKb | number | No | - | 目标文件大小，单位 KB（1 KB = 1000 字节）。当模式为 `targetSize` 时必填 |

## Example Request {#example-request}

按质量等级和分辨率压缩：

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

压缩到 10 MB 目标：

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Notes {#notes}

- `light` 预设可保留接近原始的质量。`strong` 预设以牺牲视觉保真度为代价，激进地减小文件大小。
- 降低分辨率（例如从 4K 降到 720p）与压缩叠加，可显著减小文件大小。
- 在任务完成前，可通过 SSE 在 `GET /api/v1/jobs/{jobId}/progress` 处获取进度更新。
- 在 `targetSize` 模式下，工具根据目标和探测到的视频时长计算视频比特率，扣除音轨所占部分，并编码为 H.264 MP4。工具会测量结果，如果文件仍超出目标，则用更低的比特率重试一次；此时任务结果会追加 `targetKb` 和 `targetMet: true`。
- 目标模式始终写入 H.264 MP4。`quality` 会被忽略，`resolution` 仍然生效。
- Web 界面提供 Discord（10 MB）、WhatsApp（16 MB）和电子邮件（25 MB）预设，分别发送 10000、16000 和 25000 的 `targetSizeKb`。
- 小到无法容纳可观看画面的目标会以 `TARGET_SIZE_EXCEEDED` 拒绝，而不是返回幻灯片。无法探测时长的视频会以 `MEDIA_UNDECODABLE` 失败。
