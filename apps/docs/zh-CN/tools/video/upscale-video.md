---
description: "使用 Real-ESRGAN 将视频放大 2 倍或 4 倍，逐帧处理并保留原始音频。"
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: e7a312f61c14
i18n_hash_version: 2
---

# 视频放大 {#upscale-video}

将视频放大到原尺寸的 2 倍或 4 倍。每一帧都会经过与[图片放大](/zh-CN/tools/image/upscale)工具相同的 Real-ESRGAN 模型，视频按原始帧率重新合成，并原样复制原始音频。需要 GPU。

## 要求 {#requirements}

- 通过 设置 > AI 功能 安装的 Upscale & Enhance AI 功能。
- AI 边车可使用的 NVIDIA GPU。在仅有 CPU 的服务器上，该工具会拒绝启动（HTTP 400），而不是开始一个每个片段要花数小时的任务。网页会在上传前说明这一点。图片放大工具在 CPU 上仍可使用。
- 视频放大始终在服务器自己的边车上运行，从不使用[远程 AI 工作节点](/zh-CN/guide/configuration)。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

接受包含视频文件和 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| scale | number | 否 | `2` | 放大倍数，`2` 或 `4` |

## 示例请求 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## 示例响应 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## 限制 {#limits}

每项限制都是一个环境变量，设为 `0` 即可关闭该限制。

| 变量 | 默认值 | 限制对象 |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | 片段时长（秒） |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | 解码后的总帧数 |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | 每个输出帧的宽乘高（约 4K） |

超出限制的片段会在任务开始前返回 400。任务运行期间，帧会以 PNG 文件的形式保存在磁盘上，因此调高这些限制时请考虑临时目录的可用磁盘空间。`MAX_VIDEO_DURATION_S` 和任务超时仍然生效。

## 说明 {#notes}

- 输出保留源文件的容器和帧率。所有音频流都不经重新编码直接复制，因此同步不会偏移。字幕流和数据流不会保留。
- 输出为 8 位 H.264（或容器的原生编码）。HDR 和 10 位源会输出为 8 位 SDR。
- 进度按帧报告。模型每个片段加载一次，预热的边车会保持加载状态供下一个片段使用。
- 无法读取帧率的源文件会返回 400。
